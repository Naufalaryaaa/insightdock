# InsightDock AI — Unified Document & Data Analytics Copilot

> **Fullstack + AI Engineer Portfolio Project**  
> One AI workspace to query **unstructured documents** (PDF, DOCX, Markdown, TXT, Web URLs via Hybrid RAG with grounded citations) and **structured tabular data** (CSV, TSV, Excel, JSON via safe Text-to-SQL with auto-charts & self-correction) using an **Agentic Query Router**.

### Live Demo

**Try it live (no sign-up required — click _Continue with Guest Demo_):**  
**[https://insightdock-ai.vercel.app](https://insightdock-ai.vercel.app)**

**Live LLM Observability & Evals (Probe):**  
**[https://probe-eval.vercel.app](https://probe-eval.vercel.app)** ([Repo](https://github.com/Naufalaryaaa/probe)) — live traces & CI eval diffs from InsightDock AI.

---

## Screenshots

### Landing & Instant Guest Workspace
![InsightDock AI Landing Page](./docs/screenshots/landing.png)

### Multi-Format Workspace & Demo Packs
![InsightDock AI Workspace Home](./docs/screenshots/workspace-home.png)

### Hybrid RAG + Text-to-SQL Copilot Response
![InsightDock AI Hybrid Answer](./docs/screenshots/copilot-answer.png)

### Interactive SQL Results, Grounded Sources & Follow-Ups
![InsightDock AI Sources and Follow-Ups](./docs/screenshots/copilot-chart-sources.png)

---

## Key Features

- **Multi-Workspace & One-Click Guest Demo:** Workspace isolation with JWT authentication, email sign-up/sign-in, and instant guest mode so reviewers can test all features immediately.
- **Document Copilot (Hybrid RAG):**
  - Supports **PDF, DOCX, Markdown, TXT**, and **Web URL** ingestion (SSRF-protected) with side-by-side **Document Comparison**.
  - Hybrid retrieval combining `pgvector` semantic similarity + PostgreSQL `tsvector` full-text search using **Reciprocal Rank Fusion (RRF)**.
  - Clean inline citations (`[1]`, `[2]`) paired with Perplexity-style **Sources** cards that expand formatted Markdown excerpts linked directly to source document & page number.
- **Business Analytics Copilot (Safe Text-to-SQL):**
  - Upload **any CSV (`,` / `;`), TSV, Excel (`.xlsx`), or JSON** schema — automatic delimiter detection, dirty-data cleaning (currency/percentage/boolean normalization), statistical column profiling, and isolated SQL sandbox tables.
  - AST-level SQL validation via `sqlglot` (strict `SELECT`-only guardrail blocking `DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, multi-statements).
  - Read-only execution with timeout & row limit + **self-correction loop** (up to 2 retries on SQL errors).
  - Interactive chart switcher (`Bar`, `Line`, `Pie`, `Table`) rendered with Recharts, **Live SQL Sandbox editor**, **Pin to Dashboard**, and **CSV / Markdown export**.
- **Agentic Query Router, Memory & SSE Streaming:** Classifies queries into `rag_only`, `sql_only`, or `hybrid`, maintains multi-turn conversational memory, streams real-time tokens via SSE, and generates contextual **follow-up questions**.
- **AI Observability & Live Security Benchmark:** Tracks latency, token usage, estimated cost, route distribution, and runs a live 10-case AI & SQL Guardrail benchmark directly from the UI (plus CLI script `backend/evals/run_evals.py`).
- **Responsive Desktop & Mobile UI:** Clean dark workspace with collapsible slide-over drawer on mobile devices.

---

## Architecture

```mermaid
flowchart TD
    User["User (Browser / Mobile)"] --> FE["Frontend: Next.js 15 + TypeScript + Tailwind"]
    FE -->|"REST API & SSE Stream"| API["Backend: FastAPI (Python 3.12)"]

    API --> Router["Agentic Query Router (Gemini)"]
    Router --> RAG["Hybrid RAG Service (pgvector + tsvector RRF)"]
    Router --> SQL["Text-to-SQL Agent (sqlglot Guardrail + Self-Retry)"]
    API --> Queue["Inline (Vercel) / Redis ARQ Worker (Docker)"]
    Queue --> PG["PostgreSQL + pgvector (Neon / Local)"]
    RAG --> PG
    SQL -->|"Read-Only + Timeout"| PG
    Router --> Gemini["Google Gemini API (google-genai)"]
    RAG --> Gemini
    SQL --> Gemini
```

See the full architecture, ERD, and roadmap in [docs/BLUEPRINT.md](./docs/BLUEPRINT.md).

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Recharts, `react-markdown`, Lucide Icons
- **Backend:** FastAPI, Python 3.12, SQLAlchemy 2.0 (async), Pydantic v2, `google-genai`, `sqlglot`, `pymupdf`, `python-docx`, `openpyxl`, `pandas`
- **Database & Queue:** PostgreSQL 16 + `pgvector` (Neon Serverless in production), Redis 7 + ARQ (local worker)
- **Deployment & CI:** Vercel Services (Next.js + FastAPI Fluid Compute), Docker Compose, `pytest`, GitHub Actions CI

---

## Quick Start (Docker Compose)

1. **Clone & configure environment**
   ```bash
   git clone https://github.com/Naufalaryaaa/insightdock.git
   cd insightdock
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
