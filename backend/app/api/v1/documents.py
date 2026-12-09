import asyncio
import ipaddress
import re
import socket
import time
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID, uuid4

import httpx
from arq import create_pool
from arq.connections import RedisSettings
from bs4 import BeautifulSoup
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_owned_workspace
from app.core.config import get_settings
from app.core.database import get_db
from app.models.entities import Document, DocumentChunk, Workspace
from app.schemas.api import DocumentResponse
from app.services.gemini_client import GeminiClient
from app.services.rag.ingestion import ingest_document_by_id

router = APIRouter(prefix="/workspaces/{workspace_id}/documents", tags=["documents"])
settings = get_settings()

ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md", ".docx"}


class UrlImportRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2000)


class CompareDocumentsRequest(BaseModel):
    document_id_a: UUID
    document_id_b: UUID
    focus: str = Field(default="", max_length=500)


def _validate_public_url(raw_url: str) -> str:
    """Validate URL scheme and block private/loopback/link-local targets (SSRF guard)."""
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL must start with http:// or https:// and include a valid hostname.",
        )

    host = parsed.hostname.lower()
    if host in {"localhost", "0.0.0.0"} or host.endswith(".local") or host.endswith(".internal"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Local or internal hostnames are not permitted.",
        )

    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not resolve hostname '{host}': {exc}",
        ) from exc

    for info in infos:
        ip_str = info[4][0]
        ip = ipaddress.ip_address(ip_str)
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Access to private or loopback IP addresses is blocked.",
            )
    return url


def _extract_web_page_text(html: str, url: str) -> tuple[str, str]:
    """Return (clean_title, clean_body_text) from HTML."""
    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.string.strip() if soup.title and soup.title.string else ""

    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "header", "iframe"]):
        tag.decompose()

    main = soup.find("main") or soup.find("article") or soup.body or soup
    lines = [line.strip() for line in main.get_text("\n").splitlines() if line.strip()]
    # Deduplicate consecutive identical short lines
    cleaned_lines: list[str] = []
    for line in lines:
        if not cleaned_lines or line != cleaned_lines[-1]:
            cleaned_lines.append(line)

    body = "\n\n".join(cleaned_lines)
    if len(body) > 120_000:
        body = body[:120_000]

    header = f"Source URL: {url}\nTitle: {title or url}\n\n"
    return title, header + body


async def _enqueue_ingestion(document_id: UUID, background_tasks: BackgroundTasks) -> None:
    """Enqueue to Redis ARQ worker locally, or ingest inline in serverless environments."""
    if settings.is_serverless:
        await ingest_document_by_id(document_id)
        return
    try:
        redis = await create_pool(RedisSettings.from_dsn(settings.redis_url))
        await redis.enqueue_job("ingest_document_job", str(document_id))
        await redis.close()
    except Exception:
        background_tasks.add_task(ingest_document_by_id, document_id)


@router.get("", response_model=list[DocumentResponse])
async def list_documents(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Document)
        .where(Document.workspace_id == workspace.id)
        .order_by(Document.created_at.desc())
    )
    return [DocumentResponse.model_validate(d) for d in result.scalars().all()]


@router.post("", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    filename = file.filename or "untitled.txt"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    content = await file.read()
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty",
        )

    ws_dir = settings.upload_path / str(workspace.id)
    ws_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{uuid4().hex}{ext}"
    stored_path = ws_dir / stored_name
    stored_path.write_bytes(content)

    doc = Document(
        workspace_id=workspace.id,
        filename=filename,
        content_type=file.content_type or "application/octet-stream",
        storage_path=str(stored_path),
        status="queued",
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)

    await _enqueue_ingestion(doc.id, background_tasks)
    await db.refresh(doc)
    return DocumentResponse.model_validate(doc)


@router.post("/from-url", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED)
async def import_document_from_url(
    payload: UrlImportRequest,
    background_tasks: BackgroundTasks,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    """Fetch a public web page (SSRF-protected), extract clean text, and index it into RAG."""
    safe_url = await asyncio.to_thread(_validate_public_url, payload.url)

    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=20.0,
            headers={"User-Agent": "InsightDockAI-Bot/1.0 (+https://localhost)"},
        ) as client:
            resp = await client.get(safe_url)
            resp.raise_for_status()
            # Re-verify final redirected host against SSRF
            final_url = str(resp.url)
            await asyncio.to_thread(_validate_public_url, final_url)
            content_type = resp.headers.get("content-type", "")
            raw_text = resp.text
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to fetch URL: {exc}",
        ) from exc

    if "html" in content_type.lower() or "<html" in raw_text[:500].lower():
        title, extracted = _extract_web_page_text(raw_text, final_url)
    else:
        title = ""
        extracted = f"Source URL: {final_url}\n\n{raw_text[:120_000]}"

    if len(extracted.strip()) < 40:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not extract readable text from that URL.",
        )

    parsed = urlparse(final_url)
    slug_source = title or f"{parsed.netloc}{parsed.path}"
    clean_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", slug_source).strip("_")[:64] or "webpage"
    display_filename = f"{clean_slug}.url"

    ws_dir = settings.upload_path / str(workspace.id)
    ws_dir.mkdir(parents=True, exist_ok=True)
    stored_path = ws_dir / f"{uuid4().hex}.txt"
    stored_path.write_text(extracted, encoding="utf-8")

    doc = Document(
        workspace_id=workspace.id,
        filename=display_filename,
        content_type="text/uri-list",
        storage_path=str(stored_path),
        status="queued",
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)

    await _enqueue_ingestion(doc.id, background_tasks)
    await db.refresh(doc)
    return DocumentResponse.model_validate(doc)


@router.post("/compare")
async def compare_documents(
    payload: CompareDocumentsRequest,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    """Compare two indexed workspace documents side-by-side with page-level citations."""
    if payload.document_id_a == payload.document_id_b:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please choose two different documents to compare.",
        )

    started = time.perf_counter()
    docs_res = await db.execute(
        select(Document).where(
            Document.workspace_id == workspace.id,
            Document.id.in_([payload.document_id_a, payload.document_id_b]),
        )
    )
    docs_map = {d.id: d for d in docs_res.scalars().all()}
    doc_a = docs_map.get(payload.document_id_a)
    doc_b = docs_map.get(payload.document_id_b)

    if not doc_a or not doc_b:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or both selected documents were not found in this workspace.",
        )
    if doc_a.status != "ready" or doc_b.status != "ready":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Both documents must finish indexing (status: ready) before comparing.",
        )

    chunks_a_res = await db.execute(
        select(DocumentChunk)
        .where(DocumentChunk.document_id == doc_a.id)
        .order_by(DocumentChunk.page_number.asc(), DocumentChunk.chunk_index.asc())
        .limit(12)
    )
    chunks_b_res = await db.execute(
        select(DocumentChunk)
        .where(DocumentChunk.document_id == doc_b.id)
        .order_by(DocumentChunk.page_number.asc(), DocumentChunk.chunk_index.asc())
        .limit(12)
    )
    chunks_a = chunks_a_res.scalars().all()
    chunks_b = chunks_b_res.scalars().all()

    text_a = "\n\n".join(f"[A p.{c.page_number}] {c.content}" for c in chunks_a)
    text_b = "\n\n".join(f"[B p.{c.page_number}] {c.content}" for c in chunks_b)

    focus_line = (
        f"User comparison focus: {payload.focus.strip()}\n"
        if payload.focus.strip()
        else "Provide a comprehensive comparison across all major themes, policies, numbers, and dates.\n"
    )
    prompt = (
        f"{focus_line}\n"
        f"=== DOCUMENT A: {doc_a.filename} ({doc_a.page_count} pages) ===\n{text_a}\n\n"
        f"=== DOCUMENT B: {doc_b.filename} ({doc_b.page_count} pages) ===\n{text_b}\n\n"
        "Produce a crisp, structured Markdown report containing:\n"
        "1. **Executive Summary** (2-3 sentences)\n"
        "2. **Side-by-Side Comparison Table** (`| Aspect | Document A | Document B |`)\n"
        "3. **Key Similarities** (cite inline as `[A p.X]` or `[B p.Y]`)\n"
        "4. **Key Differences & Contradictions** (cite inline as `[A p.X]` or `[B p.Y]`)\n"
        "5. **Actionable Takeaways**\n"
        "Match the language of the user's focus if provided (otherwise use Indonesian if documents are in Indonesian or English/Indonesian clearly)."
    )

    gemini = GeminiClient()
    system_instruction = (
        "You are an expert document comparison analyst. Compare Document A and Document B "
        "strictly using the provided excerpts and always attach exact page citations like [A p.1] or [B p.2]. "
        "Never invent facts not present in the documents."
    )

    def _run_compare() -> tuple[str, int, int]:
        resp = gemini.client.models.generate_content(
            model=gemini.chat_model,
            contents=prompt,
            config={"system_instruction": system_instruction, "temperature": 0.2},
        )
        usage = resp.usage_metadata
        p_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
        c_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
        return resp.text or "", p_tok, c_tok

    markdown, p_tok, c_tok = await asyncio.to_thread(_run_compare)
    latency_ms = int((time.perf_counter() - started) * 1000)

    return {
        "doc_a": {"id": str(doc_a.id), "filename": doc_a.filename, "page_count": doc_a.page_count},
        "doc_b": {"id": str(doc_b.id), "filename": doc_b.filename, "page_count": doc_b.page_count},
        "comparison_markdown": markdown,
        "latency_ms": latency_ms,
        "tokens": p_tok + c_tok,
    }


@router.get("/{document_id}/chunks")
async def get_document_chunks(
    document_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    doc_res = await db.execute(
        select(Document).where(
            Document.id == document_id,
            Document.workspace_id == workspace.id,
        )
    )
    doc = doc_res.scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    chunk_res = await db.execute(
        select(DocumentChunk)
        .where(DocumentChunk.document_id == doc.id)
        .order_by(DocumentChunk.page_number.asc(), DocumentChunk.chunk_index.asc())
        .limit(40)
    )
    return [
        {
            "id": str(c.id),
            "page_number": c.page_number,
            "chunk_index": c.chunk_index,
            "content": c.content,
        }
        for c in chunk_res.scalars().all()
    ]


@router.get("/{document_id}/file")
async def download_document_file(
    document_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Document).where(
            Document.id == document_id,
            Document.workspace_id == workspace.id,
        )
    )
    doc = result.scalar_one_or_none()
    if not doc or not Path(doc.storage_path).exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document file not found")

    return FileResponse(
        path=doc.storage_path,
        media_type=doc.content_type,
        filename=doc.filename,
    )


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Document).where(
            Document.id == document_id,
            Document.workspace_id == workspace.id,
        )
    )
    doc = result.scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    file_path = Path(doc.storage_path)
    if file_path.exists():
        file_path.unlink(missing_ok=True)

    await db.delete(doc)
    await db.commit()
