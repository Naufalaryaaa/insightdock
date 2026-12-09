# InsightDock AI — Blueprint & Technical Specification

**Konsep:** Unified Document Copilot (Hybrid RAG) + Business Analytics Copilot (Safe Text-to-SQL)  
**Target Role:** Fullstack Developer & AI Engineer  
**Stack Terpilih:** Next.js (App Router + TypeScript + Tailwind CSS) · FastAPI (Python 3.12) · PostgreSQL (`pgvector` + `tsvector`) · Redis (`arq`) · Google Gemini API (`google-genai`)

---

## 1. Tujuan & Nilai Jual Portofolio

Project ini dirancang untuk menghindari jebakan "ChatGPT wrapper biasa" dengan membuktikan dua pilar kompetensi:
- **Fullstack Engineering:** Auth + Guest Demo, multi-workspace isolation, async ingestion queue, Server-Sent Events (SSE) streaming, interactive charts, citation inspector, Docker Compose, dan automated tests.
- **AI Engineering:** Hybrid Search (Vector + Full-Text RRF), grounded inline citations, AST-validated Text-to-SQL (`sqlglot`), read-only SQL sandbox + self-correction loop, Agentic Query Router, serta Telemetry & Automated Evaluation Suite.

---

## 2. Arsitektur & Alur Data

1. **Document Ingestion (Async):**
   `POST /api/v1/workspaces/{id}/documents` → simpan file + record DB (`queued`) → enqueue ARQ job di Redis → worker mengekstrak teks per halaman (`pymupdf`), memecah chunk dengan overlap, membuat embedding via Gemini (`text-embedding-004` / `gemini-embedding-001`), dan menyimpan ke `document_chunks` (`pgvector` + `tsvector`).
2. **Dataset Ingestion:**
   `POST /api/v1/workspaces/{id}/datasets` → parse CSV via `pandas` → sanitasi nama kolom & tipe data → buat tabel terisolasi `ds_<short_id>` di PostgreSQL (schema `analytics`) → simpan metadata `schema_json` & sampel 3 baris.
3. **Agentic Query Flow (`POST /api/v1/workspaces/{id}/chat/stream`):**
   - **Step 1 (Router):** Gemini structured output mengklasifikasikan pertanyaan ke `rag_only`, `sql_only`, atau `hybrid`.
   - **Step 2a (RAG Branch):** Hybrid Search (Vector Cosine + PostgreSQL `ts_rank` digabung via Reciprocal Rank Fusion) → kembalikan top-k chunk dengan nomor halaman & nama file.
   - **Step 2b (Text-to-SQL Branch):** Prompt dengan `schema_json` + sampel baris → validasi SQL via `sqlglot` (harus single `SELECT`, hanya boleh akses tabel milik workspace) → jalankan dengan role read-only + timeout 5 detik + limit 500 baris → jika error, kirim error balik ke Gemini untuk self-correction (maks 2x).
   - **Step 3 (Synthesis & Telemetry):** Gabungkan hasil ke jawaban streaming SSE dengan sitasi `[1]` dan konfigurasi chart JSON, lalu catat latency, token, dan estimasi cost di tabel `ai_telemetry`.

---

## 3. Roadmap Bertahap

- **Fase 1 (Foundation & Document RAG):** Auth + Guest Login, Workspace CRUD, Upload PDF async, Hybrid Search (`pgvector` + `tsvector`), SSE Chat, Citation cards.
- **Fase 2 (Text-to-SQL & Hybrid Router):** Upload CSV → Auto-Table, `sqlglot` safety guardrail, Read-Only SQL executor + Self-Correction, Auto Chart (Recharts), Agentic Router.
- **Fase 3 (Observability, Evals & Polish):** Telemetry Dashboard, Golden Eval Suite (`backend/evals/`), Seed Data Demo, GitHub Actions CI, & Live Deployment.
