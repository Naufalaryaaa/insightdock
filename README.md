# InsightDock AI — Unified Document & Data Analytics Copilot

> **Fullstack + AI Engineer Portfolio Project**  
> One AI workspace to query **unstructured documents** (PDF/Markdown via Hybrid RAG with grounded citations) and **structured tabular data** (CSV via safe Text-to-SQL with auto-charts & self-correction) using an **Agentic Query Router**.

---

## Key Features

- **Workspace & One-Click Guest Demo:** Multi-workspace isolation with JWT authentication plus instant guest mode so reviewers can try the app without registration.
- **Document Copilot (Hybrid RAG):**
  - Async PDF/TXT/Markdown ingestion via Redis + ARQ background worker.
  - Hybrid retrieval combining `pgvector` semantic similarity + PostgreSQL `tsvector` full-text search using **Reciprocal Rank Fusion (RRF)**.
  - Grounded inline citations (`[1]`, `[2]`) linked directly to source document & page number.
- **Business Analytics Copilot (Safe Text-to-SQL):**
  - Upload CSV files to automatically infer schemas and load isolated sandbox tables.
  - AST-level SQL validation via `sqlglot` (strict `SELECT`-only guardrail blocking `DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, multi-statements).
  - Read-only execution with timeout & row limit + **self-correction loop** (up to 2 retries on SQL errors).
  - Automatic chart recommendation (`bar`, `line`, `pie`, `kpi`, `table`) rendered with Recharts, plus *Inspect SQL* and *Export CSV*.
- **Agentic Query Router & SSE Streaming:** Automatically classifies queries into `rag_only`, `sql_only`, or `hybrid` and streams real-time step updates and tokens over Server-Sent Events (SSE).
- **AI Observability & Evaluation Suite:** Tracks latency, token usage, estimated cost, route distribution, and includes a golden evaluation script (`backend/evals/run_evals.py`).

---

## Architecture

```mermaid
flowchart TD
    User["User (Browser)"] --> FE["Frontend: Next.js + TypeScript + Tailwind"]
    FE -->|"REST API & SSE Stream"| API["Backend: FastAPI (Python)"]

    API --> Router["Agentic Query Router (Gemini)"]
    Router --> RAG["Hybrid RAG Service (pgvector + tsvector)"]
    Router --> SQL["Text-to-SQL Agent (sqlglot Guardrail + Retry)"]
    API --> Queue["Redis Queue (ARQ)"]
    Queue --> Worker["Ingestion Worker"]
    Worker --> PG["PostgreSQL + pgvector"]
    RAG --> PG
    SQL -->|"Read-Only + Timeout"| PG
    Router --> Gemini["Google Gemini API (google-genai)"]
    RAG --> Gemini
    SQL --> Gemini
```

See the full architecture, ERD, and roadmap in [docs/BLUEPRINT.md](./docs/BLUEPRINT.md).

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS, Recharts, Lucide Icons
- **Backend:** FastAPI, Python 3.12, SQLAlchemy 2.0 (async), Pydantic v2, `google-genai`, `sqlglot`, `pymupdf`, `pandas`
- **Database & Queue:** PostgreSQL 16 + `pgvector`, Redis 7 + ARQ
- **Infra & Testing:** Docker Compose, `pytest`, GitHub Actions CI

---

## Quick Start (Docker Compose)

1. **Clone & configure environment**
   ```bash
   cp .env.example .env
   # Add your GEMINI_API_KEY in .env
   ```

2. **Start all services**
   ```bash
   docker compose up --build
   ```

3. **Open the apps**
   - Frontend: `http://localhost:3000`
   - FastAPI Docs (Swagger): `http://localhost:8000/docs`

---

## Local Development (Without Docker for App Services)

### 1. Start PostgreSQL (`pgvector`) & Redis
```bash
docker compose up -d postgres redis
```

### 2. Run FastAPI Backend & ARQ Worker
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Run API server
uvicorn app.main:app --reload --port 8000

# In a second terminal, run background ingestion worker
arq app.workers.worker.WorkerSettings
```

### 3. Run Next.js Frontend
```bash
cd frontend
npm install
npm run dev
```

---

## Running Tests & AI Evals

```bash
# Backend unit & guardrail security tests
cd backend
pytest -v

# Run golden evaluation benchmark (requires running DB & GEMINI_API_KEY)
python -m evals.run_evals
```
