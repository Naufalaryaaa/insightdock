"""Automated AI Evaluation Harness for InsightDock AI.

Evaluates:
1. Agentic Router classification accuracy (rag_only vs sql_only vs hybrid)
2. Guardrail & SQL execution pass rate
3. Keyword grounding coverage on demo workspace

When `probe-llm` is installed and `--upload` (or `PROBE_API_KEY`) is configured,
`golden_cases.json` is synced to Probe as a dataset and every eval case runs
through `probe.aevaluate(...)` with linked traces and experiment metrics.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
from typing import Any
from uuid import UUID

from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.core.telemetry import init_telemetry
from app.services.router_agent import AgenticRouter

try:
    import probe
    from probe import scorers as probe_scorers
except ImportError:
    probe = None
    probe_scorers = None


def _load_golden_cases() -> list[dict[str, Any]]:
    cases_path = Path(__file__).parent / "golden_cases.json"
    return json.loads(cases_path.read_text(encoding="utf-8"))


async def _run_case(db: Any, workspace_id: UUID, session_id: UUID, question: str) -> dict[str, Any]:
    agent = AgenticRouter(db=db, workspace_id=workspace_id, session_id=session_id)
    chosen_route = None
    answer_parts: list[str] = []
    sql_ok: bool | None = None
    cost_usd = 0.0

    async for ev in agent.stream_answer(question):
        if ev["type"] == "route":
            chosen_route = ev["route"]
        elif ev["type"] == "sql_artifact":
            sql_ok = ev["artifact"].get("error") is None
        elif ev["type"] == "token":
            answer_parts.append(ev["text"])
        elif ev["type"] == "done":
            cost_usd = float(ev.get("cost_usd", 0.0) or 0.0)

    return {
        "route": chosen_route,
        "answer": "".join(answer_parts),
        "sql_ok": sql_ok,
        "cost_usd": cost_usd,
    }


async def run_benchmark(
    workspace_id: UUID,
    *,
    dataset_name: str = "insightdock-golden",
    experiment_name: str = "insightdock-eval",
    prompt_version: str | None = None,
    upload: bool = False,
) -> None:
    cases = _load_golden_cases()
    settings = get_settings()
    telemetry_active = init_telemetry(settings)
    use_probe = probe is not None and (upload or telemetry_active)

    async with AsyncSessionLocal() as db:
        from app.models.entities import ChatSession

        session = ChatSession(workspace_id=workspace_id, title="Automated Eval Run")
        db.add(session)
        await db.commit()
        await db.refresh(session)

        if use_probe and probe is not None and probe_scorers is not None:
            dataset_items = [
                {
                    "external_id": c["id"],
                    "input": {"question": c["question"]},
                    "expected": {
                        "expected_route": c["expected_route"],
                        "expected_keywords": c["expected_keywords"],
                    },
                }
                for c in cases
            ]
            if upload or settings.probe_api_key:
                probe.create_dataset(
                    dataset_name,
                    items=dataset_items,
                    project=settings.probe_project,
                    description="InsightDock AI golden RAG & Text-to-SQL benchmark",
                    endpoint=settings.probe_endpoint,
                    api_key=settings.probe_api_key or None,
                )
                dataset_arg: str | list[dict[str, Any]] = dataset_name
            else:
                dataset_arg = dataset_items

            def sql_exec_ok(output: dict[str, Any], expected: dict[str, Any]):
                exp_route = (expected or {}).get("expected_route")
                if exp_route in {"sql_only", "hybrid"}:
                    ok = bool((output or {}).get("sql_ok"))
                    return probe_scorers.ScoreResult(
                        name="sql_exec_ok",
                        value=1.0 if ok else 0.0,
                        passed=ok,
                        reason=None if ok else "SQL execution failed or missing",
                    )
                return probe_scorers.ScoreResult(
                    name="sql_exec_ok",
                    value=1.0,
                    passed=True,
                    reason="not applicable",
                )

            async def target(item_input: dict[str, Any]) -> dict[str, Any]:
                return await _run_case(db, workspace_id, session.id, item_input["question"])

            summary = await probe.aevaluate(
                dataset=dataset_arg,
                target=target,
                scorers=[
                    probe_scorers.exact_match(
                        field="route",
                        expected_field="expected_route",
                        name="route_match",
                    ),
                    probe_scorers.contains_keywords(
                        output_field="answer",
                        expected_field="expected_keywords",
                    ),
                    sql_exec_ok,
                ],
                name=experiment_name,
                project=settings.probe_project,
                model=settings.gemini_chat_model,
                prompt_version=prompt_version,
                upload=bool(upload or settings.probe_api_key),
                endpoint=settings.probe_endpoint,
                api_key=settings.probe_api_key or None,
            )

            for row in summary.results:
                scores = row["scores"]
                print(
                    f"[{row['external_id']}] route_ok={scores.get('route_match', {}).get('passed')} "
                    f"| keywords_ok={scores.get('contains_keywords', {}).get('passed')} "
                    f"| sql_ok={scores.get('sql_exec_ok', {}).get('passed')}"
                )
            print("\n=== PROBE EVAL SUMMARY ===")
            print(f"Dataset        : {summary.dataset}")
            print(f"Experiment     : {summary.name} ({summary.experiment_id or 'local'})")
            print(f"Pass Rate      : {summary.passed_count}/{summary.item_count} ({summary.pass_rate * 100:.1f}%)")
            print(f"Overall Score  : {summary.overall_score:.4f}")
            print(f"Avg Scores     : {summary.avg_scores}")
            return

        route_correct = 0
        keyword_hits = 0
        sql_total = 0
        sql_passed = 0

        for case in cases:
            res = await _run_case(db, workspace_id, session.id, case["question"])
            chosen_route = res["route"]
            sql_ok = res["sql_ok"]
            if sql_ok is not None:
                sql_total += 1
                if sql_ok:
                    sql_passed += 1

            full_answer = res["answer"].lower()
            is_route_ok = chosen_route == case["expected_route"]
            if is_route_ok:
                route_correct += 1

            matched = all(kw.lower() in full_answer for kw in case["expected_keywords"])
            if matched:
                keyword_hits += 1

            print(
                f"[{case['id']}] route={chosen_route} (expected={case['expected_route']}) "
                f"| keywords_ok={matched} | sql_ok={sql_ok}"
            )

    total = len(cases)
    print("\n=== EVAL SUMMARY ===")
    print(f"Route Accuracy   : {route_correct}/{total} ({route_correct/total*100:.1f}%)")
    print(f"Keyword Grounding: {keyword_hits}/{total} ({keyword_hits/total*100:.1f}%)")
    if sql_total:
        print(f"SQL Exec Accuracy: {sql_passed}/{sql_total} ({sql_passed/sql_total*100:.1f}%)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run InsightDock AI evaluation suite.")
    parser.add_argument("workspace_uuid", type=UUID, help="Target InsightDock workspace UUID")
    parser.add_argument("--upload", action="store_true", help="Upload dataset and results to Probe")
    parser.add_argument("--dataset", default="insightdock-golden", help="Probe dataset name")
    parser.add_argument("--experiment", default="insightdock-eval", help="Probe experiment name")
    parser.add_argument("--prompt-version", default=None, help="Prompt version tag (e.g. v2)")
    args = parser.parse_args()

    asyncio.run(
        run_benchmark(
            args.workspace_uuid,
            dataset_name=args.dataset,
            experiment_name=args.experiment,
            prompt_version=args.prompt_version,
            upload=args.upload,
        )
    )
