# VeriCase — Architecture & API Specification

| Field | Value |
| :--- | :--- |
| **Product** | VeriCase (DECODEP HACKDAY 2.0 — FOR06) |
| **Aligned With** | [PRD.md](file:///d:/PROJECTS/VeriCase/docs/PRD.md) (v2.1) · [UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md) |
| **Baseline** | Steps 1–7.4 Implemented (Offline Verified; Live Gemini Verification Pending) |
| **Last Updated** | 2026-12-20 |

> **How to read status labels in this document**:
> - **Implemented (Offline Verified)**: Code exists on disk and passes offline Vitest tests with mock AI + in-memory DB.
> - **Implemented (Unverified Live)**: Code exists and compiles, but has not yet been tested against a real PostgreSQL instance or live Gemini API key.
> - **Planned**: Designed and specified below, not yet written in code.

---

## 1. High-Level System Architecture

VeriCase is a **TypeScript monorepo** with a React web frontend (`/web`, planned), an Express REST backend (`/server`, partially implemented), and a single PostgreSQL database with `pgvector` and full-text search (`tsvector`).

```mermaid
flowchart TB
    subgraph Client ["Frontend (/web — PLANNED)"]
        DASH["Cases Dashboard"]
        WB["3-Pane Case Workspace\n(Docs | Q&A | Excerpts)"]
        EVALUI["/eval Scoreboard"]
    end

    subgraph Server ["Backend (/server — Express + TypeScript)"]
        APP["Express App (app.ts)\nCORS, JSON, Error Boundary"]
        M_CASE["cases/ (Implemented)"]
        M_DOC["documents/ (Partial)"]
        M_ING["ingestion/ (Partial)"]
        M_RET["retrieval/ (Vector Only;\nFTS+RRF Planned)"]
        M_ANS["answering/ (Partial)"]
        M_GATE["citation-gate/ (Planned)\n1-Retry + FR-21 Highlight"]
        M_EVAL["eval/ (Planned)\nCase 042 Runner"]
        A_EMB["embedding-adapter/\nGemini (Unverified) | Mock (Verified)"]
        A_LLM["llm-adapter/\nGemini (Unverified) | Mock (Verified)"]
    end

    subgraph Infra ["Storage & External APIs"]
        PG[("PostgreSQL + pgvector\n(Docker or Hosted — Unverified Live)")]
        DISK[("Local /uploads\nUUID-named files")]
        GEM["Google Gemini API\ngemini-embedding-001\ngemini-3.5-flash-lite"]
    end

    DASH & WB & EVALUI -. "REST JSON (Planned)" .-> APP
    APP --> M_CASE & M_DOC & M_ANS & M_EVAL
    M_DOC --> M_ING
    M_ING --> DISK & A_EMB & PG
    M_ANS --> M_RET & A_LLM & M_GATE
    M_EVAL -.-> M_ANS & PG
    M_RET --> PG
    A_EMB & A_LLM --> GEM
```

---

## 2. Locked Technology Stack

| Layer | Technology | Status | Why This Choice |
| :--- | :--- | :--- | :--- |
| **Frontend** | React + Vite + Tailwind CSS (TypeScript) | Planned | Fast 3-pane responsive workbench without heavy framework boilerplate. |
| **Backend** | Node.js + Express (TypeScript) | Implemented | Same language as frontend; explicit, readable HTTP handlers. |
| **Database** | PostgreSQL 16 + `pgvector` + `tsvector` (GIN) | Schema Ready (Unverified Live) | Keeps relational tables, vector embeddings, and exact keyword search in **one** database with strict `WHERE case_id` isolation. |
| **SQL Driver** | `pg` (raw parameterized SQL) | Implemented | Full control over `pgvector` operators (`<=>`) and `tsvector` without ORM friction. |
| **File Parsing** | `pdfjs-dist` (Planned) + Node `fs` (Implemented) | Partial | Page-by-page PDF text extraction and line-by-line log/text extraction for accurate citations. |
| **Upload & Schemas** | `multer` (Implemented) + `file-type` (Planned) + `zod` (Implemented) | Partial | Enforces file limits, catches disguised binary files, and validates API + LLM JSON payloads. |
| **AI Providers** | `@google/genai` (`gemini-embedding-001`, `gemini-3.5-flash-lite`) + Offline Mocks | Implemented (Live Adapters Verified) | Official SDK behind clean swappable adapters (`EmbeddingProvider`, `LlmProvider`). |
| **Background Jobs** | In-process queue + 2s frontend polling | Planned | Simple hackathon-grade async processing without Redis or WebSockets. |
| **Testing** | Vitest + Supertest | Implemented | Fast deterministic offline unit/API tests + future real-Postgres integration tests. |

*Explicitly excluded*: LangChain, LlamaIndex, Prisma, Redis, separate vector databases.

---

## 3. Backend Module Responsibilities

| Module (`server/src/*`) | Status | Responsibility |
| :--- | :--- | :--- |
| **`config.ts`** | Implemented (Offline Verified) | Loads `.env` and validates all settings (`EMBEDDING_DIM <= 2000`, `CORS_ORIGIN`, model names, chunk sizes, `VECTOR_MIN_SIM`, timeouts) via `zod`. |
| **`db/`** (`pool.ts`, `schema.sql`, `migrate.ts`) | Implemented (Neon Migrated) | Manages `pg.Pool`, transactions (`withTransaction`), vector string formatting (`toPgVector`), and SQL schema migration. |
| **`cases/`** (`routes.ts`, `repository.ts`, `sample-loader.ts`) | Implemented (Offline Verified) | CRUD (`POST/GET/PATCH/DELETE /cases`) with safe disk cleanup + queue cancel (`ERR-12`), plus idempotent `POST /cases/load-sample` with cross-instance advisory locks & SHA-256 verification. |
| **`documents/`** | Implemented (Offline Verified) | Multi-file upload (`multer`), `file-type` + UTF-8 validation, 50 MB/case transactional quota, UUID disk storage, status tracking, `POST /:docId/retry`, and safe delete (`ERR-12`). |
| **`ingestion/`** | Implemented (Offline Verified) | `pdfjs-dist` page extractor, log/text/md extractors, file-type chunking, atomic indexing, in-process FIFO queue with startup recovery, and traversal-safe disk cleanup (`storage.ts`). |
| **`retrieval/`** | Implemented (Offline + Neon Mock Verified) | Hybrid `pgvector` HNSW cosine + Postgres `tsvector('simple')` GIN + Reciprocal Rank Fusion (`k=60`) + token-budget trimming, hard-filtered by `WHERE s.case_id = $1`. |
| **`answering/`** | Implemented (Offline Verified) | Empty-case guard (`ERR-10`), Layer-1 abstention (`A1`), `[1..K]` mapping, `askWithDiagnostics` for `/eval` Recall@K, and Citation Gate integration. |
| **`citation-gate/`** | Implemented (Offline Verified) | Deterministic validator: verifies every `[n]` belongs to active retrieved map & `case_id`, enforces >= 1 citation on non-abstained replies, triggers 1 silent retry -> `ERR-09`, and verifies `FR-21` sentence highlights. |
| **`eval/`** | Implemented (Offline Verified; Live Neon/Gemini Pending) | Executes `EVAL-01`–`EVAL-12` sequentially (`POST /eval/run`) with cross-instance `pg_try_advisory_lock`, `EVAL_PACING_MS`, 4-part pass rule, Recall@K from retrieved candidates, and `GET /eval/runs` / `GET /eval/runs/:runId` persistence. |
| **`embedding-adapter/`** | Implemented (Live Gemini Pending) | `EmbeddingProvider` interface + `GeminiEmbeddingProvider` (`gemini-embedding-001`, 768d) + `MockEmbeddingProvider`. |
| **`llm-adapter/`** | Implemented (Live Adapter Verified) | `LlmProvider` interface + `GeminiLlmProvider` (`gemini-3.5-flash-lite`, `responseSchema: Schema`, `<evidence_document>` prompt) + `MockLlmProvider`. |

---

## 4. Planned Frontend Architecture (`/web` — Planned)

- **Structure**:
  - `web/src/api/`: Typed `fetch` client calling `/cases`, `/cases/:id/documents`, `/cases/:id/ask`, and `/eval`.
  - `web/src/pages/`: `LandingPage`, `DashboardPage`, `CaseWorkspacePage` (3-pane workbench), `EvalScoreboardPage` (`/eval`).
  - `web/src/components/`: `EvidenceSidebar`, `UploadDropzone`, `ChatStream`, `AnswerCard`, `CitationPill`, `ExcerptInspector` (with highlighted sentence), `GuardrailBanner`.
- **Live Status**: Polls `GET /cases/:id/documents` every **2 seconds** only while any document is in `QUEUED`, `EXTRACTING`, or `INDEXING` state; stops polling once all documents are `INDEXED` or `FAILED`.
- **Safe Rendering**: All filenames, excerpts, and AI answers render as escaped text / sanitized Markdown—never raw HTML.

---

## 5. Database Entities & Relationships

```mermaid
erDiagram
    CASES ||--o{ DOCUMENTS : "has (ON DELETE CASCADE)"
    DOCUMENTS ||--o{ SEGMENTS : "chunked_into (ON DELETE CASCADE)"
    EVAL_RUNS ||--o{ EVAL_RESULTS : "records (ON DELETE CASCADE)"

    CASES {
        uuid case_id PK
        varchar title
        text description
        timestamptz created_at
        timestamptz updated_at
    }
    DOCUMENTS {
        uuid document_id PK
        uuid case_id FK
        text filename
        text stored_name
        text mime_type
        int size_bytes
        varchar status
        text error_message
        int page_count
        int segment_count
        timestamptz uploaded_at
        timestamptz indexed_at
    }
    SEGMENTS {
        uuid segment_id PK
        uuid case_id FK
        uuid document_id FK
        int chunk_index
        text content
        int page_number
        int line_start
        int line_end
        int char_start
        int char_end
        vector embedding
        text embedding_model_id
        tsvector tsv
    }
    EVAL_RUNS {
        uuid run_id PK
        timestamptz created_at
        jsonb summary_json
    }
    EVAL_RESULTS {
        uuid run_id FK
        varchar eval_id PK
        varchar expected_status
        varchar actual_status
        boolean passed
        jsonb details_json
    }
```

- **Indexes** (defined in [schema.sql](file:///d:/PROJECTS/VeriCase/server/src/db/schema.sql)):
  - `idx_documents_case_id` on `documents(case_id)`
  - `idx_segments_case_id` on `segments(case_id)`
  - `idx_segments_document_id` on `segments(document_id)`
  - `idx_segments_tsv_gin` (`GIN`) on `segments(tsv)`
  - `idx_segments_embedding_hnsw` (`HNSW vector_cosine_ops`) on `segments(embedding)`

---

## 6. Core Pipelines (Ingestion, Hybrid Retrieval, Citation Gate & Abstention)

```mermaid
sequenceDiagram
    actor User
    participant API as Express Backend
    participant RET as Hybrid Retrieval (A2)
    participant GATE as Layer-1 & Citation Gate (A1, A7)
    participant LLM as LlmProvider (A3)

    User->>API: POST /cases/:id/ask { question }
    API->>RET: Vector Search (pgvector) + Full-Text Search (tsvector 'simple') WHERE case_id = $1
    RET-->>GATE: bestVectorSim, ftsMatchCount, RRF-merged Top-K segments

    alt bestVectorSim < VECTOR_MIN_SIM AND ftsMatchCount == 0 (Layer 1 — Planned)
        GATE-->>User: 200 OK { status: "ABSTAINED", citations: [], excerpts: [] }
    else Candidate evidence exists
        GATE->>GATE: Build server map [1..K] -> segment_id (hide DB UUIDs)
        GATE->>LLM: System Rules + <evidence_document id="1..K"> + question
        LLM-->>GATE: Structured JSON { status, answer_text, cited_numbers, supporting_sentences }
        GATE->>GATE: Validate all cited_numbers in map & case_id; verify sentence substrings (FR-21)
        alt Invalid citation (Planned 1-retry loop)
            GATE->>LLM: Strict retry prompt
            LLM-->>GATE: Second attempt -> if still invalid, return 422 ERR-09
        else Validated
            GATE-->>User: 200 OK { status, answer_text, citations[], excerpts[] }
        end
    end
```

- **Document Processing Pipeline**: Upload -> validate extension, magic bytes (`file-type`), size, empty check -> save UUID file -> `EXTRACTING` (`pdfjs-dist` for PDF pages / `fs` for text lines) -> file-type chunking (`150–400` tokens line-safe for logs/chats; `400–800` tokens paragraph-safe for PDF/MD) -> `INDEXING` (embed + `to_tsvector('simple', content)`) -> atomic `COMMIT` -> `INDEXED` (or rollback + `FAILED`).
- **Error Handling & Security**: Global Express error boundary never returns stack traces or raw provider errors. Logs record only IDs, counts, latencies, and error codes (`ERR-01`–`ERR-14`). Every repository method requires `caseId` as its first parameter and enforces `WHERE case_id = $1` in SQL.

---

## 7. API Specification

### Common Assumptions (All Endpoints)
- **Authentication**: Single-operator hackathon MVP — **no login/JWT required**; do not deploy publicly with real or sensitive data.
- **Case Isolation**: All case-scoped endpoints validate UUID format (`404 ERR-13` if case missing) and verify every child resource (`document_id`, `segment_id`) belongs to `:id` (`403`/`404 ERR-14`).
- **Standard Error Shape**: `{ "error_id": "ERR-XX", "message": "Human-readable safe guidance" }`.

---

### 7.1 `POST /cases` — **Implemented (Offline Verified)**
- **Purpose**: Create a new isolated case workspace (`FR-01`).
- **Request (`application/json`)**:
  ```json
  { "title": "Case 042 — Meridian Lab", "description": "Optional summary (0–500 chars)" }
  ```
- **Validation**: `title` required, trimmed, 3–120 chars; `description` optional, max 500 chars.
- **Response (`201 Created`)**:
  ```json
  {
    "case_id": "uuid",
    "title": "Case 042 — Meridian Lab",
    "description": "Optional summary",
    "created_at": "2026-12-19T14:00:00.000Z",
    "updated_at": "2026-12-19T14:00:00.000Z"
  }
  ```
- **Errors**: `400 ERR-VALIDATION` (invalid title/description).

### 7.2 `GET /cases` — **Implemented (Offline Verified)**
- **Purpose**: List all case workspaces with document readiness counts (`FR-01`).
- **Request**: No body.
- **Response (`200 OK`)**:
  ```json
  {
    "cases": [
      {
        "case_id": "uuid",
        "title": "Case 042 — Meridian Lab",
        "description": "",
        "document_count": 6,
        "indexed_count": 6,
        "created_at": "...",
        "updated_at": "..."
      }
    ]
  }
  ```

### 7.3 `GET /cases/:id` — **Implemented (Offline Verified)**
- **Purpose**: Fetch single case metadata and readiness counts.
- **Validation**: `:id` must be a valid UUID.
- **Response (`200 OK`)**: Single case object (same fields as `GET /cases` item).
- **Errors**: `404 ERR-13` (invalid UUID or case not found).

### 7.4 `DELETE /cases/:id` — **Implemented (Offline Verified)**
- **Purpose**: Delete a case and cascade-delete all documents, segments, and vectors (`FR-01`, `FR-15`).
- **Response (`200 OK`)**: `{ "deleted": true, "case_id": "uuid" }`
- **Errors**: `404 ERR-13` (case not found).

### 7.5 `POST /cases/:id/documents` — **Partially Implemented** *(Step 1 accepts `.txt` inline; `.pdf`/`.log`/`.md`, `file-type`, 50 MB case cap, and async queue Planned)*
- **Purpose**: Upload one or more fictional case files (`FR-02`, `FR-03`, `FR-04`).
- **Request (`multipart/form-data`)**: Field name `files` (up to `MAX_FILES_PER_BATCH`, default 20; max `10 MB`/file; max `50 MB`/case).
- **Validation**: Extension in `.pdf`, `.txt`, `.log`, `.md`; real content-type check via `file-type` (rejects disguised binaries); non-zero byte size; sanitized filename; UUID disk name.
- **Response (`201 Created`)**:
  ```json
  {
    "results": [
      { "document_id": "uuid", "filename": "badge_access.log", "status": "QUEUED" },
      { "filename": "bad.exe", "status": "REJECTED", "error_id": "ERR-01", "message": "Unsupported file type." }
    ]
  }
  ```
  *(Note: In Step 1 inline mode, `status` returns `INDEXED` or `FAILED` immediately; once the in-process queue is added in Step 4, it will return `QUEUED` and UI polls `GET /cases/:id/documents`.)*
- **Errors**: `404 ERR-13` (case missing), `400 ERR-01` (no files), per-file `ERR-01`/`ERR-02`/`ERR-05`.

### 7.6 `GET /cases/:id/documents` — **Implemented (Offline Verified)**
- **Purpose**: List all documents in a case with live processing statuses (polled every 2s by UI) (`FR-04`, `FR-16`).
- **Case Isolation**: Strict `WHERE case_id = $1`.
- **Response (`200 OK`)**:
  ```json
  {
    "documents": [
      {
        "document_id": "uuid",
        "case_id": "uuid",
        "filename": "badge_access.log",
        "mime_type": "text/plain",
        "size_bytes": 1420,
        "status": "INDEXED",
        "error_message": null,
        "page_count": null,
        "segment_count": 4,
        "uploaded_at": "...",
        "indexed_at": "..."
      }
    ]
  }
  ```
- **Errors**: `404 ERR-13`.

### 7.7 `POST /cases/:id/ask` — **Partially Implemented** *(Vector retrieval + `[1..K]` map + basic citation check implemented; Hybrid FTS+RRF, Layer-1 gate, 1-retry loop, and `FR-21` sentence verification Planned)*
- **Purpose**: Ask a natural-language question across all `INDEXED` documents in `:id` (`FR-08`–`FR-14`, `FR-21`).
- **Request (`application/json`)**:
  ```json
  { "question": "What time was Badge #4418 swiped at the East Lab entrance?" }
  ```
- **Validation**: `question` trimmed, 3–1,000 chars (`400 ERR-11`); active case must have >= 1 `INDEXED` document (`400 ERR-10`).
- **Case Isolation**: Vector + FTS queries filter strictly by `WHERE s.case_id = $1 AND d.status = 'INDEXED'`; Citation Gate verifies every resolved `segment.case_id === caseId`.
- **Response (`200 OK`)**:
  ```json
  {
    "turn_id": "uuid",
    "status": "ANSWERED",
    "answer_text": "According to badge_access.log [1], Badge #4418 was swiped at 21:12:04.",
    "uncertainty_notes": null,
    "citations": [
      {
        "citation_number": 1,
        "segment_id": "uuid",
        "document_id": "uuid",
        "filename": "badge_access.log",
        "page_number": null,
        "line_start": 1,
        "line_end": 12,
        "relevance_score": 0.89,
        "supporting_sentence": "2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door"
      }
    ],
    "excerpts": [
      {
        "citation_number": 1,
        "segment_id": "uuid",
        "document_id": "uuid",
        "filename": "badge_access.log",
        "location": "Lines 1-12",
        "content": "2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door\n...",
        "supporting_sentence": "2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door"
      }
    ]
  }
  ```
- **Errors**: `404 ERR-13`, `400 ERR-10` (0 indexed docs), `400 ERR-11` (invalid question), `422 ERR-09` (citation validation failed after retry), `502`/`503 ERR-06`/`ERR-07`/`ERR-08`.

### 7.8 `POST /eval` — **Planned** *(Also planned companion read endpoints: `GET /eval/runs` and `GET /eval/runs/:runId`)*
- **Purpose**: Execute the 12-question Case 042 benchmark (`EVAL-01`–`EVAL-12`) sequentially with `EVAL_PACING_MS` and persist results (`FR-22`, `A5`, `A6`).
- **Request (`application/json`, optional body)**:
  ```json
  { "case_id": "optional-uuid-defaults-to-case-042" }
  ```
- **Validation**: Target case must exist and have Case 042 documents `INDEXED` (or auto-load Case 042 if requested).
- **Case Isolation**: Runs exclusively against the designated synthetic Case 042 workspace.
- **Response (`200 OK`)**:
  ```json
  {
    "run_id": "uuid",
    "created_at": "2026-12-19T14:15:00.000Z",
    "summary": {
      "total": 12,
      "passed": 12,
      "abstention_accuracy": 1.0,
      "false_abstention_rate": 0.0,
      "citation_validity": 1.0,
      "recall_at_k": 0.95,
      "median_latency_ms": 2100
    },
    "results": [
      {
        "eval_id": "EVAL-01",
        "question": "...",
        "expected_status": "ANSWERED",
        "actual_status": "ANSWERED",
        "passed": true,
        "cited_docs": ["badge_access.log"],
        "latency_ms": 1850
      }
    ]
  }
  ```
- **Errors**: `400 ERR-10` (Case 042 not loaded/indexed), `503 ERR-07` (AI provider failure).

### 7.9 Additional Planned Endpoints (In PRD v2.1)
- `PATCH /cases/:id` (rename case) — **Planned**
- `POST /cases/load-sample` (one-click Case 042 loader) — **Planned**
- `POST /cases/:id/documents/:docId/retry` (retry failed document) — **Planned**
- `DELETE /cases/:id/documents/:docId` — **Implemented (Offline Verified)**
- `GET /cases/:id/segments/:segId` (inspect verbatim segment) — **Planned**
- `GET /health` (liveness + active model IDs) — **Implemented (Offline Verified)**
