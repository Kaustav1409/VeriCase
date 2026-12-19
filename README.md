# VeriCase — AI-Powered Forensic Evidence Intelligence Platform

Built for **DECODEP HACKDAY 2.0** (Official Problem **FOR06: ForensicQuery — Ask Questions Across Evidence**).

> **Core Promise:** Every answer is traceable to evidence. When evidence is insufficient, VeriCase abstains instead of inventing facts.

## Documentation
- [Product Requirements Document (PRD v2.0 — Markdown)](docs/PRD.md)
- [Product Requirements Document (PRD v2.0 — PDF)](docs/VeriCase-PRD.pdf)
- [PRD Review Checklist](docs/PRD-REVIEW-CHECKLIST.md)
- [7-Slide Hackathon Pitch Deck](docs/VeriCase-Pitch-Deck.pptx)

## Planned Stack (PRD v2.0)
- **Frontend:** React + Vite + Tailwind CSS (TypeScript)
- **Backend:** Node.js + Express (TypeScript)
- **Database & Hybrid Search:** PostgreSQL + `pgvector` + `tsvector` (GIN) + Reciprocal Rank Fusion (RRF)
- **AI Providers:** Gemini Embeddings + Gemini Flash (via swappable adapters)
- **Testing:** Vitest + built-in Case 042 `/eval` Scoreboard
