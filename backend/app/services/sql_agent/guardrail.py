import sqlglot
from sqlglot import exp


class SqlGuardrailError(ValueError):
    """Raised when generated SQL violates read-only or workspace isolation rules."""


_FORBIDDEN_NODE_NAMES = (
    "Insert",
    "Update",
    "Delete",
    "Drop",
    "Create",
    "Alter",
    "Command",
    "Grant",
    "Revoke",
    "Merge",
    "Copy",
    "Transaction",
    "Commit",
    "Rollback",
)

FORBIDDEN_NODE_TYPES = tuple(
    cls for name in _FORBIDDEN_NODE_NAMES if (cls := getattr(exp, name, None)) is not None
)

FORBIDDEN_FUNCTIONS = {
    "pg_sleep",
    "pg_read_file",
    "pg_read_binary_file",
    "pg_ls_dir",
    "pg_terminate_backend",
    "pg_cancel_backend",
    "lo_import",
    "lo_export",
    "dblink",
    "dblink_exec",
    "query_to_xml",
}


def validate_and_rewrite_sql(
    raw_sql: str,
    allowed_tables: set[str],
    max_rows: int = 500,
) -> str:
    """Validate SQL at AST level and enforce SELECT-only, workspace table allowlist, and LIMIT.

    Args:
        raw_sql: Raw SQL string produced by LLM.
        allowed_tables: Set of physical table names belonging to the workspace
            (e.g. {'analytics.ds_abc123', 'ds_abc123'}).
        max_rows: Maximum row cap automatically applied when LIMIT is absent.

    Returns:
        Safe, normalized PostgreSQL query string.
    """
    sql = raw_sql.strip().rstrip(";").strip()
    if not sql:
        raise SqlGuardrailError("SQL query is empty")

    try:
        expressions = sqlglot.parse(sql, read="postgres")
    except sqlglot.errors.ParseError as exc:
        raise SqlGuardrailError(f"SQL syntax error: {exc}") from exc

    expressions = [e for e in expressions if e is not None]
    if len(expressions) != 1:
        raise SqlGuardrailError("Only a single SQL statement is allowed")

    tree = expressions[0]
    if not isinstance(tree, (exp.Select, exp.Union)):
        raise SqlGuardrailError(
            f"Only SELECT queries are permitted (got {type(tree).__name__})"
        )

    for forbidden in FORBIDDEN_NODE_TYPES:
        if tree.find(forbidden) is not None:
            raise SqlGuardrailError(
                f"Forbidden SQL operation detected: {forbidden.__name__}"
            )

    for func in tree.find_all(exp.Anonymous, exp.Func):
        fn_name = (func.name or "").lower()
        if fn_name in FORBIDDEN_FUNCTIONS:
            raise SqlGuardrailError(f"Forbidden SQL function detected: {fn_name}")

    cte_names = {cte.alias_or_name.lower() for cte in tree.find_all(exp.CTE)}
    normalized_allowed = {t.lower() for t in allowed_tables}
    bare_allowed = {t.split(".")[-1].lower() for t in allowed_tables}

    referenced_tables = list(tree.find_all(exp.Table))
    if not referenced_tables:
        raise SqlGuardrailError("Query must reference at least one workspace dataset table")

    for tbl in referenced_tables:
        tbl_name = (tbl.name or "").lower()
        schema_name = (tbl.db or "").lower()
        if not schema_name and tbl_name in cte_names:
            continue

        full_name = f"{schema_name}.{tbl_name}" if schema_name else tbl_name
        if schema_name and schema_name != "analytics":
            raise SqlGuardrailError(
                f"Access to schema '{schema_name}' is blocked. Only workspace tables in 'analytics' are allowed."
            )
        if full_name not in normalized_allowed and tbl_name not in bare_allowed:
            raise SqlGuardrailError(
                f"Table '{full_name}' is not in this workspace's allowed datasets"
            )

    if tree.args.get("limit") is None:
        tree = tree.limit(max_rows)

    return tree.sql(dialect="postgres")
