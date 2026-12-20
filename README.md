# VeriCase — AI-Powered Forensic Evidence Intelligence Platform

Built for **DECODEP HACKDAY 2.0** (Official Problem **FOR06: ForensicQuery — Ask Questions Across Evidence**).

> **Core Promise:** Every answer is traceable to evidence. When evidence is insufficient, VeriCase abstains instead of inventing facts.

---

## Implemented Architecture & Stack

- **Frontend (`/web`):** React 18 + Vite + TypeScript + Tailwind CSS 3 (3-pane investigative workbench + Case 042 Demo Loader + `/eval` Scoreboard)
- **Backend (`/server`):** Node.js + Express + TypeScript (`pg` raw parameterized SQL, zero ORM)
- **Database & Hybrid Retrieval:** PostgreSQL 16 + `pgvector` (HNSW cosine) + `tsvector('simple')` (GIN) + Reciprocal Rank Fusion (`k = 60`), strict `WHERE case_id = $1` isolation
- **Ingestion & Validation:** `multer` + `file-type` magic-byte & UTF-8 validation, `pdfjs-dist` (PDF page extraction), file-type chunking, 10 MB/file & 50 MB/case transactional quota, in-process FIFO queue with startup recovery
- **Grounding & Verification:** Server-side `[1..K]` citation mapping, deterministic Citation Validation Gate + 1 silent retry (`ERR-09`), `FR-21` verified sentence-level highlighting, 2-layer abstention (`A1`), and `FR-22` 12-question Case 042 benchmark
- **AI Adapters:** Swappable `EmbeddingProvider` (`gemini-embedding-001`, 768d) and `LlmProvider` (`gemini-3.5-flash-lite`, `responseSchema`) plus deterministic offline mocks

---

## Quickstart (Fresh Clone)

### Prerequisites
- **Node.js 20+** and **npm**
- **PostgreSQL 16 with `pgvector`** — either [Neon PostgreSQL](https://neon.tech) (recommended on Windows) or Docker Compose (`docker-compose.yml`)
- **Google Gemini API Key** (for live Gemini mode; offline tests run without any API key or database)

### 1. Install Dependencies
```bash
cd server && npm install
cd ../web && npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env.local` in the repository root and set your values (`.env.local` is ignored by Git):
```bash
cp .env.example .env.local
```
Set at minimum:
- `DATABASE_URL` — your Neon or local PostgreSQL connection string
- `GEMINI_API_KEY` — required when `EMBEDDING_PROVIDER=gemini` and `LLM_PROVIDER=gemini` (or use `mock` for offline/no-key local runs)
- `CORS_ORIGIN` — defaults to `http://localhost:5173,http://127.0.0.1:5173` in development

### 3. Initialize Database & Sample Data
If using local Docker PostgreSQL:
```bash
docker compose up -d
```
Run the schema migration (enables `pgvector` and creates `cases`, `documents`, `segments`, `eval_runs`, `eval_results`):
```bash
cd server
npm run migrate
```
Deterministic Case 042 files are committed under `sample-data/case-042/`. To regenerate them:
```bash
cd server
npm run generate:case-042
```

### 4. Start Development Servers
Terminal 1 (Backend on `http://localhost:4000`):
```bash
cd server
npm run dev
```
Terminal 2 (Frontend on `http://localhost:5173`, proxies `/api/*` → `http://localhost:4000`):
```bash
cd web
npm run dev
```

Open `http://localhost:5173`, click **Load Demo Case 042**, open the 3-pane workbench, or visit `http://localhost:5173/eval` for the live evaluation scoreboard.

---

## Running Builds & Tests

```bash
# Backend TypeScript build + offline test suite (zero network/DB required)
cd server
npm run build
npm test

# Frontend TypeScript check + production build + Vitest suite
cd web
npm run build
npm test

# Opt-in live Neon PostgreSQL integration test (requires DATABASE_URL in .env.local; uses mock AI)
cd server
RUN_LIVE_DB_TESTS=true npm test
```

---

## Key API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Server health, active models, queue stats |
| `POST / GET` | `/cases` | Create or list isolated case workspaces |
| `GET / PATCH / DELETE` | `/cases/:id` | Get, update (`FR-01`), or delete case (cascades DB + cancels queued jobs + cleans disk) |
| `POST` | `/cases/load-sample` | Idempotent Case 042 loader (6 files through production pipeline) |
| `POST / GET` | `/cases/:id/documents` | Upload validated files (`.pdf`, `.txt`, `.log`, `.md`) or list document statuses |
| `POST` | `/cases/:id/documents/:docId/retry` | Retry a `FAILED` document |
| `DELETE` | `/cases/:id/documents/:docId` | Delete document, segments, and stored disk file |
| `POST` | `/cases/:id/ask` | Hybrid retrieval + grounded answer + validated citations + FR-21 highlights |
| `POST` | `/eval/run` | Run 12-question FR-22 benchmark sequentially with cross-instance advisory lock |
| `GET` | `/eval/runs` | List latest 20 persisted evaluation runs |
| `GET` | `/eval/runs/:runId` | Fetch full persisted run summary and all 12 question outcomes |

---

## Documentation
- [Product Requirements Document (PRD v2.1 — Markdown)](docs/PRD.md)
- [Product Requirements Document (PRD v2.1 — PDF)](docs/VeriCase-PRD.pdf)
- [Architecture & API Specification](docs/ARCHITECTURE.md)
- [UI & User-Flow Specification](docs/UI-FLOW.md)
- [PRD Review Checklist](docs/PRD-REVIEW-CHECKLIST.md)
- [7-Slide Hackathon Pitch Deck](docs/VeriCase-Pitch-Deck.pptx)
