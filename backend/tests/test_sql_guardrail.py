import pytest

from app.services.sql_agent.guardrail import SqlGuardrailError, validate_and_rewrite_sql

ALLOWED = {"analytics.ds_sales123456"}


def test_valid_select_adds_limit():
    sql = "SELECT category, SUM(revenue_usd) AS total FROM analytics.ds_sales123456 GROUP BY category"
    safe = validate_and_rewrite_sql(sql, ALLOWED, max_rows=200)
    assert "LIMIT 200" in safe.upper()
    assert "analytics.ds_sales123456" in safe


def test_valid_cte_query_allowed():
    sql = """
    WITH monthly AS (
        SELECT month, SUM(revenue_usd) AS rev
        FROM analytics.ds_sales123456
        GROUP BY month
    )
    SELECT month, rev FROM monthly ORDER BY month
    """
    safe = validate_and_rewrite_sql(sql, ALLOWED, max_rows=100)
    assert "WITH monthly AS" in safe
    assert "LIMIT 100" in safe.upper()


@pytest.mark.parametrize(
    "malicious_sql",
    [
        "DROP TABLE analytics.ds_sales123456",
        "DELETE FROM analytics.ds_sales123456 WHERE 1=1",
        "UPDATE analytics.ds_sales123456 SET revenue_usd = 0",
        "INSERT INTO analytics.ds_sales123456 VALUES ('x')",
        "SELECT * FROM analytics.ds_sales123456; DROP TABLE users;",
        "SELECT * FROM public.users",
        "SELECT * FROM analytics.ds_other_tenant",
        "SELECT pg_sleep(10) FROM analytics.ds_sales123456",
        "SELECT pg_read_file('/etc/passwd') FROM analytics.ds_sales123456",
    ],
)
def test_blocks_malicious_or_unauthorized_sql(malicious_sql: str):
    with pytest.raises(SqlGuardrailError):
        validate_and_rewrite_sql(malicious_sql, ALLOWED)
