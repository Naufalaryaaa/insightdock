import asyncio
import json
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import engine, readonly_engine
from app.core.telemetry import current_span, trace
from app.models.entities import Dataset
from app.schemas.api import ChartConfig, SqlArtifact
from app.services.gemini_client import GeminiClient
from app.services.sql_agent.guardrail import SqlGuardrailError, validate_and_rewrite_sql

settings = get_settings()


class SqlGenerationOutput(BaseModel):
    sql: str = Field(description="A single read-only PostgreSQL SELECT query.")
    chart_type: Literal["bar", "line", "pie", "kpi", "table"] = Field(
        description="Best visualization type for the query output (use 'table' if unsure).",
    )
    chart_title: str = Field(description="Short readable title for the analytics result.")
    x_key: str | None = Field(
        description="Column name for X-axis or category label, or null if not applicable.",
    )
    y_keys: list[str] = Field(
        description="Numeric column name(s) for Y-axis or KPI value (empty list if not applicable).",
    )


def _format_datasets_context(datasets: list[Dataset]) -> str:
    blocks: list[str] = []
    for ds in datasets:
        cols = ", ".join(f"{c['name']} ({c['type']})" for c in ds.schema_json)
        samples = json.dumps(ds.sample_rows_json[:3], default=str)
        blocks.append(
            f"- Dataset name: {ds.name}\n"
            f"  PostgreSQL table: {ds.physical_table_name}\n"
            f"  Row count: {ds.row_count}\n"
            f"  Columns: {cols}\n"
            f"  Sample rows: {samples}"
        )
    return "\n\n".join(blocks)


async def execute_readonly_sql(safe_sql: str) -> tuple[list[str], list[dict]]:
    """Run validated SQL against the read-only role (or read-only transaction fallback) with timeout."""
    use_primary_ro = settings.resolved_readonly_database_url == settings.resolved_database_url
    if not use_primary_ro:
        try:
            async with readonly_engine.connect() as conn:
                await conn.execute(
                    text(f"SET LOCAL statement_timeout = '{settings.sql_timeout_ms}ms'")
                )
                await conn.execute(text("SET LOCAL search_path TO analytics"))
                res = await conn.execute(text(safe_sql))
                columns = list(res.keys())
                rows = [dict(r._mapping) for r in res.fetchmany(settings.sql_max_rows)]
                return columns, rows
        except Exception as exc:
            err_lower = str(exc).lower()
            if "analytics_readonly" not in err_lower and "password authentication failed" not in err_lower:
                raise

    async with engine.connect() as conn:
        await conn.execute(text("SET TRANSACTION READ ONLY"))
        await conn.execute(
            text(f"SET LOCAL statement_timeout = '{settings.sql_timeout_ms}ms'")
        )
        await conn.execute(text("SET LOCAL search_path TO analytics"))
        res = await conn.execute(text(safe_sql))
        columns = list(res.keys())
        rows = [dict(r._mapping) for r in res.fetchmany(settings.sql_max_rows)]
        return columns, rows


async def execute_user_sandbox_sql(
    raw_sql: str,
    datasets: list[Dataset],
    chart_type: Literal["bar", "line", "pie", "kpi", "table"] = "table",
    chart_title: str = "Custom SQL Result",
    x_key: str | None = None,
    y_keys: list[str] | None = None,
) -> SqlArtifact:
    """Validate and execute user-edited SQL strictly through the AST read-only guardrail."""
    allowed_tables = {ds.physical_table_name for ds in datasets}
    try:
        safe_sql = validate_and_rewrite_sql(
            raw_sql,
            allowed_tables=allowed_tables,
            max_rows=settings.sql_max_rows,
        )
        columns, rows = await execute_readonly_sql(safe_sql)
        inferred_x = x_key if (x_key and x_key in columns) else (columns[0] if columns else None)
        inferred_y = [k for k in (y_keys or []) if k in columns]
        if not inferred_y and columns:
            inferred_y = [c for c in columns if c != inferred_x][:2]
        return SqlArtifact(
            sql=safe_sql,
            columns=columns,
            rows=rows,
            row_count=len(rows),
            retries=0,
            chart=ChartConfig(
                chart_type=chart_type,
                title=chart_title,
                x_key=inferred_x,
                y_keys=inferred_y,
            ),
        )
    except (SqlGuardrailError, Exception) as exc:
        return SqlArtifact(
            sql=raw_sql,
            retries=0,
            chart=ChartConfig(chart_type=chart_type, title=chart_title),
            error=str(exc),
        )


@trace(kind="tool", name="sql_agent.run_text_to_sql", capture_input=False, capture_output=False)
async def run_text_to_sql(
    question: str,
    datasets: list[Dataset],
    history_context: str = "",
) -> tuple[SqlArtifact, int, int]:
    """Generate, validate, execute, and self-correct a PostgreSQL query."""
    gemini = GeminiClient()
    allowed_tables = {ds.physical_table_name for ds in datasets}
    current_span().set(
        question=question,
        dataset_count=len(datasets),
        allowed_tables=sorted(allowed_tables),
    )
    schema_context = _format_datasets_context(datasets)

    system_prompt = (
        "You are an expert PostgreSQL Data Analyst. "
        "Generate a single safe, accurate PostgreSQL SELECT query using ONLY the provided tables. "
        "Always qualify table names exactly as given (e.g. analytics.ds_xxxx). "
        "Use readable column aliases and choose the best chart_type for visualizing the result. "
        "If recent conversation history is provided, resolve follow-up references (like 'only Jakarta' or 'as a pie chart') using that context."
    )

    total_prompt_tokens = 0
    total_completion_tokens = 0
    last_error: str | None = None
    last_sql: str = ""

    for attempt in range(settings.sql_max_retries + 1):
        retry_hint = ""
        if last_error:
            retry_hint = (
                f"\n\nYour previous SQL failed:\nSQL: {last_sql}\nError: {last_error}\n"
                "Fix the SQL query and ensure it is a valid single SELECT statement."
            )

        history_block = (
            f"Recent conversation history:\n{history_context}\n\n"
            if history_context
            else ""
        )
        user_prompt = (
            f"Available workspace tables:\n{schema_context}\n\n"
            f"{history_block}"
            f"User question: {question}{retry_hint}"
        )

        generated, p_tok, c_tok = await asyncio.to_thread(
            gemini.generate_structured,
            user_prompt,
            SqlGenerationOutput,
            system_prompt,
            0.1,
        )
        total_prompt_tokens += p_tok
        total_completion_tokens += c_tok
        last_sql = generated.sql

        try:
            safe_sql = validate_and_rewrite_sql(
                generated.sql,
                allowed_tables=allowed_tables,
                max_rows=settings.sql_max_rows,
            )
            columns, rows = await execute_readonly_sql(safe_sql)
            chart = ChartConfig(
                chart_type=generated.chart_type,
                title=generated.chart_title,
                x_key=generated.x_key,
                y_keys=generated.y_keys,
            )
            artifact = SqlArtifact(
                sql=safe_sql,
                columns=columns,
                rows=rows,
                row_count=len(rows),
                retries=attempt,
                chart=chart,
            )
            current_span().set(
                retries=attempt,
                row_count=len(rows),
                chart_type=generated.chart_type,
            )
            current_span().set_output({"sql": safe_sql, "row_count": len(rows), "columns": columns})
            return artifact, total_prompt_tokens, total_completion_tokens
        except (SqlGuardrailError, Exception) as exc:
            last_error = str(exc)

    failed_artifact = SqlArtifact(
        sql=last_sql,
        retries=settings.sql_max_retries,
        error=f"SQL execution failed after {settings.sql_max_retries + 1} attempts: {last_error}",
    )
    current_span().set(retries=settings.sql_max_retries, sql_error=failed_artifact.error)
    current_span().set_output({"sql": last_sql, "error": failed_artifact.error})
    return failed_artifact, total_prompt_tokens, total_completion_tokens
