from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import auth, chat, datasets, documents, metrics, workspaces
from app.core.config import get_settings
from app.core.database import init_db
from app.core.telemetry import flush_telemetry, init_telemetry

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_telemetry(settings)
    await init_db()
    try:
        yield
    finally:
        flush_telemetry()


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Unified Document RAG & Safe Text-to-SQL Analytics Copilot",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix=settings.api_v1_prefix)
app.include_router(workspaces.router, prefix=settings.api_v1_prefix)
app.include_router(documents.router, prefix=settings.api_v1_prefix)
app.include_router(datasets.router, prefix=settings.api_v1_prefix)
app.include_router(chat.router, prefix=settings.api_v1_prefix)
app.include_router(metrics.router, prefix=settings.api_v1_prefix)


@app.get("/health", tags=["health"])
async def health_check():
    return {"status": "ok", "app": settings.app_name, "version": settings.app_version}
