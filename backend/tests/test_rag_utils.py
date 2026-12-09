from app.services.rag.ingestion import chunk_text
from app.services.rag.retriever import reciprocal_rank_fusion


def test_chunk_text_splits_long_content_with_overlap():
    text = "\n\n".join([f"Paragraph {i}: " + ("analysis " * 40) for i in range(6)])
    chunks = chunk_text(text, chunk_size=500, overlap=80)
    assert len(chunks) >= 3
    assert all(len(c) > 0 for c in chunks)


def test_rrf_boosts_documents_present_in_both_vector_and_fts():
    vector_hits = [
        {"chunk_id": "a", "content": "Vector top 1"},
        {"chunk_id": "b", "content": "Shared hybrid hit"},
        {"chunk_id": "c", "content": "Vector only"},
    ]
    fts_hits = [
        {"chunk_id": "b", "content": "Shared hybrid hit"},
        {"chunk_id": "d", "content": "FTS only"},
    ]
    merged = reciprocal_rank_fusion(vector_hits, fts_hits, top_n=3)
    assert merged[0]["chunk_id"] == "b"
    assert merged[0]["rrf_score"] > merged[1]["rrf_score"]
