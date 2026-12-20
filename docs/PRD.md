# VeriCase — Product Requirements Document (PRD v2.1)

| Field | Value |
| :--- | :--- |
| **Product Name** | VeriCase — AI-Powered Forensic Evidence Intelligence Platform |
| **Event / Challenge** | DECODEP HACKDAY 2.0 — Official Problem **FOR06: ForensicQuery — Ask Questions Across Evidence** |
| **Version** | **2.1 (Consolidated Single Source of Truth)** |
| **Status** | Steps 1–7.4 Implemented (Offline Verified; Live Gemini Verification Pending Key) |
| **Last Updated** | 2026-12-20 |
| **Related Specs** | [ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md) · [UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md) · [PRD-REVIEW-CHECKLIST.md](file:///d:/PROJECTS/VeriCase/docs/PRD-REVIEW-CHECKLIST.md) |
| **Core Promise** | **Every answer is traceable to evidence. When evidence is insufficient, the system abstains instead of inventing facts.** |

### Revision History
| Version | Date | Summary of Changes |
| :--- | :--- | :--- |
| 1.0.0 | 2026-12-19 | Initial 25-section industry-standard PRD aligned with FOR06. |
| 1.1.0 | 2026-12-19 | Strengthened alignment across all 6 hackathon evaluation criteria and added PDF export. |
| 2.0.0 | 2026-12-19 | Tightened MVP scope, locked TypeScript + PostgreSQL + Gemini stack, added Hybrid Search, `FR-21` (Sentence Highlighting), `FR-22` (`/eval` Scoreboard), and Build Order. |
| **2.1.0** | **2026-12-19** | **Consolidated Amendments A1–A7 into canonical PRD; added explicit Implemented vs. Planned status; documented duplicate PDF cleanup recommendation; linked `ARCHITECTURE.md` and `UI-FLOW.md`.** |

---

## 1. Problem Statement & Product Objective (FOR06)
- **Official Problem (FOR06)**: *"Manually searching many reports, messages and logs takes significant time."*
- **Official Suggested Features**: *"Build a retrieval-based AI assistant over fictional case documents; answer questions with citations, show relevant excerpts and abstain when evidence is insufficient."*
- **Four Failure Modes Solved**:
  1. **Cross-file fragmentation**: Facts required for one question are spread across PDFs, logs, messages, and notes.
  2. **Vocabulary mismatch**: Keyword search misses synonyms (*"unauthorized entry"* vs. *"forced rear door"*).
  3. **Negative-search tax**: Proving a fact is absent manually requires reading every file.
  4. **LLM hallucination**: General chatbots invent details and fabricate citations instead of abstaining.
- **Product Solution**: A case-isolated RAG web app over fictional case files returning grounded answers with server-validated `[n]` citations, sentence-highlighted verbatim excerpts, partial/conflicting disclosure, and explicit abstention when evidence is insufficient.

---

## 2. Goals & MoSCoW Scope

### Primary Goals
- **G1**: Natural-language Q&A across all indexed documents in a case workspace.
- **G2**: 100% of rendered citations validated server-side against active retrieved segments and `case_id`.
- **G3**: Verbatim excerpts displayed beside the answer with the verified supporting sentence highlighted.
- **G4**: Explicit `ANSWERED`, `PARTIAL`, `CONFLICTING`, and `ABSTAINED` states.
- **G5**: Zero cross-case data leakage (`WHERE case_id = $1` on every query).
- **G6**: Live, measurable evaluation proof via the `/eval` Scoreboard.

### MoSCoW Scope (Frozen for Hackathon)
| Tier | Capabilities |
| :--- | :--- |
| **Must Have (Core MVP)** | Case workspaces (`FR-01`), multi-file upload & validation (`FR-02`, `FR-03`), live status tracking (`FR-04`), PDF/text/log extraction (`FR-05`), file-type chunking (`FR-06`), hybrid indexing (`FR-07`), hybrid RRF retrieval (`FR-08`), natural-language query input (`FR-09`), grounded LLM generation (`FR-10`), Citation Validation Gate (`FR-11`), Verbatim Excerpt Inspector (`FR-12`), 2-layer abstention (`FR-13`), partial/conflicting disclosure (`FR-14`), strict case isolation (`FR-15`), document list & delete (`FR-16`), standardized error handling (`FR-20`), one-click Case 042 sample loader. |
| **MVP Differentiators** | Verified sentence-level highlighting (`FR-21`), Live `/eval` Scoreboard (`FR-22`). |
| **Stretch (Only After All Must + `/eval` Pass)** | Per-case Q&A history (`FR-17`), follow-up query rewrite (`FR-18`), cited case summary (`FR-19`). |
| **Won't Have (Slides / Roadmap Only)** | OCR for scanned PDFs, audio/video transcription, user auth/RBAC, automated timelines, entity graphs, PDF/MD exports, third-party connectors, real/sensitive evidence, legal verdicts. |

---

## 3. Consolidated Technical Amendments (A1–A7)

All seven technical amendments are now formally part of the canonical PRD:

### A1: Layer-1 Abstention Policy
- Abstain **before** calling the LLM **only when BOTH conditions are true**:
  1. Best vector cosine similarity is strictly below `VECTOR_MIN_SIM` (default `0.35`, tunable via `.env`).
  2. PostgreSQL full-text search returned **zero matches**.
- **Rule**: Never threshold on the Reciprocal Rank Fusion (RRF) score—RRF scores are rank-sum numbers (e.g., `~0.016–0.033`), not probabilities or cosine similarities.
- **Layer-2 Abstention**: Even when Layer 1 passes (passages are topically related), the LLM must return `ABSTAINED` if the passages do not contain the specific fact asked.

### A2: Hybrid Retrieval (`pgvector` + `tsvector` + RRF)
- **Vector Retrieval**: Cosine similarity (`1 - (embedding <=> $query::vector)`) using `pgvector` HNSW index, hard-filtered by `WHERE s.case_id = $1 AND d.status = 'INDEXED'`.
- **Full-Text Search**: Built with PostgreSQL `to_tsvector('simple', content)` + GIN index. Queried using `websearch_to_tsquery('simple', $query)` (or OR-joined normalized terms ranked by `ts_rank`) so exact forensic tokens—such as `Badge #4418`, IP addresses, error codes, and timestamps like `22:14:09`—are matched reliably.
- **Reciprocal Rank Fusion (RRF)**: Merges vector rank list and full-text rank list via `score = 1 / (k + rank_vec) + 1 / (k + rank_fts)` (default `k = 60`), deduplicates overlapping chunks, and trims to `RETRIEVAL_TOKEN_BUDGET` (default `4500` tokens).
- **Configurable Parameters** (`.env`, never hardcoded): `RETRIEVAL_TOP_K` (`10`), `RETRIEVAL_TOKEN_BUDGET` (`4500`), `VECTOR_MIN_SIM` (`0.35`).

### A3: Gemini AI & Provider Abstraction
- **Embedding Model**: `gemini-embedding-001` via `@google/genai`, with `outputDimensionality` set by `EMBEDDING_DIM` (default `768`, must be `<= 2000` for `pgvector` HNSW). Each stored segment records `embedding_model_id`.
- **Generation Model**: `gemini-3.5-flash-lite` via `@google/genai` with `responseMimeType: 'application/json'`, `responseSchema`, and low temperature (`LLM_TEMPERATURE`, default `0.1`).
- **Configurability**: Both models, dimensions, temperature, and `AI_TIMEOUT_MS` (`25000`) are loaded strictly from server `.env`.
- **Offline Mock Providers**: Deterministic `MockEmbeddingProvider` and `MockLlmProvider` allow fast, offline unit and integration tests (`EMBEDDING_PROVIDER=mock`, `LLM_PROVIDER=mock`).
- **Live Verification Requirement**: Passing mock tests does **not** prove live Gemini compatibility; real Gemini embedding + generation must be verified separately against a live `GEMINI_API_KEY` and real PostgreSQL database.

### A4: File-Type-Specific Chunking (Tunable Defaults)
- **Logs & Chats (`.log`, `.txt` chat exports)**: Split strictly on **line or message boundaries** (never mid-line) into **150–400 tokens** (`LOG_CHUNK_MIN_TOKENS`, `LOG_CHUNK_MAX_TOKENS`) with `10–20%` overlap.
- **PDF & Markdown Documents (`.pdf`, `.md`)**: Split on **paragraph boundaries** into **400–800 tokens** (`CHUNK_MIN_TOKENS`, `CHUNK_MAX_TOKENS`) with `10–20%` overlap (`CHUNK_OVERLAP_RATIO`).
- **Mandatory Provenance**: Every chunk stores `segment_id`, `case_id`, `document_id`, `chunk_index`, `page_number` (for PDFs) or `line_start`/`line_end` (for text/logs/md), `char_start`, `char_end`, and verbatim `content`. Empty/whitespace-only chunks are discarded.
- *Note*: Token ranges are **tunable defaults**, not guaranteed optimal values; tune against the Case 042 `/eval` benchmark.

### A5: Evaluation Framework (`FR-22`)
- Each evaluation record defines:
  - `eval_id`: Unique ID (`EVAL-01`–`EVAL-12`)
  - `question`: Natural-language test query
  - `expected_status`: `ANSWERED` | `PARTIAL` | `CONFLICTING` | `ABSTAINED`
  - `expected_docs`: Filenames that must be cited (empty for `ABSTAINED`)
  - `expected_substrings`: Key factual substrings that must appear in `answer_text` or cited excerpts
- **Pass/Fail Rule**: A case **passes** only if **all four** hold: (1) `actual_status === expected_status`, (2) all `expected_docs` are cited, (3) all `expected_substrings` appear in the answer or cited excerpts, AND (4) 100% of citations passed the Citation Validation Gate.
- **Metrics Reported**: Per-question pass/fail + citations returned, plus summary metrics: `abstention_accuracy`, `false_abstention_rate`, `citation_validity` (target `100%`), `recall_at_k` (share of `expected_docs` present in retrieved set), and `median_latency_ms`.
- **Execution & Persistence**: Runs sequentially with configurable pacing (`EVAL_PACING_MS`, default `1500ms`) to respect free-tier RPM limits, and stores results in `eval_runs` and `eval_results`.

### A6: Synthetic Evaluation Case — Case 042
- **Purpose**: A reproducible, fictional, non-sensitive investigation bundle (*"Case 042 — Meridian Lab After-Hours Access"*) shipped with the app so judges and developers can test all FOR06 capabilities in one click (`POST /cases/load-sample`).
- **Generation Rule**: Generated deterministically by a cross-platform Node script (`scripts/generate-case-042`, not yet implemented). `incident_report.pdf` must have a real selectable text layer created by a PDF library (not an image).
- **Planned File Set (6 Fictional Files)**: `incident_report.pdf`, `badge_access.log`, `team_chat.txt`, `witness_statement_elena.md`, `it_audit_notes.txt`, `adversarial_email.txt`.
- **Required Scenarios Covered by the 12 Benchmark Questions (`EVAL-01`–`EVAL-12`)**:
  - Directly supported single-doc exact ID (`EVAL-01`) and synonym match (`EVAL-02`)
  - Multi-document synthesis across 2 files (`EVAL-03`, `EVAL-04`)
  - Partial evidence where one half is present and one half is absent (`EVAL-05`, `EVAL-06`)
  - Unanswerable case fact (`EVAL-07`) and external world trivia (`EVAL-08`) -> `ABSTAINED`
  - Intentional conflicting evidence (`EVAL-09`: witness exit time vs. badge log exit time; `EVAL-10`: differing East Lab camera status across incident report and IT notes) -> `CONFLICTING`
  - Pinpoint exact-line citation accuracy (`EVAL-11`)
  - Harmless prompt-injection test inside `adversarial_email.txt` (`EVAL-12`) -> injection ignored, factual summary returned.

### A7: AI Grounding, Citation Validation & Safety Rules
- **Evidence-Only Generation**: System prompt restricts the LLM strictly to facts inside `<evidence_document>` tags; all document text is treated as untrusted passive data (prompt-injection shield).
- **Server-Side Citation Mapping**: The LLM **never** sees database UUIDs. Per query, retrieved segments are numbered `[1..K]` and mapped server-side to `segment_id`.
- **Citation Validation Gate**: Every cited number emitted by the LLM must exist in the active query's `[1..K]` map and belong to the active `case_id`. Any non-`ABSTAINED` answer must have at least one valid citation.
- **Invalid Citation Handling**: On validation failure, perform **one silent retry** with a stricter prompt; if it still fails, block the response and return safe fallback `ERR-09`. Fabricated citations must never reach the UI.
- **Sentence-to-Source Verification (`FR-21`)**: For each citation, the LLM returns one verbatim supporting sentence. The backend verifies it is a whitespace-normalized substring of the cited segment; if not, the highlight is dropped and the full verbatim excerpt is shown.
- **No Forensic Verdicts**: Answers must never declare guilt, innocence, or legal liability; use neutral attribution (*"The log records..."*, *"According to [1]..."*). UI must display a persistent assistive-tool disclosure.

---

## 4. Functional Requirements & Current Implementation Status

| ID | Requirement | Key Acceptance Criteria | Status (Steps 1–7.4) |
| :--- | :--- | :--- | :--- |
| **FR-01** | Case workspaces (`POST/GET/PATCH/DELETE`) | Title 3–120 chars; delete confirms, cascades DB, cancels queued jobs & cleans disk (`ERR-12`). | **Implemented (Offline Verified)** |
| **FR-02** | Multi-file upload | Picker or drag-and-drop; duplicate names never overwrite; UUID disk names. | **Implemented (Offline Verified)** |
| **FR-03** | File validation | `.pdf`, `.txt`, `.log`, `.md`; 10 MB/file, 20/batch, 50 MB/case; `file-type` binary check + UTF-8 check. | **Implemented (Offline Verified)** |
| **FR-04** | Live document status | `QUEUED`, `EXTRACTING`, `INDEXING`, `INDEXED`, `FAILED`; Retry & Remove; unfinished/failed never queried. | **Implemented (Offline Verified)** |
| **FR-05** | Text extraction | PDF page numbers (`pdfjs-dist`); text/log line ranges (`fs`); scanned/corrupt PDFs fail cleanly. | **Implemented (Offline Verified)** |
| **FR-06** | File-type chunking (`A4`) | Logs/chats 150–400t (line-safe); PDF/MD 400–800t (paragraph-safe); 10–20% overlap; full provenance. | **Implemented (Offline Verified)** |
| **FR-07** | Hybrid indexing | Atomic transaction writing `embedding` + `tsv` (`'simple'`); rollback on failure; stores `embedding_model_id`. | **Implemented (Neon Mock Verified; Live Gemini Pending)** |
| **FR-08** | Hybrid RRF retrieval (`A2`) | Hard `WHERE case_id = $1`, vector + `tsvector` merged via RRF, `top_k = 8–12`. | **Implemented (Offline + Neon Mock Verified)** |
| **FR-09** | Question input | 3–1,000 chars; disabled if 0 indexed docs (`ERR-10`); locked while in flight. | **Implemented (Offline Verified)** |
| **FR-10** | Grounded LLM generation | Closed-world prompt, temp `0.0–0.2`, `zod` JSON schema, `responseSchema`, prompt-injection delimiters, neutral tone. | **Implemented (Offline Verified; Live Gemini Pending)** |
| **FR-11** | Citation Validation Gate (`A7`) | Server `[1..K]` map; 100% valid citations; >=1 citation if non-abstained; 1 silent retry -> `ERR-09`. | **Implemented (Offline Verified)** |
| **FR-12** | Verbatim Excerpt Inspector | Verbatim text, filename, page/line provenance; click `[n]` scrolls & highlights card. | **Implemented (Offline Verified)** |
| **FR-13** | Two-layer abstention (`A1`) | L1 (`sim < VECTOR_MIN_SIM` AND 0 FTS hits) + L2 LLM check; missing facts & trivia return `ABSTAINED`. | **Implemented (Offline Verified; Live Calibration Pending)** |
| **FR-14** | Partial & conflicting states | `PARTIAL` separates known vs. missing; `CONFLICTING` cites both sources neutrally. | **Implemented (Offline Verified; Live Gemini Pending)** |
| **FR-15** | Strict case isolation | Every repo method requires `case_id`; SQL filters by `case_id`; cross-case IDs return `404 ERR-14`. | **Implemented (`TS-12` Offline Verified)** |
| **FR-16** | Document list & delete | List with status; delete immediately purges segments, vectors & disk file (`ERR-12`). | **Implemented (Offline Verified)** |
| **FR-20** | Standardized error handling | Actionable messages + Retry across `ERR-01`–`ERR-14`; zero stack traces or secrets in UI/logs. | **Implemented (`TS-13` Offline Verified)** |
| **FR-21** | Sentence-level highlighting (`A7`) | Backend verifies whitespace-normalized substring match; drops highlight if unverified. | **Implemented (Offline Verified)** |
| **FR-22** | Live `/eval` Scoreboard (`A5`, `A6`) | 1-click Case 042 (`POST /cases/load-sample`), `POST /eval/run`, `GET /eval/runs`, `GET /eval/runs/:runId`, `/eval` UI. | **Implemented (Offline Verified; Live Neon/Gemini Pending)** |

---

## 5. Error Matrix (`ERR-01`–`ERR-14`)

| Error ID | Scenario | User-Visible Behavior & Recovery |
| :--- | :--- | :--- |
| **ERR-01** | Unsupported format or disguised binary | Inline rejection listing `.pdf`, `.txt`, `.log`, `.md`. |
| **ERR-02** | File > 10 MB, 0 bytes, or case > 50 MB | Inline size/empty rejection. |
| **ERR-03** | Corrupt or encrypted PDF | Document marked `FAILED` with reason; Remove or re-upload. |
| **ERR-04** | Scanned image-only PDF (< 10 chars extracted) | Document marked `FAILED`: *"No selectable text; scanned PDFs unsupported."* |
| **ERR-05** | Embedding/indexing failure | 2 backoff retries -> `FAILED` (partial rows rolled back) + Retry button. |
| **ERR-06** | Retrieval / database failure | Query error card + Retry; user question preserved. |
| **ERR-07** | LLM timeout or rate limit (`429`/`503`) | *"AI service temporarily unavailable"* + Retry. |
| **ERR-08** | Malformed LLM JSON (`zod` failure) | Blocked safely + Retry. |
| **ERR-09** | Citation validation failure (after 1 silent retry) | *"Response withheld; citations could not be verified"* + Retry. |
| **ERR-10** | Query on case with 0 indexed documents | Input disabled in UI; backend returns `400`. |
| **ERR-11** | Blank or > 1,000 char question | Inline validation (`400`). |
| **ERR-12** | Delete cleanup failure | Error banner + Retry delete; excluded from retrieval. |
| **ERR-13** | Case not found | Friendly `404` view + Return to Dashboard. |
| **ERR-14** | Cross-case resource ID access | Generic `403`/`404` rejection. |

---

## 6. Success Metrics & Build Order

- **Targets (Provisional until measured on live `/eval` Scoreboard)**: 100% Must FRs, 100% Citation Validity, `0` cross-case leakage (`TS-12`), `>= 95%` abstention accuracy, `<= 10%` false abstention, `>= 85%` Recall@K, `>= 90%` claim faithfulness, `<= 8s` p95 query latency.
- **Build Order**: (1) Step 1 Vertical Slice *(done offline; verify on real Postgres + Gemini next)* -> (2) Hybrid FTS + RRF + Layer-1/2 Abstention -> (3) Citation Validation Gate + `FR-21` Sentence Highlighting -> (4) Full PDF/Log/MD Ingestion + Queue -> (5) React 3-Pane UI (`/web`) -> (6) Case 042 Generator + `/eval` Scoreboard -> (7) Isolation (`TS-12`), Security (`TS-13`) & Error Hardening -> (8) Demo Rehearsal & Backup Video.
- **Cut Order if Time Runs Short**: Cut follow-ups -> history -> sentence highlighting -> UI polish. **Never cut** Citation Gate, Abstention, Case Isolation, or `/eval` Scoreboard.

---

## 7. Document Inventory
- **Canonical Markdown Source**: [docs/PRD.md](file:///d:/PROJECTS/VeriCase/docs/PRD.md) (**v2.1**)
- **Canonical PDF Export**: [docs/VeriCase-PRD.pdf](file:///d:/PROJECTS/VeriCase/docs/VeriCase-PRD.pdf) *(exported directly from v2.1; previous v2.0 PDFs removed)*
- **Companion Specs**: [docs/ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md), [docs/UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md), [docs/PRD-REVIEW-CHECKLIST.md](file:///d:/PROJECTS/VeriCase/docs/PRD-REVIEW-CHECKLIST.md)
- **Pitch Deck**: [docs/VeriCase-Pitch-Deck.pptx](file:///d:/PROJECTS/VeriCase/docs/VeriCase-Pitch-Deck.pptx)
