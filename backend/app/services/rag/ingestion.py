import asyncio
from pathlib import Path
from uuid import UUID

import docx
import fitz  # PyMuPDF
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal
from app.models.entities import Document, DocumentChunk
from app.services.gemini_client import GeminiClient


def _extract_docx_pages(file_path: Path) -> list[tuple[int, str]]:
    """Extract paragraphs and tables from a .docx file, splitting on explicit page breaks when present."""
    document = docx.Document(str(file_path))
    pages: list[list[str]] = [[]]

    for para in document.paragraphs:
        text = para.text.strip()
        if text:
            pages[-1].append(text)
        # Detect explicit Word page break inside paragraph XML
        if "w:br" in para._element.xml and 'w:type="page"' in para._element.xml:
            pages.append([])

    for table in document.tables:
        rows_text: list[str] = []
        for row in table.rows:
            cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
            if any(cells):
                rows_text.append(" | ".join(cells))
        if rows_text:
            pages[-1].append("\n".join(rows_text))

    result: list[tuple[int, str]] = []
    page_num = 1
    for blocks in pages:
        joined = "\n\n".join(blocks).strip()
        if joined:
            result.append((page_num, joined))
            page_num += 1
    return result


def extract_pages(file_path: Path) -> list[tuple[int, str]]:
    """Return list of (1-indexed page_number, text) tuples from PDF, DOCX, TXT, or MD."""
    ext = file_path.suffix.lower()
    if ext == ".pdf":
        pages: list[tuple[int, str]] = []
        with fitz.open(file_path) as pdf:
            for idx, page in enumerate(pdf, start=1):
                text = page.get_text("text").strip()
                if text:
                    pages.append((idx, text))
        return pages

    if ext == ".docx":
        return _extract_docx_pages(file_path)

    raw_text = file_path.read_text(encoding="utf-8", errors="ignore").strip()
    return [(1, raw_text)] if raw_text else []


def chunk_text(text: str, chunk_size: int = 900, overlap: int = 150) -> list[str]:
    """Paragraph-aware overlapping text chunker."""
    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        if len(current) + len(para) + 2 <= chunk_size:
            current = f"{current}\n\n{para}".strip() if current else para
        else:
            if current:
                chunks.append(current)
            if len(para) <= chunk_size:
                tail = current[-overlap:] if current and overlap > 0 else ""
                current = f"{tail}\n{para}".strip() if tail else para
            else:
                step = max(chunk_size - overlap, 200)
                for start in range(0, len(para), step):
                    piece = para[start : start + chunk_size].strip()
                    if piece:
                        chunks.append(piece)
                current = ""

    if current:
        chunks.append(current)
    return chunks


async def ingest_document_by_id(document_id: UUID) -> None:
    """Parse, chunk, embed, and store a document's vectors in PostgreSQL."""
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(Document).where(Document.id == document_id))
        doc = result.scalar_one_or_none()
        if not doc:
            return

        doc.status = "processing"
        doc.error_message = None
        await db.commit()

        try:
            file_path = Path(doc.storage_path)
            pages = await asyncio.to_thread(extract_pages, file_path)
            if not pages:
                raise ValueError("No readable text extracted from document")

            chunk_records: list[tuple[int, int, str]] = []
            chunk_idx = 0
            for page_num, page_text in pages:
                for piece in chunk_text(page_text):
                    chunk_records.append((page_num, chunk_idx, piece))
                    chunk_idx += 1

            gemini = GeminiClient()
            texts = [c[2] for c in chunk_records]
            vectors = await asyncio.to_thread(gemini.embed_texts, texts)

            await db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == doc.id))

            for (page_num, idx, content), vector in zip(chunk_records, vectors, strict=True):
                db.add(
                    DocumentChunk(
                        document_id=doc.id,
                        workspace_id=doc.workspace_id,
                        page_number=page_num,
                        chunk_index=idx,
                        content=content,
                        embedding=vector,
                    )
                )

            doc.page_count = len(pages)
            doc.chunk_count = len(chunk_records)
            doc.status = "ready"
            await db.commit()
        except Exception as exc:
            doc.status = "failed"
            doc.error_message = str(exc)[:500]
            await db.commit()
