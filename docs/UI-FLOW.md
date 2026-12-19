# VeriCase — UI & User-Flow Specification

| Field | Value |
| :--- | :--- |
| **Product** | VeriCase (DECODEP HACKDAY 2.0 — FOR06) |
| **Status** | **Planned** (No frontend code written yet; `/web` starts at Step 5) |
| **Aligned With** | [PRD.md](file:///d:/PROJECTS/VeriCase/docs/PRD.md) (v2.1) · [ARCHITECTURE.md](file:///d:/PROJECTS/VeriCase/docs/ARCHITECTURE.md) |
| **Last Updated** | 2026-12-19 |

---

## 1. Design Philosophy & Visual Language
- **Verification-First**: Citations and verbatim excerpts are always visible alongside answers on desktop—never hidden in modals or collapsed menus.
- **Epistemic Honesty (Never Color Alone)**: Every status badge pairs an **icon + clear text label + semantic color**:
  - `Indexed` / `Evidence-Backed (ANSWERED)` → Green/Teal (`✓`)
  - `Partial Evidence` / `Conflicting Evidence` / `Insufficient Evidence (ABSTAINED)` → Amber/Slate (`!`, `⇄`, `⊘`)
  - `Failed` / System Error → Red (`✕`) with an explicit recovery action (`Retry` / `Remove`)
- **Persistent Guardrail**: Top navigation always shows: *"AI-assisted evidence lookup — verify claims via source excerpts."* Upload areas remind users to upload **fictional / non-sensitive documents only**.

---

## 2. Navigation & Screen Map

```mermaid
flowchart LR
    LAND["1. Landing Page\n(/)"] --> DASH["2. Case Dashboard\n(/cases)"]
    DASH --> MODAL["3. Create-Case Dialog"]
    MODAL --> WS["4. Case Workspace\n(/cases/:id — 3-Pane)"]
    DASH -- "Click Case" --> WS
    DASH -- "1-Click Demo" --> SAMPLE["Load Sample Case 042"] --> WS
    DASH --> EVAL["13. Eval Scoreboard\n(/eval)"]
    WS -- "Top Nav" --> DASH
    WS -- "Top Nav" --> EVAL
```

---

## 3. Detailed Screen & Component Specifications (All 13 Required Elements)

### 1. Landing Page (`/`)
- Explains VeriCase in 3 concise steps: **Create Case → Upload Fictional Evidence → Ask & Verify with Citations**.
- Primary CTA: **"Open Cases Dashboard"**; Secondary CTA: **"Load Sample Case 042"** (for judges).
- Clear fictional-data and assistive-AI notice.

### 2. Case Dashboard (`/cases`)
- Header with **"Create New Case"** button, **"Load Sample Case 042"** button, and link to **`/eval` Scoreboard**.
- Grid/list of Case Cards showing: case title, short description, `indexed_count / document_count` readiness pill, last updated timestamp, **Open** action, and **Delete** (with confirmation modal).
- **Empty state**: Friendly prompt guiding first-time users to create a case or load Case 042.

### 3. Create-Case Dialog
- Modal triggered from Dashboard (or Left Rail switcher).
- Inputs: **Case Title** (required, 3–120 chars with live character counter) and **Description** (optional, up to 500 chars).
- Inline validation on invalid title; submitting calls `POST /cases` and navigates directly to `/cases/:id`.

### 4. Case Workspace (`/cases/:id` — Three-Pane Layout)
On desktop (`>= 1280px`), the workspace uses a **synchronized 3-pane layout** filling the viewport height:

```text
+---------------------------------------------------------------------------------------------------+
| Top Bar: VeriCase | Dashboard / Case 042 | 6/6 Indexed | [/eval] | AI-assisted lookup — verify    |
+-------------------------+---------------------------------------------+---------------------------+
| LEFT PANE (~26%)        | CENTER PANE (~44%)                          | RIGHT PANE (~30%)         |
|                         |                                             |                           |
| Case Navigation         | Question-Answer Conversation Stream         | Source Excerpt Viewer     |
| - Back to Dashboard     | - User question bubble                      | - Active citation card    |
| - Active Case Title     | - Answer Card + Status Badge:               |   [2] badge_access.log    |
|                         |   [Evidence-Backed | Partial | Conflicting] |   Lines 114–118           |
| Document Upload Zone    | - Inline clickable citation pills [1] [2]   | - Verbatim text with      |
| - Drag & drop / picker  | - Uncertainty / conflict callout (if any)   |   VERIFIED highlighted    |
| - Fictional-data notice | - OR distinct Insufficient-Evidence card    |   supporting sentence     |
|                         |                                             | - Other cited excerpts    |
| Evidence Document List  | ------------------------------------------- |   for the selected turn   |
| - report.pdf  [Indexed] | Sticky Question Input Box (3–1,000 chars)   |                           |
| - badge.log   [Indexed] | [ Ask a question across case files... ][Ask]|                           |
| - scan.pdf    [Failed]  | (Disabled with helper if 0 indexed docs)    |                           |
+-------------------------+---------------------------------------------+---------------------------+
```

- **Tablet (`768px–1279px`)**: 2-column layout (collapsible Left Evidence drawer + Center/Right split).
- **Mobile (`< 768px`)**: Single-column tabbed view (`Documents` | `Ask & Verify`) with inline expandable excerpt cards under each answer.

### 5. Document Upload Interface (Left Pane)
- Drag-and-drop zone + file picker accepting `.pdf`, `.txt`, `.log`, `.md` (up to 10 MB/file, 20 files/batch, 50 MB/case).
- Client-side pre-validation mirrors server rules (`ERR-01`, `ERR-02`) and displays per-file rejection reasons while allowing valid files in the same batch to upload.

### 6. Document Processing Status (Left Pane)
- Polls `GET /cases/:id/documents` every **2 seconds** while any file is in `QUEUED`, `EXTRACTING`, or `INDEXING`.
- Live pill states: `Queued` (slate), `Extracting...` (spinner), `Indexing...` (spinner), `Indexed` (green `✓`), `Failed` (red `✕` + tooltip/subtext explaining why, e.g., *"Scanned image-only PDF unsupported"*).

### 7. Evidence Document List (Left Pane)
- Lists every uploaded file with filename (escaped text), size, segment count (once indexed), status pill, **Retry** button (on `FAILED`), and **Delete** button (with confirmation; immediately purges segments/vectors).

### 8. AI Question-Answer Interface (Center Pane)
- Chronological stream of Q&A turns for the active session.
- **Sticky Input Composer**: Textarea (3–1,000 chars) + **Ask** button.
  - Disabled when `indexed_count === 0` with helper text: *"Upload and index at least one document to start asking questions."*
  - Locked with loading stepper while a request is in flight: `1. Searching case evidence...` → `2. Evaluating sufficiency & verifying citations...`.

### 9. Citation Badges (Center Pane)
- Inline interactive pills (`[1]`, `[2]`) placed directly next to the claims they support.
- Clicking or pressing Enter on `[n]` selects that turn, scrolls the **Right Pane (Source Excerpt Viewer)** to Excerpt `[n]`, and visually highlights the card with an active border.

### 10. Source Excerpt Panel (Right Pane)
- Displays all verbatim cited excerpts for the currently focused answer turn.
- Each Excerpt Card shows: citation number (`[n]`), source filename, location metadata (`Page 2` or `Lines 114–118`), and the exact verbatim passage (monospace font for `.log` files).
- **Verified Sentence Highlight (`FR-21`)**: If the backend verified `supporting_sentence` as a real substring of `content`, those exact words are highlighted inside the verbatim text; otherwise, the full excerpt renders cleanly with no highlight.

### 11. Insufficient-Evidence State (Center & Right Panes)
- When `status === "ABSTAINED"`, renders a visually distinct amber/slate **Insufficient Evidence (Abstained)** card—never styled like a normal answer.
- Clearly explains what information is missing from the uploaded case files, shows zero verified citations, and sets the Right Pane to an explanatory state (*"No supporting evidence found for this question"*).
- For `PARTIAL` and `CONFLICTING` answers, renders a dedicated amber badge + `uncertainty_notes` callout separating supported facts from gaps or contradictions.

### 12. Error and Empty States
- **Empty Case**: Upload dropzone highlighted; query composer disabled with helper text.
- **Docs Ready (Empty Q&A)**: Shows *"N documents indexed and ready"* + 2–3 generic example prompts.
- **Recoverable Query Errors (`ERR-06`–`ERR-09`)**: Red inline error card preserving the user's question text with a one-click **Retry** button; never shows stack traces or raw API errors.
- **Case Not Found (`ERR-13`)**: Clean 404 screen with **"Return to Dashboard"** button.

### 13. Evaluation Scoreboard (`/eval`)
- Header with **"Run Evaluation (Case 042)"** button (`POST /eval`) and timestamp of the currently displayed run (loads latest saved run on page open so judges see instant results even before clicking Run).
- **Summary KPI Strip**: `Passed / 12`, `Citation Validity` (target `100%`), `Abstention Accuracy`, `False Abstention Rate`, `Recall@K`, and `Median Latency`.
- **Per-Question Results Table**: Columns for `Eval ID`, `Question`, `Expected Status`, `Actual Status`, `Cited Docs`, `Latency`, and `Pass/Fail` badge.

---

## 4. Core Verification & Abstention User Flow

```mermaid
flowchart TD
    A["User enters question in Center Pane"] --> B{"Indexed Docs >= 1?"}
    B -- "No" --> C["Input disabled + helper prompt to upload"]
    B -- "Yes" --> D["Submit -> Show Loading Stepper"]
    D --> E{"API Response"}
    E -- "Error (ERR-06..09)" --> F["Show Red Error Card + Keep Question + Retry"]
    E -- "ABSTAINED" --> G["Render Amber Insufficient-Evidence Card (0 Citations)"]
    E -- "ANSWERED / PARTIAL / CONFLICTING" --> H["Render Answer Card + Status Badge + [1][2] Pills"]
    H --> I["Auto-populate Right Pane with Verbatim Excerpts"]
    I --> J["User clicks [n] pill -> Scroll & highlight exact verified sentence"]
```

---

## 5. Accessibility Baseline
- Full keyboard navigation across Dashboard, Upload button, Question input, Citation pills (`Tab` + `Enter`), and Excerpt cards.
- WCAG 2.1 AA contrast ratios for dark/light surfaces and highlighted sentences.
- ARIA `live="polite"` announcements when documents finish indexing or when an AI response arrives.
