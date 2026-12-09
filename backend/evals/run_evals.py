"""Automated AI Evaluation Harness for InsightDock AI.

Evaluates:
1. Agentic Router classification accuracy (rag_only vs sql_only vs hybrid)
2. Guardrail & SQL execution pass rate
3. Keyword grounding coverage on demo workspace
"""

import asyncio
import json
from pathlib import Path
from uuid import UUID

from app.core.database import AsyncSessionLocal
from app.services.router_agent import AgenticRouter


async def run_benchmark(workspace_id: UUID) -> None:
    cases_path = Path(__file__).parent / "golden_cases.json"
    cases = json.loads(cases_path.read_text(encoding="utf-8"))

    route_correct = 0
    keyword_hits = 0
    sql_total = 0
    sql_passed = 0

    async with AsyncSessionLocal() as db:
        from app.models.entities import ChatSession

        session = ChatSession(workspace_id=workspace_id, title="Automated Eval Run")
        db.add(session)
        await db.commit()
        await db.refresh(session)

        for case in cases:
            agent = AgenticRouter(db=db, workspace_id=workspace_id, session_id=session.id)
            chosen_route = None
            answer_parts: list[str] = []
            sql_ok = None

            async for ev in agent.stream_answer(case["question"]):
                if ev["type"] == "route":
                    chosen_route = ev["route"]
                elif ev["type"] == "sql_artifact":
                    sql_total += 1
                    sql_ok = ev["artifact"].get("error") is None
                    if sql_ok:
                        sql_passed += 1
                elif ev["type"] == "token":
                    answer_parts.append(ev["text"])

            full_answer = "".join(answer_parts).lower()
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
    import sys

    if len(sys.argv) < 2:
        print("Usage: python -m evals.run_evals <workspace_uuid>")
        sys.exit(1)
    asyncio.run(run_benchmark(UUID(sys.argv[1])))
