import os
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "InsightDock AI"
    app_version: str = "0.1.0"
    api_v1_prefix: str = "/api/v1"

    # Google Gemini API
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    gemini_embedding_model: str = "gemini-embedding-001"
    embedding_dimension: int = 768

    # Auth & JWT
    jwt_secret_key: str = "dev-secret-key-change-me"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24

    # Database (supports Vercel Marketplace Neon POSTGRES_URL fallback)
    database_url: str = ""
    postgres_url: str = ""
    readonly_database_url: str = ""

    # Redis / ARQ
    redis_url: str = "redis://localhost:6379/0"

    # Storage & CORS
    upload_dir: str = ""
    cors_origins: str = "http://localhost:3000"

    # SQL Safety limits
    sql_max_rows: int = 500
    sql_timeout_ms: int = 5000
    sql_max_retries: int = 2

    # Probe LLM Observability (optional)
    probe_api_key: str = ""
    probe_endpoint: str = "http://localhost:8100"
    probe_project: str = "insightdock"
    probe_enabled: bool = True

    @property
    def is_serverless(self) -> bool:
        return bool(os.getenv("VERCEL"))

    @property
    def resolved_database_url(self) -> str:
        raw = self.database_url or self.postgres_url
        if raw:
            return raw
        return "postgresql+asyncpg://insightdock:insightdock_secret@localhost:5432/insightdock"

    @property
    def resolved_readonly_database_url(self) -> str:
        return self.readonly_database_url or self.resolved_database_url

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        vercel_url = os.getenv("VERCEL_URL")
        if vercel_url:
            origins.append(f"https://{vercel_url}")
        prod_url = os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
        if prod_url:
            origins.append(f"https://{prod_url}")
        return list(dict.fromkeys(origins))

    @property
    def upload_path(self) -> Path:
        raw_dir = self.upload_dir or ("/tmp/uploads" if self.is_serverless else "./uploads")
        path = Path(raw_dir)
        path.mkdir(parents=True, exist_ok=True)
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
