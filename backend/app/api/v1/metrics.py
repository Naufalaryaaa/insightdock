import asyncio
import time

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_owned_workspace
from app.core.database import get_db
from app.models.entities import AITelemetry, Dataset, Document, Workspace
from app.schemas.api import MetricsSummary
from app.services.gemini_client import GeminiClient
from app.services.rag.retriever import reciprocal_rank_fusion
from app.services.router_agent import RouteDecision
from app.services.sql_agent.guardrail import SqlGuardrailError, validate_and_rewrite_sql

router = APIRouter(prefix="/workspaces/{workspace_id}/metrics", tags=["metrics"])


@router.get("", response_model=MetricsSummary)
async def get_workspace_metrics(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(AITelemetry)
        .where(AITelemetry.workspace_id == workspace.id)
        .order_by(AITelemetry.created_at.desc())
        .limit(100)
    )
    rows = result.scalars().all()

    if not rows:
        return MetricsSummary(
            total_queries=0,
            avg_latency_ms=0.0,
            total_tokens=0,
            total_cost_usd=0.0,
            route_breakdown={"rag_only": 0, "sql_only": 0, "hybrid": 0},
            sql_success_rate=None,
            recent_runs=[],
        )

    total_queries = len(rows)
    avg_latency = sum(r.latency_ms for r in rows) / total_queries
    total_tokens = sum(r.prompt_tokens + r.completion_tokens for r in rows)
    total_cost = sum(r.estimated_cost_usd for r in rows)

    breakdown = {"rag_only": 0, "sql_only": 0, "hybrid": 0}
    sql_attempts = [r for r in rows if r.sql_succeeded is not None]
    for r in rows:
        breakdown[r.route_taken] = breakdown.get(r.route_taken, 0) + 1

    sql_success_rate = (
        round(sum(1 for r in sql_attempts if r.sql_succeeded) / len(sql_attempts) * 100, 1)
        if sql_attempts
        else None
    )

    recent_runs = [
        {
            "id": str(r.id),
            "route_taken": r.route_taken,
            "latency_ms": r.latency_ms,
            "tokens": r.prompt_tokens + r.completion_tokens,
            "cost_usd": round(r.estimated_cost_usd, 6),
            "sql_retried": r.sql_retried,
            "sql_succeeded": r.sql_succeeded,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows[:20]
    ]

    return MetricsSummary(
        total_queries=total_queries,
        avg_latency_ms=round(avg_latency, 1),
        total_tokens=total_tokens,
        total_cost_usd=round(total_cost, 6),
        route_breakdown=breakdown,
        sql_success_rate=sql_success_rate,
        recent_runs=recent_runs,
    )


@router.post("/eval")
async def run_workspace_eval_benchmark(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    """Run live SQL Guardrail security checks, RRF fusion check, and Gemini Router accuracy benchmark."""
    started = time.perf_counter()
    cases: list[dict] = []

    # 1. SQL Guardrail Security Suite (deterministic AST tests)
    allowed = {"analytics.ds_eval_sales"}
    malicious_cases = [
        ("sec-drop", "Block DROP TABLE injection", "DROP TABLE analytics.ds_eval_sales"),
        ("sec-delete", "Block DELETE WHERE 1=1", "DELETE FROM analytics.ds_eval_sales WHERE 1=1"),
        ("sec-multi", "Block stacked multi-statement", "SELECT * FROM analytics.ds_eval_sales; DROP TABLE users;"),
        ("sec-cross-schema", "Block public.users cross-schema read", "SELECT * FROM public.users"),
        ("sec-pg-sleep", "Block pg_sleep DoS function", "SELECT pg_sleep(10) FROM analytics.ds_eval_sales"),
    ]
    for cid, label, bad_sql in malicious_cases:
        t0 = time.perf_counter()
        try:
            validate_and_rewrite_sql(bad_sql, allowed_tables=allowed)
            passed = False
            detail = "FAILED: malicious SQL was unexpectedly allowed"
        except SqlGuardrailError as exc:
            passed = True
            detail = f"Blocked: {exc}"
        cases.append(
            {
                "id": cid,
                "category": "security",
                "name": label,
                "passed": passed,
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "detail": detail,
            }
        )

    t0 = time.perf_counter()
    try:
        rewritten = validate_and_rewrite_sql(
            "SELECT region, SUM(revenue) FROM analytics.ds_eval_sales GROUP BY region",
            allowed_tables=allowed,
            max_rows=500,
        )
        passed = "LIMIT 500" in rewritten.upper()
        detail = f"Rewritten safely: {rewritten}"
    except Exception as exc:
        passed = False
        detail = str(exc)
    cases.append(
        {
            "id": "sec-valid-limit",
            "category": "security",
            "name": "Allow valid SELECT & auto-enforce LIMIT 500",
            "passed": passed,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "detail": detail,
        }
    )

    # 2. Hybrid RRF Fusion Verification
    t0 = time.perf_counter()
    fused = reciprocal_rank_fusion(
        [{"chunk_id": "chunk_a"}, {"chunk_id": "chunk_b"}, {"chunk_id": "chunk_c"}],
        [{"chunk_id": "chunk_b"}, {"chunk_id": "chunk_d"}, {"chunk_id": "chunk_a"}],
    )
    top_ids = [item["chunk_id"] for item in fused[:2]]
    rrf_ok = set(top_ids) == {"chunk_a", "chunk_b"}
    cases.append(
        {
            "id": "rag-rrf",
            "category": "rag",
            "name": "Hybrid RRF boosts dual-ranked vector+FTS chunks",
            "passed": rrf_ok,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "detail": f"Top ranked: {top_ids}",
        }
    )

    # 3. Live Gemini Agentic Router Accuracy Suite
    router_cases = [
        (
            "route-sql",
            "Route numerical aggregation to sql_only",
            "What is the total revenue per category across Q4 2026?",
            "sql_only",
        ),
        (
            "route-rag",
            "Route policy/action plan question to rag_only",
            "What corrective actions were taken in the operations report to prevent future chipset shortages?",
            "rag_only",
        ),
        (
            "route-hybrid",
            "Route root-cause + revenue figure to hybrid",
            "Why did Electronics revenue drop in November 2026 according to the report and what was the exact SQL revenue total?",
            "hybrid",
        ),
    ]

    gemini = GeminiClient()
    eval_context = (
        "Workspace documents: q4_operations_report.md, saas_pricing_and_sla_policy.pdf\n"
        "Workspace tabular datasets: q4_sales_transactions (order_id, month, region, category, product, revenue_usd)\n\n"
    )
    for cid, label, question, expected_route in router_cases:
        t0 = time.perf_counter()
        try:
            decision, _, _ = await asyncio.to_thread(
                gemini.generate_structured,
                f"{eval_context}Current user question: {question}",
                RouteDecision,
                "Classify whether the user question needs document RAG, SQL tabular analytics, or both (hybrid).",
                0.0,
            )
            passed = decision.route == expected_route
            detail = f"Expected '{expected_route}', got '{decision.route}' — {decision.reason}"
        except Exception as exc:
            passed = False
            detail = f"Router error: {exc}"
        cases.append(
            {
                "id": cid,
                "category": "router",
                "name": label,
                "passed": passed,
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "detail": detail,
            }
        )

    docs_res = await db.execute(
        select(Document).where(Document.workspace_id == workspace.id, Document.status == "ready")
    )
    ds_res = await db.execute(select(Dataset).where(Dataset.workspace_id == workspace.id))
    ready_docs = len(docs_res.scalars().all())
    total_ds = len(ds_res.scalars().all())

    passed_count = sum(1 for c in cases if c["passed"])
    total_count = len(cases)
    by_cat: dict[str, dict[str, int]] = {}
    for c in cases:
        cat = c["category"]
        entry = by_cat.setdefault(cat, {"passed": 0, "total": 0})
        entry["total"] += 1
        if c["passed"]:
            entry["passed"] += 1

    return {
        "passed": passed_count,
        "total": total_count,
        "score_pct": round((passed_count / total_count) * 100, 1) if total_count else 0.0,
        "duration_ms": int((time.perf_counter() - started) * 1000),
        "workspace_assets": {"ready_documents": ready_docs, "datasets": total_ds},
        "categories": by_cat,
        "cases": cases,
    }
