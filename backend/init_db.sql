-- Enable pgvector extension for semantic embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- Dedicated schema for user-uploaded CSV analytics tables
CREATE SCHEMA IF NOT EXISTS analytics;

-- Read-only database role for safe Text-to-SQL execution
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'analytics_readonly') THEN
        CREATE ROLE analytics_readonly LOGIN PASSWORD 'readonly_secret';
    END IF;
END
$$;

GRANT USAGE ON SCHEMA analytics TO analytics_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO analytics_readonly;
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO analytics_readonly;
ALTER ROLE analytics_readonly SET statement_timeout = '5s';
