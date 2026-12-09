from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field


# === Auth ===
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    full_name: str = Field(default="InsightDock User", max_length=120)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserResponse(BaseModel):
    id: UUID
    email: str
    full_name: str
    is_guest: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


# === Workspaces ===
class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    description: str | None = Field(default=None, max_length=500)


class WorkspaceResponse(BaseModel):
    id: UUID
    name: str
    description: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


# === Documents ===
class DocumentResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    filename: str
    content_type: str
    status: str
    error_message: str | None
    page_count: int
    chunk_count: int
    created_at: datetime

    model_config = {"from_attributes": True}


# === Datasets ===
class DatasetResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    name: str
    physical_table_name: str
    schema_json: list[dict[str, Any]]
    sample_rows_json: list[dict[str, Any]]
    row_count: int
    created_at: datetime

    model_config = {"from_attributes": True}


# === Chat & Artifacts ===
class CitationItem(BaseModel):
    index: int
    document_id: UUID
    filename: str
    page_number: int
    excerpt: str
    score: float


class ChartConfig(BaseModel):
    chart_type: Literal["bar", "line", "pie", "kpi", "table"] = "table"
    title: str = "Query Results"
    x_key: str | None = None
    y_keys: list[str] = Field(default_factory=list)


class SqlArtifact(BaseModel):
    sql: str
    columns: list[str] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    row_count: int = 0
    retries: int = 0
    chart: ChartConfig = Field(default_factory=ChartConfig)
    error: str | None = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    session_id: UUID | None = None
    force_route: Literal["auto", "rag_only", "sql_only", "hybrid"] = "auto"


class ChatMessageResponse(BaseModel):
    id: UUID
    role: str
    content: str
    citations_json: list[dict[str, Any]] | None = None
    sql_artifact_json: dict[str, Any] | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ChatSessionResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    title: str
    created_at: datetime

    model_config = {"from_attributes": True}


# === Metrics / Observability ===
class MetricsSummary(BaseModel):
    total_queries: int
    avg_latency_ms: float
    total_tokens: int
    total_cost_usd: float
    route_breakdown: dict[str, int]
    sql_success_rate: float | None
    recent_runs: list[dict[str, Any]]
