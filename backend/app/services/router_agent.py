import asyncio
import json
import time
from collections.abc import AsyncGenerator
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.telemetry import current_span, trace
from app.models.entities import AITelemetry, ChatMessage, Dataset, Document
from app.schemas.api import CitationItem, SqlArtifact
from app.services.gemini_client import GeminiClient, estimate_cost_usd
from app.services.rag.retriever import hybrid_retrieve
from app.services.sql_agent.executor import run_text_to_sql


class RouteDecision(BaseModel):
    route: Literal["rag_only", "sql_only", "hybrid"] = Field(
        description="Choose rag_only for document/policy/report questions, sql_only for numerical/tabular aggregations, or hybrid when both are needed."
    )
    reason: str = Field(description="Short one-sentence rationale for this routing decision.")


class FollowUpSuggestions(BaseModel):
    questions: list[str] = Field(
        description="Exactly 3 short, high-value follow-up questions in the same language as the user."
    )


class AgenticRouter:
    """Orchestrates intent routing, multi-turn memory, Hybrid RAG, Text-to-SQL, streaming synthesis, follow-ups, and telemetry."""

    def __init__(self, db: AsyncSession, workspace_id: UUID, session_id: UUID):
        self.db = db
        self.workspace_id = workspace_id
        self.session_id = session_id

    async def _get_workspace_assets(self) -> tuple[list[Document], list[Dataset]]:
        docs_res = await self.db.execute(
            select(Document).where(
                Document.workspace_id == self.workspace_id,
                Document.status == "ready",
            )
        )
        ds_res = await self.db.execute(
            select(Dataset).where(Dataset.workspace_id == self.workspace_id)
        )
        return list(docs_res.scalars().all()), list(ds_res.scalars().all())

    async def _get_recent_history(self, limit: int = 6) -> tuple[str, str]:
        """Return (formatted_history, last_user_question) from prior turns in this session."""
        res = await self.db.execute(
            select(ChatMessage)
            .where(ChatMessage.session_id == self.session_id)
            .order_by(ChatMessage.created_at.desc())
            .limit(limit + 1)
        )
        rows = list(reversed(res.scalars().all()))
        # Exclude the most recent message (current user turn just persisted by chat.py)
        if rows and rows[-1].role == "user":
            rows = rows[:-1]
        if not rows:
            return "", ""

        lines: list[str] = []
        last_user_q = ""
        for msg in rows[-limit:]:
            role_label = "User" if msg.role == "user" else "Assistant"
            snippet = msg.content.strip().replace("\n", " ")[:320]
            if msg.role == "user":
                last_user_q = msg.content.strip()
            sql_note = ""
            if msg.sql_artifact_json and msg.sql_artifact_json.get("sql"):
                sql_note = f" [SQL: {msg.sql_artifact_json['sql'][:160]}]"
            lines.append(f"{role_label}: {snippet}{sql_note}")
        return "\n".join(lines), last_user_q

    @trace(kind="agent", name="router.decide_route", capture_input=False, capture_output=False)
    async def _decide_route(
        self,
        question: str,
        docs: list[Document],
        datasets: list[Dataset],
        force_route: str,
        history_context: str = "",
    ) -> tuple[str, str, int, int]:
        current_span().set(
            question=question,
            force_route=force_route,
            doc_count=len(docs),
            dataset_count=len(datasets),
        )
        if force_route in {"rag_only", "sql_only", "hybrid"}:
            route, reason, p_tok, c_tok = force_route, f"Forced by user ({force_route})", 0, 0
        elif docs and not datasets:
            route, reason, p_tok, c_tok = "rag_only", "Workspace contains indexed documents only.", 0, 0
        elif datasets and not docs:
            route, reason, p_tok, c_tok = "sql_only", "Workspace contains structured tabular datasets only.", 0, 0
        elif not docs and not datasets:
            route, reason, p_tok, c_tok = "rag_only", "No documents or datasets uploaded yet.", 0, 0
        else:
            doc_names = ", ".join(d.filename for d in docs[:10])
            ds_summary = ", ".join(
                f"{ds.name} ({', '.join(c['name'] for c in ds.schema_json[:8])})"
                for ds in datasets[:10]
            )
            history_block = (
                f"Recent conversation history:\n{history_context}\n\n"
                if history_context
                else ""
            )
            prompt = (
                f"Workspace documents: {doc_names}\n"
                f"Workspace tabular datasets: {ds_summary}\n\n"
                f"{history_block}"
                f"Current user question: {question}"
            )
            gemini = GeminiClient()
            decision, p_tok, c_tok = await asyncio.to_thread(
                gemini.generate_structured,
                prompt,
                RouteDecision,
                "Classify whether the user question (including follow-up references to prior turns) needs document RAG, SQL tabular analytics, or both (hybrid).",
                0.0,
            )
            route, reason = decision.route, decision.reason
        current_span().set_output({"route": route, "reason": reason})
        return route, reason, p_tok, c_tok

    @trace(kind="chain", name="router.generate_followups", capture_input=False, capture_output=True)
    async def _generate_followups(
        self,
        question: str,
        answer: str,
        docs: list[Document],
        datasets: list[Dataset],
    ) -> list[str]:
        current_span().set(question=question)
        try:
            gemini = GeminiClient()
            assets_hint = (
                f"Docs: {', '.join(d.filename for d in docs[:6])}; "
                f"Datasets: {', '.join(ds.name for ds in datasets[:6])}"
            )
            prompt = (
                f"Available workspace assets: {assets_hint}\n"
                f"User question: {question}\n"
                f"Assistant answer excerpt: {answer[:600]}\n\n"
                "Suggest 3 short, specific next follow-up questions the user can ask next in the SAME language as the user question."
            )
            result, _, _ = await asyncio.to_thread(
                gemini.generate_structured,
                prompt,
                FollowUpSuggestions,
                "Generate concise, actionable follow-up analytics or document questions grounded in the workspace assets.",
                0.3,
            )
            return [q.strip() for q in result.questions if q.strip()][:3]
        except Exception:
            return []

    @trace(kind="chain", name="insightdock.stream_answer", capture_input=True, capture_output=False)
    async def stream_answer(
        self,
        question: str,
        force_route: str = "auto",
    ) -> AsyncGenerator[dict, None]:
        current_span().set(
            workspace_id=str(self.workspace_id),
            session_id=str(self.session_id),
            force_route=force_route,
            question=question,
        )
        started = time.perf_counter()
        prompt_tokens = 0
        completion_tokens = 0
        citations: list[CitationItem] = []
        sql_artifact: SqlArtifact | None = None
        sql_succeeded: bool | None = None

        docs, datasets = await self._get_workspace_assets()
        if not docs and not datasets:
            msg = (
                "Workspace ini belum memiliki dokumen (PDF/MD/TXT) maupun dataset (CSV/Excel/JSON). "
                "Upload minimal satu file atau klik Load Selected Demo di panel kiri agar saya bisa menganalisisnya."
            )
            yield {"type": "token", "text": msg}
            yield {"type": "done", "route": "rag_only", "latency_ms": 0}
            return

        history_context, last_user_q = await self._get_recent_history(limit=6)

        yield {"type": "status", "message": "Routing query across workspace assets..."}
        route, reason, p_tok, c_tok = await self._decide_route(
            question, docs, datasets, force_route, history_context=history_context
        )
        prompt_tokens += p_tok
        completion_tokens += c_tok
        current_span().set(route=route, route_reason=reason)
        yield {"type": "route", "route": route, "reason": reason}

        if route in {"rag_only", "hybrid"} and docs:
            yield {"type": "status", "message": "Running Hybrid Search (pgvector + Full-Text)..."}
            retrieval_query = (
                f"{last_user_q} {question}"
                if last_user_q and len(question.split()) <= 8
                else question
            )
            citations = await hybrid_retrieve(self.db, self.workspace_id, retrieval_query, top_k=5)
            yield {
                "type": "citations",
                "citations": [c.model_dump(mode="json") for c in citations],
            }

        if route in {"sql_only", "hybrid"} and datasets:
            yield {"type": "status", "message": "Generating & validating read-only SQL..."}
            sql_artifact, s_p, s_c = await run_text_to_sql(
                question, datasets, history_context=history_context
            )
            prompt_tokens += s_p
            completion_tokens += s_c
            sql_succeeded = sql_artifact.error is None
            yield {
                "type": "sql_artifact",
                "artifact": sql_artifact.model_dump(mode="json"),
            }

        yield {"type": "status", "message": "Synthesizing grounded response..."}
        context_parts: list[str] = []
        if history_context:
            context_parts.append(f"=== CONVERSATION HISTORY ===\n{history_context}")

        if citations:
            doc_ctx = "\n\n".join(
                f"[{c.index}] {c.filename} (Page {c.page_number}):\n{c.excerpt}"
                for c in citations
            )
            context_parts.append(f"=== DOCUMENT EVIDENCE ===\n{doc_ctx}")

        if sql_artifact:
            if sql_artifact.error:
                context_parts.append(f"=== SQL EXECUTION ERROR ===\n{sql_artifact.error}")
            else:
                preview_rows = json.dumps(sql_artifact.rows[:30], default=str)
                context_parts.append(
                    f"=== SQL ANALYTICS RESULT ===\n"
                    f"Executed SQL:\n{sql_artifact.sql}\n"
                    f"Returned rows ({sql_artifact.row_count} total, showing up to 30):\n{preview_rows}"
                )

        system_instruction = (
            "You are InsightDock AI, a senior data & document analyst. "
            "Answer strictly using the provided evidence and conversation context. "
            "When referencing facts from DOCUMENT EVIDENCE, cite them inline as [1], [2], etc. "
            "When referencing numbers from SQL ANALYTICS RESULT, cite exact figures clearly. "
            "If evidence is insufficient, state clearly what is missing without fabricating facts. "
            "Respond in the same language as the user's question."
        )
        joined_context = "\n\n".join(context_parts)
        synthesis_prompt = (
            f"{joined_context}\n\n"
            f"User question: {question}"
        )

        gemini = GeminiClient()
        chunks: list[str] = []
        async for event in gemini.stream_text(
            prompt=synthesis_prompt,
            system_instruction=system_instruction,
        ):
            if event["type"] == "token":
                chunks.append(event["text"])
                yield event
            elif event["type"] == "usage":
                prompt_tokens += event["prompt_tokens"]
                completion_tokens += event["completion_tokens"]

        full_answer = "".join(chunks)
        latency_ms = int((time.perf_counter() - started) * 1000)
        est_cost = estimate_cost_usd(prompt_tokens, completion_tokens)

        assistant_msg = ChatMessage(
            session_id=self.session_id,
            role="assistant",
            content=full_answer,
            citations_json=[c.model_dump(mode="json") for c in citations] if citations else None,
            sql_artifact_json=sql_artifact.model_dump(mode="json") if sql_artifact else None,
        )
        self.db.add(assistant_msg)
        await self.db.flush()

        telemetry = AITelemetry(
            workspace_id=self.workspace_id,
            message_id=assistant_msg.id,
            route_taken=route,
            latency_ms=latency_ms,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            estimated_cost_usd=est_cost,
            sql_retried=bool(sql_artifact and sql_artifact.retries > 0),
            sql_succeeded=sql_succeeded,
        )
        self.db.add(telemetry)
        await self.db.commit()

        current_span().set(
            citations_count=len(citations),
            sql_succeeded=sql_succeeded,
            latency_ms=latency_ms,
            total_tokens=prompt_tokens + completion_tokens,
            estimated_cost_usd=round(est_cost, 6),
        )
        current_span().set_output(
            {
                "route": route,
                "answer": full_answer,
                "citations_count": len(citations),
            }
        )

        followups = await self._generate_followups(question, full_answer, docs, datasets)
        if followups:
            yield {"type": "followups", "questions": followups}

        yield {
            "type": "done",
            "message_id": str(assistant_msg.id),
            "route": route,
            "latency_ms": latency_ms,
            "tokens": prompt_tokens + completion_tokens,
            "cost_usd": round(est_cost, 6),
        }
