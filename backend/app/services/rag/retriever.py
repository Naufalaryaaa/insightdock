import asyncio
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.telemetry import current_span, trace
from app.schemas.api import CitationItem
from app.services.gemini_client import GeminiClient


def reciprocal_rank_fusion(
    vector_rows: list[dict],
    fts_rows: list[dict],
    k: int = 60,
    top_n: int = 5,
) -> list[dict]:
    """Combine semantic vector hits and PostgreSQL full-text search hits via RRF."""
    scores: dict[str, float] = {}
    records: dict[str, dict] = {}

    for rank, row in enumerate(vector_rows, start=1):
        cid = str(row["chunk_id"])
        scores[cid] = scores.get(cid, 0.0) + 1.0 / (k + rank)
        records[cid] = row

    for rank, row in enumerate(fts_rows, start=1):
        cid = str(row["chunk_id"])
        scores[cid] = scores.get(cid, 0.0) + 1.0 / (k + rank)
        records.setdefault(cid, row)

    ranked_ids = sorted(scores.keys(), key=lambda cid: scores[cid], reverse=True)[:top_n]
    merged: list[dict] = []
    for cid in ranked_ids:
        item = dict(records[cid])
        item["rrf_score"] = round(scores[cid], 5)
        merged.append(item)
    return merged


@trace(kind="retrieval", name="rag.hybrid_retrieve", capture_input=False, capture_output=False)
async def hybrid_retrieve(
    db: AsyncSession,
    workspace_id: UUID,
    query: str,
    top_k: int = 5,
) -> list[CitationItem]:
    current_span().set(query=query, top_k=top_k, workspace_id=str(workspace_id))
    gemini = GeminiClient()
    query_vec = (await asyncio.to_thread(gemini.embed_texts, [query]))[0]
    vec_literal = "[" + ",".join(f"{x:.6f}" for x in query_vec) + "]"

    vector_sql = text(
        """
        SELECT
            dc.id AS chunk_id,
            dc.document_id,
            d.filename,
            dc.page_number,
            dc.content
        FROM document_chunks dc
        JOIN documents d ON d.id = dc.document_id
        WHERE dc.workspace_id = :workspace_id
          AND d.status = 'ready'
        ORDER BY dc.embedding <=> CAST(:query_vec AS vector)
        LIMIT :candidate_k
        """
    )

    fts_sql = text(
        """
        SELECT
            dc.id AS chunk_id,
            dc.document_id,
            d.filename,
            dc.page_number,
            dc.content
        FROM document_chunks dc
        JOIN documents d ON d.id = dc.document_id
        WHERE dc.workspace_id = :workspace_id
          AND d.status = 'ready'
          AND dc.search_tsv @@ plainto_tsquery('simple', :query)
        ORDER BY ts_rank_cd(dc.search_tsv, plainto_tsquery('simple', :query)) DESC
        LIMIT :candidate_k
        """
    )

    vec_res = await db.execute(
        vector_sql,
        {
            "workspace_id": str(workspace_id),
            "query_vec": vec_literal,
            "candidate_k": top_k * 3,
        },
    )
    fts_res = await db.execute(
        fts_sql,
        {
            "workspace_id": str(workspace_id),
            "query": query,
            "candidate_k": top_k * 3,
        },
    )

    vector_rows = [dict(r._mapping) for r in vec_res.fetchall()]
    fts_rows = [dict(r._mapping) for r in fts_res.fetchall()]
    merged = reciprocal_rank_fusion(vector_rows, fts_rows, top_n=top_k)

    citations = [
        CitationItem(
            index=idx,
            document_id=item["document_id"],
            filename=item["filename"],
            page_number=item["page_number"],
            excerpt=item["content"],
            score=item["rrf_score"],
        )
        for idx, item in enumerate(merged, start=1)
    ]
    current_span().set(
        vector_hits=len(vector_rows),
        fts_hits=len(fts_rows),
        returned_hits=len(citations),
    )
    current_span().set_output(
        [{"filename": c.filename, "page": c.page_number, "score": c.score} for c in citations]
    )
    return citations
