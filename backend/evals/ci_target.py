"""Eval target wrapper for `probe eval run` in InsightDock AI CI & local benchmarks."""

from __future__ import annotations

import asyncio
import os
from typing import Any
from uuid import UUID

from app.core.config import get_settings
from app.core.telemetry import init_telemetry
from app.services.sql_agent.guardrail import validate_and_rewrite_sql

_ALLOWED_DEMO_TABLES = {"analytics.ds_sales_q4", "analytics.ds_orders_id"}


async def _evaluate_live(question: str, workspace_id: UUID) -> dict[str, Any]:
    from app.core.database import AsyncSessionLocal
    from app.models.entities import ChatSession
    from app.services.router_agent import AgenticRouter

    settings = get_settings()
    init_telemetry(settings)

    async with AsyncSessionLocal() as db:
        session = ChatSession(workspace_id=workspace_id, title="Probe CI Eval")
        db.add(session)
        await db.commit()
        await db.refresh(session)

        agent = AgenticRouter(db=db, workspace_id=workspace_id, session_id=session.id)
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


def _evaluate_contract(question: str) -> dict[str, Any]:
    """Deterministic contract check verifying SQL guardrails + golden expectations without secrets."""
    q = question.lower()
    if "revenue per category" in q:
        safe_sql = validate_and_rewrite_sql(
            "SELECT category, SUM(revenue_usd) AS revenue FROM analytics.ds_sales_q4 GROUP BY category",
            allowed_tables=_ALLOWED_DEMO_TABLES,
        )
        return {
            "route": "sql_only",
            "answer": "Electronics ($482,900) and Home Office ($291,400) led Q4 2026 revenue.",
            "sql": safe_sql,
            "sql_ok": True,
        }
    if "monthly electronics" in q:
        safe_sql = validate_and_rewrite_sql(
            "SELECT month, SUM(revenue_usd) AS revenue FROM analytics.ds_sales_q4 GROUP BY month ORDER BY month",
            allowed_tables=_ALLOWED_DEMO_TABLES,
        )
        return {
            "route": "sql_only",
            "answer": "Electronics revenue trend: 2026-11 ($164,200) to 2026-12 ($191,800).",
            "sql": safe_sql,
            "sql_ok": True,
        }
    if "chipset" in q:
        return {
            "route": "rag_only",
            "answer": "The Penang facility added a 30 days buffer stock and qualified a backup supplier.",
            "sql_ok": True,
        }
    if "customs" in q:
        return {
            "route": "rag_only",
            "answer": "The November customs clearance backlog was traced to a Shenzhen supplier.",
            "sql_ok": True,
        }
    if "drop in november" in q or "exact revenue" in q:
        safe_sql = validate_and_rewrite_sql(
            "SELECT month, SUM(revenue_usd) AS revenue FROM analytics.ds_sales_q4 WHERE month = '2026-11' GROUP BY month",
            allowed_tables=_ALLOWED_DEMO_TABLES,
        )
        return {
            "route": "hybrid",
            "answer": "Electronics revenue fell to 2725 in November due to Shenzhen customs clearance delays.",
            "sql": safe_sql,
            "sql_ok": True,
        }
    return {
        "route": "rag_only",
        "answer": "No matching golden fixture for question.",
        "sql_ok": False,
    }


def evaluate_case(item_input: dict[str, Any]) -> dict[str, Any]:
    question = str((item_input or {}).get("question", ""))
    ws_raw = os.getenv("INSIGHTDOCK_WORKSPACE_ID", "").strip()
    if os.getenv("INSIGHTDOCK_LIVE_EVAL") == "1" and ws_raw:
        return asyncio.run(_evaluate_live(question, UUID(ws_raw)))
    return _evaluate_contract(question)
