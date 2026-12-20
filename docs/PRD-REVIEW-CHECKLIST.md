# VeriCase — Documentation & PRD Review Checklist (v2.1)

| Field | Value |
| :--- | :--- |
| **Canonical PRD** | [PRD.md](file:///d:/PROJECTS/VeriCase/docs/PRD.md) (**v2.1**) |
| **Companion Specs** | [ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md) · [UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md) |
| **Product / Challenge** | VeriCase — DECODEP HACKDAY 2.0 (**FOR06: ForensicQuery**) |
| **Review Date** | 2026-12-20 |
| **Status** | Steps 1–7.4 Implemented (Offline Verified; Live Gemini Verification Pending Key) |

---

## 1. Official FOR06 Alignment
- [x] Exact official problem statement quoted verbatim (*"Manually searching many reports, messages and logs takes significant time."*).
- [x] Exact official suggested features quoted verbatim (retrieval-based AI over fictional case documents, citations, relevant excerpts, abstention when evidence is insufficient).
- [x] Fictional/non-sensitive data guardrail and non-authoritative assistive-AI disclosure explicitly documented.

## 2. Consolidation of Amendments (A1–A7)
- [x] **A1 (Layer-1 Abstention)**: Abstains pre-LLM only when `(best vector similarity < VECTOR_MIN_SIM) AND (FTS returned 0 matches)`; explicitly prohibits thresholding on RRF scores.
- [x] **A2 (Hybrid Retrieval)**: Documents `pgvector` cosine search + Postgres `tsvector('simple')` GIN + Reciprocal Rank Fusion + hard `WHERE case_id = $1` isolation + `.env` parameters.
- [x] **A3 (Gemini AI)**: Documents `gemini-embedding-001` (`EMBEDDING_DIM=768 <= 2000`), `gemini-2.5-flash`, env configurability, offline mock adapters, and mandatory separate live verification.
- [x] **A4 (File-Type Chunking)**: Logs/chats `150–400` tokens (line-safe), PDF/MD `400–800` tokens (paragraph-safe), provenance metadata, explicitly marked as tunable defaults.
- [x] **A5 (Evaluation Framework)**: Defines `eval_id`, `question`, `expected_status`, `expected_docs`, `expected_substrings`, strict 4-part pass rule, Recall@K, pacing, and Postgres persistence.
- [x] **A6 (Case 042)**: Documents purpose, 6 planned files, 12 benchmark categories, intentional conflicts, prompt-injection test, and deterministic generator script (without inventing actual content prematurely).
- [x] **A7 (Grounding & Citation Rules)**: Evidence-only generation, `[1..K]` server-side mapping (no DB UUIDs to LLM), Citation Validation Gate, 1 silent retry -> `ERR-09`, `FR-21` sentence substring check, no legal verdicts.

## 3. Requirement IDs, Acceptance Criteria & Consistency
- [x] Unique, consistent requirement IDs across all docs: `FR-01`–`FR-16`, `FR-20`, `FR-21`, `FR-22` (plus Stretch `FR-17`–`FR-19`), `ERR-01`–`ERR-14`, `EVAL-01`–`EVAL-12`, `TS-12`–`TS-13`, `A1`–`A7`.
- [x] Every `FR` has concrete, testable acceptance criteria.
- [x] Every module and API endpoint explicitly distinguishes **Implemented (Offline Verified)**, **Implemented (Unverified Live)**, **Partially Implemented**, and **Planned**.
- [x] Zero contradictions between `PRD.md`, `ARCHITECTURE.md`, and `UI-FLOW.md`.

## 4. Architecture, API & UI Completeness
- [x] [ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md) documents system architecture, stack, backend modules, planned frontend, DB ER diagram, pipelines, security/isolation, and full API contracts for `POST/GET/DELETE /cases`, `GET /cases/:id`, `POST/GET /cases/:id/documents`, `POST /cases/:id/ask`, and `POST /eval`.
- [x] [UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md) documents all 13 UI screens/elements, the desktop 3-pane workspace layout, responsive rules, error/empty/abstention states, accessibility, and Mermaid user-flow diagrams.
- [x] Security and privacy covered (server-side validation, `file-type` binary check, UUID storage, `.env` secrets, prompt-injection delimiters, escaped rendering, redacted logs, `case_id` SQL isolation).

## 5. Document Inventory (Cleaned Up)
| File | Status | Notes |
| :--- | :--- | :--- |
| [docs/PRD.md](file:///d:/PROJECTS/VeriCase/docs/PRD.md) | **Canonical (v2.1)** | Single source of truth. |
| [docs/VeriCase-PRD.pdf](file:///d:/PROJECTS/VeriCase/docs/VeriCase-PRD.pdf) | **Fresh v2.1 Export** | Generated from `PRD.md` v2.1; old duplicate PDFs removed. |
| [docs/ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md) | **Current (v2.1)** | System architecture + API specification. |
| [docs/UI-FLOW.md](file:///d:/PROJECTS/VeriCase/docs/UI-FLOW.md) | **Current (v2.1)** | 13 UI screens & 3-pane workbench flow. |
| [docs/VeriCase-Pitch-Deck.pptx](file:///d:/PROJECTS/VeriCase/docs/VeriCase-Pitch-Deck.pptx) | Current 7-slide deck | Refresh after MVP UI screenshots exist. |

---

## Sign-Off
| Role | Status | Pending Decisions |
| :--- | :--- | :--- |
| Project Owner | Pending Approval | Confirm `POST /eval` vs `POST /eval/run`, duplicate PDF archiving, and Windows Postgres choice (Neon/Supabase vs. Docker). |
