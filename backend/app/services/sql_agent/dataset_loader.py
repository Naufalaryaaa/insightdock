import csv
import io
import json
import re
from pathlib import Path
from uuid import UUID, uuid4

import pandas as pd
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.entities import Dataset

settings = get_settings()

_CURRENCY_PREFIX_RE = re.compile(r"^\s*(?:rp\.?|idr|usd|\$|€|£|sgd)\s*", re.IGNORECASE)
_ID_THOUSANDS_RE = re.compile(r"^-?\d{1,3}(\.\d{3})+(,\d+)?$")
_US_THOUSANDS_RE = re.compile(r"^-?\d{1,3}(,\d{3})+(\.\d+)?$")
_PLAIN_NUM_RE = re.compile(r"^-?\d+(\.\d+)?$")
_COMMA_DEC_RE = re.compile(r"^-?\d+,\d+$")
_NULL_TOKENS = {"", "-", "n/a", "na", "null", "none", "nan"}


def sanitize_identifier(raw: str, fallback: str = "col") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", raw.strip().lower()).strip("_")
    if not cleaned or cleaned[0].isdigit():
        cleaned = f"{fallback}_{cleaned}" if cleaned else fallback
    return cleaned[:60]


def infer_pg_type(series: pd.Series) -> str:
    if pd.api.types.is_bool_dtype(series):
        return "BOOLEAN"
    if pd.api.types.is_integer_dtype(series):
        return "BIGINT"
    if pd.api.types.is_float_dtype(series):
        return "DOUBLE PRECISION"
    return "TEXT"


def _parse_dirty_number(raw: str) -> tuple[float | None, str | None]:
    """Parse dirty currency/percent/formatted numeric strings into float."""
    s = raw.strip()
    if s.lower() in _NULL_TOKENS:
        return None, None

    kind = "numeric"
    if s.endswith("%"):
        kind = "percent"
        s = s[:-1].strip()
    elif _CURRENCY_PREFIX_RE.match(s):
        kind = "currency"
        s = _CURRENCY_PREFIX_RE.sub("", s).strip()

    s = s.replace(" ", "")
    if _ID_THOUSANDS_RE.match(s):
        s = s.replace(".", "").replace(",", ".")
    elif _US_THOUSANDS_RE.match(s):
        s = s.replace(",", "")
    elif _COMMA_DEC_RE.match(s):
        s = s.replace(",", ".")
    elif not _PLAIN_NUM_RE.match(s):
        return None, None

    try:
        return float(s), kind
    except ValueError:
        return None, None


def _clean_dirty_series(series: pd.Series) -> tuple[pd.Series, str | None]:
    """Auto-clean whitespace, null tokens, currency (Rp/$), and percentages into numeric columns."""
    if not (pd.api.types.is_object_dtype(series) or pd.api.types.is_string_dtype(series)):
        return series, None

    cleaned_vals = []
    non_null_strings: list[str] = []
    for val in series:
        if val is None or (isinstance(val, float) and pd.isna(val)):
            cleaned_vals.append(None)
            continue
        if isinstance(val, str):
            stripped = val.strip()
            if stripped.lower() in _NULL_TOKENS:
                cleaned_vals.append(None)
            else:
                cleaned_vals.append(stripped)
                non_null_strings.append(stripped)
        else:
            cleaned_vals.append(val)

    if not non_null_strings:
        return pd.Series(cleaned_vals, index=series.index), None

    # Check boolean strings ("true"/"false"/"yes"/"no")
    bool_map = {"true": True, "false": False, "yes": True, "no": False}
    if all(s.lower() in bool_map for s in non_null_strings):
        mapped = [bool_map[v.lower()] if isinstance(v, str) else v for v in cleaned_vals]
        return pd.Series(mapped, index=series.index, dtype="boolean"), "normalized boolean"

    # Attempt currency / percent / formatted number parsing
    parsed_nums: list[float | None] = []
    matched = 0
    kinds_seen: set[str] = set()
    for v in cleaned_vals:
        if v is None:
            parsed_nums.append(None)
            continue
        if isinstance(v, (int, float)):
            parsed_nums.append(float(v))
            matched += 1
            continue
        num, kind = _parse_dirty_number(str(v))
        if num is not None and kind is not None:
            parsed_nums.append(num)
            matched += 1
            kinds_seen.add(kind)
        else:
            parsed_nums.append(None)

    if matched >= max(1, int(len(non_null_strings) * 0.85)) and kinds_seen & {"currency", "percent"}:
        # Convert to Int64 if all parsed values are whole numbers, else float64
        non_null_nums = [x for x in parsed_nums if x is not None]
        is_all_int = all(x.is_integer() for x in non_null_nums)
        if is_all_int and len(non_null_nums) == len(parsed_nums):
            new_s = pd.Series([int(x) for x in non_null_nums], index=series.index, dtype="int64")
        else:
            new_s = pd.Series(parsed_nums, index=series.index, dtype="float64")
        note = (
            "cleaned currency (Rp/$) -> numeric"
            if "currency" in kinds_seen
            else "cleaned percent (%) -> numeric"
        )
        return new_s, note

    return pd.Series(cleaned_vals, index=series.index), None


def _profile_column(series: pd.Series, col_name: str, pg_type: str, cleaned_note: str | None) -> dict:
    null_count = int(series.isna().sum())
    unique_count = int(series.nunique(dropna=True))
    profile: dict = {
        "name": col_name,
        "type": pg_type,
        "null_count": null_count,
        "unique_count": unique_count,
    }
    if cleaned_note:
        profile["cleaned_note"] = cleaned_note

    if pg_type in {"BIGINT", "DOUBLE PRECISION"}:
        numeric = pd.to_numeric(series, errors="coerce").dropna()
        if not numeric.empty:
            profile["min"] = round(float(numeric.min()), 2)
            profile["max"] = round(float(numeric.max()), 2)
            profile["mean"] = round(float(numeric.mean()), 2)
    return profile


def _detect_csv_delimiter(sample_text: str) -> str:
    """Detect common CSV delimiters (comma, semicolon, tab) safely."""
    first_lines = "\n".join(sample_text.splitlines()[:10])
    try:
        dialect = csv.Sniffer().sniff(first_lines, delimiters=",;\t")
        return dialect.delimiter
    except csv.Error:
        first_line = first_lines.splitlines()[0] if first_lines else ""
        if first_line.count(";") > first_line.count(","):
            return ";"
        if first_line.count("\t") > first_line.count(","):
            return "\t"
        return ","


def _parse_json_dataframe(raw_bytes: bytes) -> pd.DataFrame:
    text_data = raw_bytes.decode("utf-8-sig").strip()
    if not text_data:
        raise ValueError("JSON file is empty")
    try:
        parsed = json.loads(text_data)
    except json.JSONDecodeError:
        lines = [json.loads(line) for line in text_data.splitlines() if line.strip()]
        return pd.json_normalize(lines)

    if isinstance(parsed, list):
        return pd.json_normalize(parsed)
    if isinstance(parsed, dict):
        for val in parsed.values():
            if isinstance(val, list) and val and isinstance(val[0], dict):
                return pd.json_normalize(val)
        return pd.json_normalize([parsed])
    raise ValueError("JSON must contain an array of objects or a JSON object")


def _load_dataframe(filename: str, raw_bytes: bytes) -> pd.DataFrame:
    ext = Path(filename).suffix.lower()
    if ext == ".xlsx":
        try:
            excel = pd.ExcelFile(io.BytesIO(raw_bytes), engine="openpyxl")
            for sheet in excel.sheet_names:
                df = excel.parse(sheet)
                if not df.empty and len(df.columns) > 0:
                    return df
            raise ValueError("Excel workbook contains no non-empty sheets")
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"Failed to parse Excel (.xlsx): {exc}") from exc

    if ext == ".json":
        try:
            return _parse_json_dataframe(raw_bytes)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"Failed to parse JSON: {exc}") from exc

    try:
        decoded_sample = raw_bytes[:8192].decode("utf-8-sig", errors="ignore")
        delimiter = "\t" if ext == ".tsv" else _detect_csv_delimiter(decoded_sample)
        return pd.read_csv(io.BytesIO(raw_bytes), sep=delimiter, encoding="utf-8-sig")
    except Exception as exc:
        raise ValueError(f"Failed to parse CSV: {exc}") from exc


async def ingest_tabular_dataset(
    db: AsyncSession,
    workspace_id: UUID,
    filename: str,
    raw_bytes: bytes,
) -> Dataset:
    df = _load_dataframe(filename, raw_bytes)

    if df.empty or len(df.columns) == 0:
        raise ValueError("Dataset contains no rows or columns")

    seen: dict[str, int] = {}
    safe_columns: list[str] = []
    for idx, col in enumerate(df.columns):
        base = sanitize_identifier(str(col), fallback=f"col_{idx}")
        count = seen.get(base, 0)
        seen[base] = count + 1
        safe_columns.append(base if count == 0 else f"{base}_{count}")
    df.columns = safe_columns

    table_short = f"ds_{uuid4().hex[:12]}"
    physical_table = f"analytics.{table_short}"

    schema_info: list[dict] = []
    col_defs: list[str] = []
    for col in df.columns:
        cleaned_series, cleaned_note = _clean_dirty_series(df[col])
        df[col] = cleaned_series
        pg_type = infer_pg_type(df[col])
        schema_info.append(_profile_column(df[col], col, pg_type, cleaned_note))
        col_defs.append(f'"{col}" {pg_type}')

    if not settings.is_serverless:
        await db.execute(text("CREATE SCHEMA IF NOT EXISTS analytics"))
    await db.execute(text(f"CREATE TABLE {physical_table} ({', '.join(col_defs)})"))

    placeholders = ", ".join(f":{col}" for col in df.columns)
    col_list = ", ".join(f'"{col}"' for col in df.columns)
    insert_stmt = text(f"INSERT INTO {physical_table} ({col_list}) VALUES ({placeholders})")

    records = []
    for row in df.to_dict(orient="records"):
        clean_row = {}
        for k, v in row.items():
            if isinstance(v, (list, dict)):
                clean_row[k] = json.dumps(v, default=str)
            elif pd.isna(v):
                clean_row[k] = None
            elif hasattr(v, "item"):
                clean_row[k] = v.item()
            elif hasattr(v, "isoformat"):
                clean_row[k] = v.isoformat()
            else:
                clean_row[k] = v
        records.append(clean_row)

    batch_size = 500
    for i in range(0, len(records), batch_size):
        await db.execute(insert_stmt, records[i : i + batch_size])

    if not settings.is_serverless:
        await db.execute(
            text(
                f"""
                DO $$
                BEGIN
                    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'analytics_readonly') THEN
                        EXECUTE 'GRANT SELECT ON {physical_table} TO analytics_readonly';
                    END IF;
                END
                $$;
                """
            )
        )

    dataset = Dataset(
        workspace_id=workspace_id,
        name=Path(filename).stem,
        physical_table_name=physical_table,
        schema_json=schema_info,
        sample_rows_json=records[:5],
        row_count=len(records),
    )
    db.add(dataset)
    await db.commit()
    await db.refresh(dataset)
    return dataset


async def ingest_csv_dataset(
    db: AsyncSession,
    workspace_id: UUID,
    filename: str,
    csv_bytes: bytes,
) -> Dataset:
    return await ingest_tabular_dataset(
        db=db,
        workspace_id=workspace_id,
        filename=filename,
        raw_bytes=csv_bytes,
    )


async def drop_dataset_table(db: AsyncSession, physical_table_name: str) -> None:
    if not re.fullmatch(r"analytics\.ds_[a-f0-9]{12}", physical_table_name):
        return
    await db.execute(text(f"DROP TABLE IF EXISTS {physical_table_name}"))
