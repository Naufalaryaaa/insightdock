from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_owned_workspace
from app.core.database import get_db
from app.models.entities import Dataset, Workspace
from app.schemas.api import DatasetResponse, SqlArtifact
from app.services.sql_agent.dataset_loader import drop_dataset_table, ingest_tabular_dataset
from app.services.sql_agent.executor import execute_user_sandbox_sql

router = APIRouter(prefix="/workspaces/{workspace_id}/datasets", tags=["datasets"])
ALLOWED_TABULAR_EXTENSIONS = {".csv", ".tsv", ".xlsx", ".json"}


class SandboxSqlRequest(BaseModel):
    sql: str = Field(min_length=1, max_length=8000)
    chart_type: Literal["bar", "line", "pie", "kpi", "table"] = "table"
    title: str = "Custom SQL Query"
    x_key: str | None = None
    y_keys: list[str] = Field(default_factory=list)


@router.get("", response_model=list[DatasetResponse])
async def list_datasets(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Dataset)
        .where(Dataset.workspace_id == workspace.id)
        .order_by(Dataset.created_at.desc())
    )
    return [DatasetResponse.model_validate(ds) for ds in result.scalars().all()]


@router.post("/execute-sql", response_model=SqlArtifact)
async def execute_sandbox_sql(
    payload: SandboxSqlRequest,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    """Execute user-edited SQL safely through the sqlglot AST read-only guardrail."""
    result = await db.execute(
        select(Dataset).where(Dataset.workspace_id == workspace.id)
    )
    datasets = list(result.scalars().all())
    if not datasets:
        return SqlArtifact(
            sql=payload.sql,
            error="No datasets in this workspace to query.",
        )

    return await execute_user_sandbox_sql(
        raw_sql=payload.sql,
        datasets=datasets,
        chart_type=payload.chart_type,
        chart_title=payload.title,
        x_key=payload.x_key,
        y_keys=payload.y_keys,
    )


@router.post("", response_model=DatasetResponse, status_code=status.HTTP_201_CREATED)
async def upload_dataset(
    file: UploadFile = File(...),
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    filename = file.filename or "dataset.csv"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_TABULAR_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported dataset format '{ext}'. Allowed: .csv, .tsv, .xlsx, .json",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded dataset file is empty",
        )

    try:
        dataset = await ingest_tabular_dataset(
            db=db,
            workspace_id=workspace.id,
            filename=filename,
            raw_bytes=raw_bytes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return DatasetResponse.model_validate(dataset)


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataset(
    dataset_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Dataset).where(
            Dataset.id == dataset_id,
            Dataset.workspace_id == workspace.id,
        )
    )
    dataset = result.scalar_one_or_none()
    if not dataset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    await drop_dataset_table(db, dataset.physical_table_name)
    await db.delete(dataset)
    await db.commit()
