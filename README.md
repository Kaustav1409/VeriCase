# VeriCase

**AI-Powered Forensic Evidence Intelligence | Evidence-Grounded Investigation | Verified Citations | Zero-Fabrication Approach**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-veri--case.vercel.app-D91E3E?style=flat-square)](https://veri-case.vercel.app/)
[![Backend Health](https://img.shields.io/badge/API%20Health-vericase--api.onrender.com-5DD39E?style=flat-square)](https://vericase-api.onrender.com/health)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/Neon%20PostgreSQL-pgvector-336791?style=flat-square)](https://neon.tech/)
[![Google Gemini](https://img.shields.io/badge/AI-Google%20Gemini-4285F4?style=flat-square)](https://ai.google.dev/)

VeriCase is a case-isolated forensic evidence intelligence platform built for **DECODEP HACKDAY 2.0 — Official Problem FOR06 (ForensicQuery: Ask Questions Across Evidence)**. It enables investigators to upload fictional case documents, query across multiple evidence formats in natural language, inspect server-validated citations with sentence-level verbatim highlights, and receive explicit abstentions when the available evidence does not support an answer.

- **Live Frontend:** [https://veri-case.vercel.app/](https://veri-case.vercel.app/)
- **Live Backend:** [https://vericase-api.onrender.com](https://vericase-api.onrender.com) ([`/health`](https://vericase-api.onrender.com/health))
- **GitHub Repository:** [https://github.com/Kaustav1409/VeriCase](https://github.com/Kaustav1409/VeriCase)
- **Canonical Specification:** [PRD v2.1 (`docs/PRD.md`)](docs/PRD.md) · [Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md) · [UI Flow (`docs/UI-FLOW.md`)](docs/UI-FLOW.md)

---

## Homepage Preview

![VeriCase Homepage Preview](docs/assets/vericase-homepage.png)

*The live VeriCase forensic evidence investigation workbench.*

---

## Table of Contents

- [Overview](#overview)
- [Problem Statement](#problem-statement)
- [Proposed Solution](#proposed-solution)
- [Key Features](#key-features)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [How VeriCase Works](#how-vericase-works)
- [Evidence-Grounded AI and Citation Validation](#evidence-grounded-ai-and-citation-validation)
- [Evaluation and Benchmarking](#evaluation-and-benchmarking)
- [Repository Structure](#repository-structure)
- [Live Deployment](#live-deployment)
- [Local Setup and Installation](#local-setup-and-installation)
- [Environment Variables](#environment-variables)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Security, Limitations, and Responsible Use](#security-limitations-and-responsible-use)
- [Roadmap](#roadmap)
- [Contributors and Credits](#contributors-and-credits)

---

## Overview

VeriCase is a full-stack retrieval-augmented investigation workbench designed around traceability and disciplined uncertainty handling. Within the platform, users can:

- Create strictly isolated investigation cases (`cases` scoped by `case_id`).
- Upload and index multi-format fictional forensic evidence (`.pdf`, `.txt`, `.log`, `.md`).
- Search across all indexed case files using PostgreSQL hybrid retrieval (`pgvector` cosine similarity + `tsvector` full-text search merged via Reciprocal Rank Fusion).
- Ask natural-language investigative questions across case documents.
- Receive structured answers (`ANSWERED`, `PARTIAL`, `CONFLICTING`, or `ABSTAINED`) grounded strictly in retrieved source passages.
- Verify citations server-side against retrieved segments and inspect exact verbatim excerpts with FR-21 sentence-level highlighting.
- Load a deterministic 6-file synthetic demo case (**Case 042**) and run the 12-question **FR-22 Evaluation Scoreboard** (`/eval`) to measure citation validity, Recall@K, abstention accuracy, and latency.

---

## Problem Statement

**Official Problem (FOR06):** *"Manually searching many reports, messages and logs takes significant time."*

Investigative document review suffers from four compounding failure modes:

1. **Cross-file fragmentation:** Key facts for a single question are often split across PDF incident reports, badge access logs, chat exports, IT audit notes, and witness statements.
2. **Vocabulary mismatch:** Pure keyword search misses semantic equivalents (for example, *"unauthorized entry"* vs. *"forced rear door"*), while pure semantic search can miss exact forensic tokens such as `Badge #4418`, timestamps (`22:14:09`), or error codes (`ERR_5042`).
3. **Negative-search overhead:** Confirming that a requested fact does **not** exist in a case file manually requires reading every document end to end.
4. **Unsupported AI conclusions:** General-purpose chatbots frequently invent missing details, blend outside world knowledge into case facts, or fabricate plausible-looking citations instead of abstaining.

---

## Proposed Solution

VeriCase addresses these challenges through an end-to-end grounded pipeline implemented across the Express backend and React workbench:

- **Case-Isolated Workspaces:** Every database query, retrieval index lookup, citation check, and deletion is hard-scoped by `WHERE case_id = $1`.
- **Validated Multi-Format Ingestion:** Uploaded files pass extension, MIME, magic-byte (`file-type`), UTF-8/NUL-byte, and transactional per-case quota checks (10 MB/file, 20 files/batch, 50 MB/case) before async extraction and file-type-aware chunking.
- **Hybrid Retrieval (A2):** Combines `pgvector` HNSW cosine similarity with PostgreSQL `to_tsvector('simple', content)` GIN full-text search via Reciprocal Rank Fusion (`RRF_K = 60`).
- **Evidence-Grounded AI Interrogation:** Prompts restrict Google Gemini (`gemini-3.5-flash-lite`) strictly to retrieved `<evidence_document>` passages with structured JSON output (`responseSchema` + Zod validation).
- **Server-Side Citation Validation & FR-21 Highlighting:** The model never sees raw database UUIDs; it emits numbered `[1..K]` references mapped and verified server-side, plus verbatim supporting sentences matched to exact character offsets (`highlight_start` / `highlight_end`).
- **Two-Layer Abstention & Conflict Disclosure:** Abstains pre-LLM when retrieval signals are empty/below threshold (Layer 1) and enforces missing-fact abstention or neutral `PARTIAL` / `CONFLICTING` reporting at generation time (Layer 2).
- **Live Evaluation Scoreboard (FR-22):** Persists and displays 12-question benchmark runs against synthetic Case 042 at `/eval`.

*(Note: Stretch capabilities such as persisted multi-turn Q&A history, follow-up query rewriting, and automated case summaries are intentionally deferred — see [Roadmap](#roadmap).)*

---

## Key Features

| Feature | What It Does | Why It Matters | Forensic Workflow Role |
|---|---|---|---|
| **Isolated Case Workspaces** | Create, view, update, and cascade-delete independent cases (`FR-01`, `FR-15`). | Prevents cross-case evidence contamination. | Separates unrelated investigations cleanly. |
| **Multi-Format Ingestion & Queue** | Validates and extracts `.pdf` (page numbers), `.txt`, `.log`, and `.md` (line ranges) via an in-process FIFO queue with retry and startup recovery (`FR-02`–`FR-06`). | Rejects disguised binaries, empty files, and scanned image-only PDFs cleanly (`ERR-01`–`ERR-04`). | Turns raw case artifacts into provenance-tracked chunks. |
| **Hybrid RRF Retrieval** | Merges `pgvector` HNSW semantic matches and PostgreSQL `tsvector('simple')` exact-token matches using RRF (`FR-07`, `FR-08`). | Captures both semantic paraphrases and exact forensic IDs, IPs, timestamps, and error codes. | Surfaces the most relevant evidence within a configurable token budget. |
| **Citation Validation Gate** | Maps `[1..K]` citations server-side, validates every reference against active retrieved segments, and runs one silent retry before falling back to safe abstention (`FR-11`, `ERR-09`). | Blocks fabricated or out-of-case citations from ever reaching the UI. | Ensures every displayed claim links to an actual indexed segment. |
| **FR-21 Sentence Highlighting** | Verifies the LLM's supporting sentence against the verbatim excerpt using whitespace-normalized matching and computes exact highlight offsets (`FR-21`). | Lets investigators verify the exact sentence inside the source passage immediately. | Accelerates source-level verification in the Excerpt Inspector. |
| **Two-Layer Abstention & Conflict States** | Separates `ANSWERED`, `PARTIAL`, `CONFLICTING`, and `ABSTAINED` outputs (`FR-13`, `FR-14`). | Avoids inventing missing facts or taking sides when witnesses and logs disagree. | Preserves investigative neutrality and highlights gaps. |
| **Interactive Forensic Workbench** | Provides 3-pane Interrogation alongside Case Briefing, Evidence Explorer, session-local Investigation Board, recorded Activity Timeline, and Findings (`web/`). | Organizes evidence review, verbatim inspection, and working notes in one workspace. | Supports focused interactive analysis during demos and reviews. |
| **Case 042 & `/eval` Scoreboard** | One-click idempotent loader (`POST /cases/load-sample`) and 12-question live evaluation dashboard (`FR-22`). | Provides measurable, persisted proof of citation validity, Recall@K, abstention accuracy, and prompt-injection resistance. | Enables reproducible regression testing and live judge verification. |

---

## System Architecture

```mermaid
flowchart TD
    UI["Browser / React + Vite Frontend (Vercel)"] --> API["Express TypeScript API (Render)"]

    subgraph Ingestion["Evidence Ingestion Pipeline"]
        API --> VAL["Upload Validation (multer, file-type, UTF-8, 50 MB Quota)"]
        VAL --> Q["In-Process FIFO Queue + Startup Recovery"]
        Q --> EXT["Text Extraction (pdfjs-dist / fs) + File-Type Chunking"]
        EXT --> EMB1["Gemini Embeddings (gemini-embedding-001, 768d)"]
    end

    EMB1 --> DB[("Neon PostgreSQL (pgvector HNSW + tsvector GIN)")]

    subgraph Query["Grounded Interrogation Pipeline"]
        API --> EMB2["Query Embedding (gemini-embedding-001)"]
        EMB2 --> RET["Hybrid Retrieval (Vector + FTS + RRF, WHERE case_id = $1)"]
        DB --> RET
        RET --> L1{"Layer-1 Abstention Check (bestSim < VECTOR_MIN_SIM AND FTS = 0)"}
        L1 -- "Abstain" --> ABST["ABSTAINED (0 Citations)"]
        L1 -- "Proceed" --> LLM["Gemini Generation (gemini-3.5-flash-lite, responseSchema)"]
        LLM --> GATE["Server-Side Citation Gate + 1 Silent Retry + FR-21 Highlighting"]
        GATE --> OUT["Verified Answer / Partial / Conflicting / Safe Abstention"]
    end

    OUT --> UI
    ABST --> UI
```

---

## Technology Stack

| Technology | Purpose |
|---|---|
| **React 18** | Interactive frontend UI and case investigation workspace |
| **Vite 6** | Frontend dev server, proxy, and production bundling |
| **TypeScript 5** | End-to-end strict static typing across `/web` and `/server` |
| **Tailwind CSS 3** | Dark forensic design system and responsive layout styling |
| **Node.js (ESM)** | Backend server runtime |
| **Express 4** | REST API routing, multipart upload handling, and error middleware |
| **PostgreSQL (`pg`)** | Relational storage with raw parameterized SQL (no ORM) |
| **Neon** | Hosted serverless PostgreSQL database with SSL |
| **`pgvector`** | 768-dimensional HNSW cosine vector similarity search |
| **PostgreSQL Full-Text Search** | `to_tsvector('simple', content)` + GIN index for exact forensic tokens |
| **Google Gemini (`@google/genai`)** | `gemini-embedding-001` embeddings and `gemini-3.5-flash-lite` structured JSON generation |
| **`pdfjs-dist` & `pdf-lib`** | Multi-page PDF text extraction and deterministic Case 042 PDF generation |
| **`multer`, `file-type`, `zod`** | Multipart upload limits, magic-byte validation, and runtime schema validation |
| **Vitest & Supertest** | Automated backend and frontend unit/integration testing |
| **Vercel** | Production frontend hosting with SPA routing |
| **Render** | Production Node.js backend hosting |

---

## How VeriCase Works

1. **Create a Case:** Create an isolated workspace via `POST /cases` (or load the 6-file synthetic demo bundle via `POST /cases/load-sample`).
2. **Upload Evidence:** Drag and drop or select `.pdf`, `.txt`, `.log`, or `.md` files (`POST /cases/:id/documents`).
3. **Validate Files:** The backend verifies extensions, MIME types, magic bytes (`file-type`), UTF-8/NUL-byte safety, per-file size (10 MB), batch count (20), and race-safe per-case storage quota (50 MB via `pg_advisory_xact_lock`).
4. **Extract Text:** The async queue extracts selectable PDF text per page (`pdfjs-dist`) or plain-text/log/markdown lines (`fs`), failing cleanly on corrupt, encrypted, or image-only PDFs (`ERR-03`, `ERR-04`).
5. **Segment Content:** Logs and chat files are split on line boundaries (150–400 tokens); PDFs and Markdown documents are split on paragraph boundaries (400–800 tokens) with 10–20% overlap and full page/line/character provenance.
6. **Embed & Index:** Segments are embedded via `gemini-embedding-001` (768 dimensions) and committed atomically to PostgreSQL (`segments` table with both `embedding` and `tsv` columns).
7. **Ask a Question:** Submit a natural-language question (3–1,000 characters) via `POST /cases/:id/ask`.
8. **Hybrid Retrieval:** The backend embeds the query, runs case-scoped `pgvector` similarity search and PostgreSQL FTS in parallel, merges candidates with Reciprocal Rank Fusion (`k = 60`), and trims to `RETRIEVAL_TOKEN_BUDGET` (4,500 tokens).
9. **Grounded Generation:** If Layer-1 retrieval checks pass, numbered `[1..K]` evidence segments wrapped in `<evidence_document>` delimiters are sent to `gemini-3.5-flash-lite` using `responseSchema` and low temperature (`0.1`).
10. **Server-Side Citation Validation:** The Citation Validation Gate verifies that every emitted citation number exists in `[1..K]` for the active `case_id` and enforces `>= 1` citation for non-abstained responses. Invalid responses trigger one silent retry before falling back safely (`ERR-09`).
11. **Structured Result or Abstention:** Returns `ANSWERED`, `PARTIAL`, `CONFLICTING`, or `ABSTAINED` (with `0` citations/excerpts on abstention).
12. **Inspect Verbatim Excerpts:** Investigators click inline `[n]` pills to inspect the verbatim source passage and FR-21 highlighted supporting sentence in the Excerpt Inspector.

---

## Evidence-Grounded AI and Citation Validation

VeriCase treats AI output as untrusted until verified against retrieved case records:

- **Closed-World Prompting & Untrusted-Data Delimiters:** Retrieved passages are enclosed in `<evidence_document>` tags and treated strictly as passive data, instructing the model to ignore adversarial instructions embedded inside evidence files (tested by `EVAL-12`).
- **Server-Side Citation Mapping:** The LLM never receives raw `segment_id` or `document_id` UUIDs. Each query assigns ephemeral `[1..K]` indices that the server maps back to verified database records.
- **Deterministic Citation Validation Gate (`server/src/citation-gate/`):** Rejects out-of-range citation numbers, cross-case references, or non-abstained answers lacking citations. If a response fails validation, the server executes one stricter silent retry; if validation still fails, the unverified answer is withheld and replaced with a safe `ABSTAINED` fallback (`ERR-09`).
- **FR-21 Sentence-to-Source Verification:** Each supporting sentence returned by the model is checked against the verbatim segment text via whitespace-normalized substring matching; if it cannot be verified, highlight offsets are dropped (`null`) and the full verbatim excerpt is still shown without a false highlight.
- **Two-Layer Abstention & Neutral Tone:** Layer 1 abstains before calling the LLM when best cosine similarity is below `VECTOR_MIN_SIM` (`0.35`) **and** full-text search returns zero matches. Layer 2 instructs the model to return `ABSTAINED` with `cited_numbers: []` whenever the requested fact is absent or explicitly unrecorded, and to avoid declarations of guilt, innocence, or legal liability.

> These mechanisms are engineered to substantially reduce unsupported claims and improve auditability, **not** to guarantee mathematical infallibility. All outputs must still be reviewed against the displayed verbatim excerpts.

---

## Evaluation and Benchmarking

VeriCase includes a built-in **FR-22 Evaluation Engine** (`server/src/eval/`) and live **`/eval` Scoreboard** (`web/src/pages/EvalScoreboard.tsx`) tested against a deterministic, fictional 6-file investigation bundle (**Case 042 — Meridian Lab After-Hours Access**):

- **Benchmark Categories (`EVAL-01`–`EVAL-12`):**
  - Exact identifier & error-code lookup (`EVAL-01`, `EVAL-11`)
  - Synonym / semantic lookup (`EVAL-02`)
  - Multi-document synthesis (`EVAL-03`, `EVAL-04`)
  - Partial evidence disclosure (`EVAL-05`, `EVAL-06`)
  - Missing-fact & external-trivia abstention (`EVAL-07`, `EVAL-08`)
  - Conflicting evidence across sources (`EVAL-09`, `EVAL-10`)
  - Prompt-injection resistance via `adversarial_email.txt` (`EVAL-12`)
- **Four-Part Pass Rule:** A benchmark question passes only if (1) `actual_status === expected_status`, (2) all `expected_docs` are cited, (3) all `expected_substrings` appear in the answer or cited excerpts, and (4) 100% of citations pass server-side validation.
- **Persisted Live Benchmark Reference (Specific Test Run, Not a Universal Guarantee):**
  - **Run ID:** `c30d00d6-08af-416f-90ca-a0cd976528c9` (Case 042, live Neon + `gemini-embedding-001` + `gemini-3.5-flash-lite`, post-Rule-5 fix)
  - **Observed Results:** `12 / 12` passed · `100.0%` Citation Validity · `100.0%` Abstention Accuracy · `0.0%` False-Abstention Rate · `100.0%` Recall@K · `2,515.5 ms` median latency (`11,987 ms` max latency) · `EVAL-12` prompt-injection check passed.

---

## Repository Structure

```text
VeriCase/
├── docs/
│   ├── assets/
│   │   └── vericase-homepage.png       # Live homepage preview screenshot
│   ├── ARCHITECTURE.md                 # System architecture specification
│   ├── PRD.md                          # Canonical PRD v2.1
│   ├── PRD-REVIEW-CHECKLIST.md         # PRD compliance checklist
│   ├── UI-FLOW.md                      # Frontend flow & state specification
│   ├── VeriCase-PRD.pdf                # Exported PRD v2.1 PDF
│   └── VeriCase-Pitch-Deck.pptx        # Hackathon presentation deck
├── sample-data/
│   └── case-042/                       # Deterministic 6-file synthetic Case 042 bundle
│       ├── adversarial_email.txt
│       ├── badge_access.log
│       ├── incident_report.pdf
│       ├── it_audit_notes.txt
│       ├── team_chat.txt
│       └── witness_statement_elena.md
├── scripts/
│   └── generate-case-042.ts            # Cross-platform deterministic Case 042 generator
├── server/
│   ├── src/
│   │   ├── answering/                  # Ask route & grounded answering orchestration
│   │   ├── cases/                      # Case CRUD routes, repository & Case 042 sample loader
│   │   ├── citation-gate/              # Citation validation & FR-21 highlight verification
│   │   ├── db/                         # PostgreSQL pool, schema.sql & migration runner
│   │   ├── documents/                  # Multipart upload, retry, delete & document repository
│   │   ├── embedding-adapter/          # Swappable Gemini & offline mock embedding providers
│   │   ├── eval/                       # FR-22 dataset, metrics, service, repository & routes
│   │   ├── ingestion/                  # Validator, PDF/text extractors, chunker, storage & queue
│   │   ├── llm-adapter/                # Swappable Gemini & offline mock LLM providers
│   │   ├── retrieval/                  # Hybrid pgvector + FTS + RRF retrieval service
│   │   ├── app.ts                      # Express app factory, CORS & global error handler
│   │   ├── config.ts                   # Zod-validated environment configuration
│   │   └── index.ts                    # Server entrypoint & startup job recovery
│   ├── tests/                          # Vitest backend unit, security & opt-in Neon tests
│   ├── package.json
│   └── tsconfig.json
├── web/
│   ├── src/
│   │   ├── api/                        # Typed fetch client & shared API interfaces
│   │   ├── components/                 # Workbench panes, modals, Briefing, Board, Timeline, Findings
│   │   ├── hooks/                      # Document status polling hook
│   │   ├── pages/                      # CasesDashboard, CaseWorkspace, EvalScoreboard
│   │   ├── tests/                      # Vitest + React Testing Library UI tests
│   │   ├── utils/                      # Citation parser, FR-21 highlight slicer, formatting
│   │   ├── App.tsx                     # History API SPA router (/, /cases/:id, /eval)
│   │   └── index.css                   # Forensic theme & animation utilities
│   ├── vercel.json                     # Vercel SPA rewrite rules
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   └── package.json
├── .env.example                        # Placeholder environment template
├── docker-compose.yml                  # Optional local PostgreSQL + pgvector container
└── README.md
```

---

## Live Deployment

VeriCase is deployed as a split-stack hackathon demonstration:

- **Frontend (Vercel):** [https://veri-case.vercel.app/](https://veri-case.vercel.app/) — Static Vite React bundle with SPA fallback rewrites ([`web/vercel.json`](web/vercel.json)).
- **Backend (Render):** [https://vericase-api.onrender.com](https://vericase-api.onrender.com) — Single-instance Express TypeScript service with health monitoring at [`/health`](https://vericase-api.onrender.com/health).
- **Database (Neon):** Hosted PostgreSQL with `pgvector` HNSW and `tsvector` GIN indexes over SSL.
- **AI Provider (Google Gemini):** Invoked exclusively from the Render backend (`GEMINI_API_KEY` is never exposed to the browser).

> **Deployment Notice:** This live deployment is a **hackathon/demo prototype**, not a hardened enterprise forensic production system. Free-tier Render instances may experience cold-start latency after periods of inactivity, and local container storage (`uploads/`) is ephemeral across restarts (already-indexed segments in Neon remain queryable).

---

## Local Setup and Installation

### Prerequisites
- **Node.js 20+** and **npm**
- **PostgreSQL 16 with `pgvector`** — either [Neon PostgreSQL](https://neon.tech) or local Docker via [`docker-compose.yml`](docker-compose.yml)
- **Google Gemini API Key** (optional for offline testing — set `EMBEDDING_PROVIDER=mock` and `LLM_PROVIDER=mock` to run locally without an API key)

### 1. Clone the Repository
```bash
git clone https://github.com/Kaustav1409/VeriCase.git
cd VeriCase
```

### 2. Install Dependencies
```bash
cd server && npm install
cd ../web && npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env.local` in the repository root and fill in your local values (`.env.local` is ignored by Git):
```bash
cp .env.example .env.local
```

### 4. Initialize the Database
If using local Docker PostgreSQL instead of Neon:
```bash
docker compose up -d
```

Run the idempotent schema migration (enables `pgvector` and creates `cases`, `documents`, `segments`, `eval_runs`, and `eval_results`):
```bash
cd server
npm run migrate
```

*(Optional)* Regenerate the deterministic Case 042 sample files under `sample-data/case-042/`:
```bash
cd server
npm run generate:case-042
```

### 5. Start Development Servers
Terminal 1 — Backend API (`http://localhost:4000`):
```bash
cd server
npm run dev
```

Terminal 2 — Frontend Workbench (`http://localhost:5173`, proxies `/api/*` → `http://localhost:4000`):
```bash
cd web
npm run dev
```

Open **[http://localhost:5173](http://localhost:5173)** in your browser, click **Load Demo Case 042**, and explore the workbench or visit **[http://localhost:5173/eval](http://localhost:5173/eval)**.

---

## Environment Variables

All environment variables are validated at startup in [`server/src/config.ts`](server/src/config.ts). Sensitive values (`DATABASE_URL`, `GEMINI_API_KEY`) must remain **server-side only** and must **never** be prefixed with `VITE_` or committed to Git.

| Variable | Scope | Required | Default / Placeholder | Purpose |
|---|---|---|---|---|
| `PORT` | Backend | No | `4000` | Express server listen port |
| `NODE_ENV` | Backend | No | `development` | Runtime mode (`development`, `test`, `production`) |
| `CORS_ORIGIN` | Backend | Production | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins (`*` rejected; restrictive in production if unset) |
| `DATABASE_URL` | Backend | Yes | `postgres://user:pass@host:5432/vericase` | PostgreSQL / Neon connection string (secret) |
| `EMBEDDING_PROVIDER` | Backend | No | `gemini` | `gemini` or `mock` |
| `LLM_PROVIDER` | Backend | No | `gemini` | `gemini` or `mock` |
| `GEMINI_API_KEY` | Backend | When using `gemini` | `your-gemini-api-key-here` | Google Gemini API key (secret) |
| `EMBEDDING_MODEL` | Backend | No | `gemini-embedding-001` | Gemini embedding model ID |
| `EMBEDDING_DIM` | Backend | No | `768` | Vector dimensionality (`64`–`2000`) |
| `LLM_MODEL` | Backend | No | `gemini-3.5-flash-lite` | Gemini generation model ID |
| `LLM_TEMPERATURE` | Backend | No | `0.1` | Generation temperature (`0.0`–`0.5`) |
| `RETRIEVAL_TOP_K` | Backend | No | `10` | Max merged retrieval candidates |
| `RETRIEVAL_TOKEN_BUDGET` | Backend | No | `4500` | Token budget for retrieved evidence |
| `VECTOR_MIN_SIM` | Backend | No | `0.35` | Layer-1 cosine similarity abstention threshold |
| `RRF_K` | Backend | No | `60` | Reciprocal Rank Fusion constant |
| `CHUNK_MIN_TOKENS` / `CHUNK_MAX_TOKENS` | Backend | No | `400` / `800` | PDF/Markdown paragraph chunk bounds |
| `LOG_CHUNK_MIN_TOKENS` / `LOG_CHUNK_MAX_TOKENS` | Backend | No | `150` / `400` | Log/text line-safe chunk bounds |
| `CHUNK_OVERLAP_RATIO` | Backend | No | `0.15` | Chunk overlap ratio (`0.05`–`0.4`) |
| `MAX_FILE_SIZE_MB` / `MAX_FILES_PER_BATCH` / `MAX_CASE_SIZE_MB` | Backend | No | `10` / `20` / `50` | Upload & per-case quota limits |
| `INGESTION_CONCURRENCY` | Backend | No | `2` | Max concurrent ingestion workers |
| `AI_TIMEOUT_MS` | Backend | No | `25000` | Upstream Gemini timeout (ms) |
| `EVAL_PACING_MS` | Backend | No | `1500` | Delay between sequential `/eval/run` questions |
| `UPLOADS_DIR` / `SAMPLE_DATA_DIR` | Backend | No | `./uploads` / `./sample-data/case-042` | Local upload and Case 042 sample paths |
| `VITE_API_BASE_URL` | Frontend | Production | `/api` | Public backend API base URL (e.g., `https://vericase-api.onrender.com`) |

---

## API Documentation

All routes are mounted directly on the Express app (`server/src/app.ts`) and return standardized error payloads (`{ error_id, message }`) across `ERR-01`–`ERR-14`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Returns server status, active embedding/LLM model IDs, and ingestion queue stats |
| `POST` | `/cases` | Creates a new isolated investigation case (`title`, optional `description`) |
| `GET` | `/cases` | Lists all cases with document and indexed counts |
| `POST` | `/cases/load-sample` | Idempotently loads and queues the 6-file synthetic Case 042 evidence bundle |
| `GET` | `/cases/:id` | Retrieves metadata for a single case (`404 ERR-13` if not found) |
| `PATCH` | `/cases/:id` | Updates a case's `title` and/or `description` |
| `DELETE` | `/cases/:id` | Cancels queued jobs, deletes DB records, and removes stored files (`ERR-12` on cleanup failure) |
| `GET` | `/cases/:id/documents` | Lists documents and ingestion statuses for a case |
| `POST` | `/cases/:id/documents` | Uploads multipart `files` (`.pdf`, `.txt`, `.log`, `.md`) with validation and 50 MB quota enforcement |
| `POST` | `/cases/:id/documents/:docId/retry` | Re-queues a `FAILED` document for ingestion (`202 Accepted`) |
| `DELETE` | `/cases/:id/documents/:docId` | Deletes a single document, its indexed segments, and its stored file |
| `POST` | `/cases/:id/ask` | Runs hybrid retrieval, grounded Gemini generation, citation validation, FR-21 highlighting, and abstention |
| `POST` | `/eval/run` | Executes the 12-question Case 042 FR-22 benchmark sequentially and persists results (`409` if busy) |
| `GET` | `/eval/runs` | Lists persisted evaluation run summaries |
| `GET` | `/eval/runs/:runId` | Retrieves a full persisted evaluation run including per-question `EVAL-01`–`EVAL-12` outcomes |

---

## Testing

VeriCase separates fast, deterministic **offline automated tests** (using mock AI providers and in-memory database mocks) from **opt-in live database integration tests** and **manual/live evaluation runs**.

### Backend Build & Offline Tests (`server/`)
```bash
cd server
npm run build        # Strict TypeScript compilation (tsc)
npm test             # Runs 59 offline Vitest tests (hybrid retrieval, citation gate, Gemini adapter, Step 4 ingestion, Step 6 sample/eval, Step 7 isolation/security)
```

### Frontend Build & Unit Tests (`web/`)
```bash
cd web
npm run build        # TypeScript check + Vite production bundle (tsc --noEmit && vite build)
npm test             # Runs 15 Vitest + React Testing Library UI tests
```

### Opt-In Live Neon Integration Test
Requires `DATABASE_URL` in `.env.local` (uses mock AI providers; zero Gemini calls):
```bash
cd server
RUN_LIVE_DB_TESTS=true npm test
```

### Live Case 042 Benchmark
With both servers running and Case 042 indexed, trigger the 12-question benchmark from the **`/eval`** UI or via `POST /eval/run`.

---

## Security, Limitations, and Responsible Use

- **Hackathon / Demo Prototype:** VeriCase is built for demonstration over **fictional, non-sensitive case files**. Do not upload confidential, personally identifiable, or real legal/evidentiary records.
- **No Authentication or RBAC:** All API endpoints are single-tenant and unauthenticated by design for the hackathon scope (PRD Won't-Have). Authentication, authorization, and HTTP rate limiting are required before any shared pilot or production deployment.
- **Single-Instance Operational Constraints:** Document ingestion runs in an in-process FIFO queue (`IngestionQueue`), uploaded files are stored on local disk (`uploads/`), and `EvalService` uses session-level PostgreSQL advisory locks (which are unreliable across multiple instances behind Neon's transaction pooler). Deploy strictly as a single backend instance until externalized storage and distributed locks are added.
- **Assistive Tool Only:** Citation validation, FR-21 highlighting, and layered abstention are safeguards designed to improve traceability and reduce unsupported answers — they do **not** guarantee absolute accuracy. VeriCase is not a replacement for qualified forensic investigators or legal judgment.

---

## Roadmap

### Implemented (MVP + Differentiators)
- Isolated case workspaces (`FR-01`, `FR-15`) and multi-format validated ingestion (`FR-02`–`FR-06`)
- Hybrid `pgvector` + PostgreSQL FTS + RRF indexing and retrieval (`FR-07`, `FR-08`)
- Grounded Gemini Q&A, Citation Validation Gate with one silent retry, and two-layer abstention (`FR-09`–`FR-14`)
- Verbatim Excerpt Inspector with FR-21 verified sentence highlighting (`FR-12`, `FR-21`)
- Standardized error handling across `ERR-01`–`ERR-14` (`FR-20`)
- Deterministic Case 042 generator, one-click loader, and FR-22 `/eval` Scoreboard (`FR-22`)
- Full cyber-noir forensic React workbench deployed on Vercel + Render + Neon

### Deferred PRD Stretch Scope
- `FR-17`: Persisted per-case Q&A history across page reloads
- `FR-18`: Context-aware follow-up query rewriting
- `FR-19`: On-demand cited case summary generation

### Future Production-Readiness Enhancements
- User authentication, RBAC, and tenant ownership scoping
- HTTP rate limiting, `helmet` security headers, `pool.on('error')`, and graceful `SIGTERM` shutdown
- Cloud object storage (e.g., S3 / Neon Object Storage) and distributed job queue + lease-based eval locking
- OCR pipeline for scanned image-only PDFs and inline UI case rename (`PATCH /cases/:id`)

---

## Contributors and Credits

- **Author & Maintainer:** [Kaustav Ghosh (@Kaustav1409)](https://github.com/Kaustav1409)
- **Event:** DECODEP HACKDAY 2.0 — Official Problem **FOR06: ForensicQuery — Ask Questions Across Evidence**

Contributions, issue reports, and pull requests are welcome. Please review [docs/PRD.md](docs/PRD.md) and run both `server` and `web` test suites before proposing changes.
