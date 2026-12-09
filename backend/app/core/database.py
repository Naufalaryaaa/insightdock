import asyncio
import ssl
from collections.abc import AsyncGenerator
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings

settings = get_settings()


def _prepare_asyncpg_url(raw_url: str) -> tuple[str, dict]:
    """Convert standard postgres:// URLs (e.g. Neon) into asyncpg-compatible URL + SSL/PgBouncer connect_args."""
    url = raw_url.strip()
    if url.startswith("postgres://"):
        url = "postgresql+asyncpg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://") and "+asyncpg" not in url:
        url = "postgresql+asyncpg://" + url[len("postgresql://") :]

    parts = urlsplit(url)
    query_items = dict(parse_qsl(parts.query, keep_blank_values=True))

    sslmode = query_items.pop("sslmode", "").lower()
    query_items.pop("channel_binding", None)

    clean_url = urlunsplit(
        (parts.scheme, parts.netloc, parts.path, urlencode(query_items), parts.fragment)
    )

    connect_args: dict = {}
    hostname = (parts.hostname or "").lower()
    needs_ssl = sslmode in {"require", "verify-ca", "verify-full"} or (
        hostname not in {"", "localhost", "127.0.0.1", "postgres"}
    )
    if needs_ssl:
        connect_args["ssl"] = ssl.create_default_context()
    # Disable asyncpg prepared statement cache on PgBouncer poolers (e.g. Neon -pooler)
    if "-pooler" in hostname or settings.is_serverless:
        connect_args["statement_cache_size"] = 0
    return clean_url, connect_args


_primary_url, _primary_connect_args = _prepare_asyncpg_url(settings.resolved_database_url)
_readonly_url, _readonly_connect_args = _prepare_asyncpg_url(
    settings.resolved_readonly_database_url
)

_pool_opts: dict = {
    "echo": False,
    "pool_pre_ping": True,
    "pool_size": 4,
    "max_overflow": 6,
    "pool_recycle": 300,
}

engine = create_async_engine(_primary_url, connect_args=_primary_connect_args, **_pool_opts)
readonly_engine = (
    engine
    if _readonly_url == _primary_url
    else create_async_engine(_readonly_url, connect_args=_readonly_connect_args, **_pool_opts)
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


_db_initialized = False
_db_init_lock = asyncio.Lock()


async def init_db() -> None:
    """Ensure pgvector extension, analytics schema, and all ORM tables exist (fast-path when already initialized)."""
    global _db_initialized
    if _db_initialized:
        return
    async with _db_init_lock:
        if _db_initialized:
            return
        async with engine.begin() as conn:
            existing = await conn.execute(text("SELECT to_regclass('public.users')"))
            if existing.scalar() is not None:
                _db_initialized = True
                return

            from app.models import entities  # noqa: F401

            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            await conn.execute(text("CREATE SCHEMA IF NOT EXISTS analytics"))
            await conn.run_sync(Base.metadata.create_all)
        _db_initialized = True


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    await init_db()
    async with AsyncSessionLocal() as session:
        yield session
