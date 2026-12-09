from uuid import UUID

from arq.connections import RedisSettings

from app.core.config import get_settings
from app.services.rag.ingestion import ingest_document_by_id

settings = get_settings()


async def ingest_document_job(ctx: dict, document_id: str) -> str:
    await ingest_document_by_id(UUID(document_id))
    return f"ingested:{document_id}"


class WorkerSettings:
    functions = [ingest_document_job]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    max_jobs = 4
    job_timeout = 300
