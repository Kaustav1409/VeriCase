import { useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  CheckCircle2,
  Download,
  GitCompareArrows,
  NotebookPen,
  Plus,
  Trash2,
} from 'lucide-react';
import type { CaseRecord, SessionTurn } from '../api/types';
import { buildForensicBriefMarkdown, triggerMarkdownDownload } from '../utils/exportBrief';
import { AnswerStatusBadge } from './AnswerCard';

interface UserNote {
  id: string;
  text: string;
  createdAt: string;
}

interface FindingsPanelProps {
  caseId: string;
  caseInfo: CaseRecord | null;
  turns: SessionTurn[];
  onInspectTurn: (turnId: string, citationNumber?: number) => void;
}

function loadNotes(caseId: string): UserNote[] {
  try {
    const raw = window.sessionStorage.getItem(`vericase_notes_${caseId}`);
    return raw ? (JSON.parse(raw) as UserNote[]) : [];
  } catch {
    return [];
  }
}

export function FindingsPanel({ caseId, caseInfo, turns, onInspectTurn }: FindingsPanelProps) {
  const [notes, setNotes] = useState<UserNote[]>(() => loadNotes(caseId));
  const [draft, setDraft] = useState('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    setNotes(loadNotes(caseId));
    setDraft('');
    setExportNotice(null);
  }, [caseId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`vericase_notes_${caseId}`, JSON.stringify(notes));
    } catch {
      // ignore storage errors
    }
  }, [caseId, notes]);

  function handleAddNote(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    const now = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    setNotes((prev) => [
      { id: `note-${Date.now()}`, text: trimmed, createdAt: now },
      ...prev,
    ]);
    setDraft('');
  }

  function handleExportBrief() {
    const markdown = buildForensicBriefMarkdown({
      caseId,
      caseInfo,
      turns,
      notes,
    });
    const safePrefix = caseId.slice(0, 8).replace(/[^a-zA-Z0-9_-]/g, '') || 'case';
    triggerMarkdownDownload(`vericase-forensic-brief-${safePrefix}.md`, markdown);
    setExportNotice('Forensic brief exported as Markdown (.md).');
  }

  const verifiedTurns = turns.filter(
    (t) => t.response && (t.response.status === 'ANSWERED' || t.response.status === 'PARTIAL'),
  );
  const conflictingTurns = turns.filter((t) => t.response?.status === 'CONFLICTING');
  const abstainedTurns = turns.filter((t) => t.response?.status === 'ABSTAINED');

  return (
    <section
      aria-label="Investigation Findings"
      className="h-full overflow-y-auto forensic-backdrop px-4 py-6 sm:px-8"
    >
      <div className="mx-auto max-w-5xl space-y-6 animate-fade-up">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ash-700 pb-4">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-clue-400">
              Case Synthesis
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-ivory">
              Investigation Findings &amp; Investigator Notes
            </h2>
            <p className="mt-1 text-xs text-muted">
              Source-verified answers are strictly separated from conflicting leads, unresolved
              abstentions, and your own session-local notes.
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <button
              type="button"
              onClick={handleExportBrief}
              className="razor-btn cyber-cut-sm inline-flex items-center gap-2 border border-crimson-500/70 bg-crimson-600 px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.14em] text-ivory shadow-crimson-glow hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Forensic Brief
            </button>
            {exportNotice && (
              <span role="status" className="font-mono text-[11px] text-verified">
                {exportNotice}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Verified, Conflicting, Abstained */}
          <div className="space-y-5 lg:col-span-7">
            {/* Verified Evidence-Backed */}
            <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-5 shadow-dossier">
              <div className="flex items-center gap-2 border-b border-ash-700 pb-3">
                <CheckCircle2 className="h-4 w-4 text-verified" aria-hidden="true" />
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ivory">
                  Verified Evidence-Backed Answers ({verifiedTurns.length})
                </h3>
              </div>
              {verifiedTurns.length === 0 ? (
                <p className="mt-3 text-xs text-muted">
                  No verified answers in this session yet. Submit an inquiry in Interrogation.
                </p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {verifiedTurns.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-xl border border-ash-700/80 bg-obsidian-950 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-ivory">{t.question}</p>
                        {t.response && <AnswerStatusBadge status={t.response.status} />}
                      </div>
                      <p className="text-xs leading-relaxed text-ink/90">{t.response?.answer_text}</p>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            onInspectTurn(t.id, t.response?.excerpts[0]?.citation_number)
                          }
                          className="font-mono text-[11px] font-semibold text-clue-300 hover:text-ivory"
                        >
                          Inspect Cited Excerpts →
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Conflicting Findings */}
            <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-5 shadow-dossier">
              <div className="flex items-center gap-2 border-b border-ash-700 pb-3">
                <GitCompareArrows className="h-4 w-4 text-crimson-400" aria-hidden="true" />
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ivory">
                  Conflicting Evidence ({conflictingTurns.length})
                </h3>
              </div>
              {conflictingTurns.length === 0 ? (
                <p className="mt-3 text-xs text-muted">
                  No conflicting evidence turns recorded in this session.
                </p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {conflictingTurns.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-xl border border-crimson-600/40 bg-obsidian-950 p-3.5 space-y-2"
                    >
                      <p className="text-xs font-semibold text-ivory">{t.question}</p>
                      <p className="text-xs leading-relaxed text-ink/90">{t.response?.answer_text}</p>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            onInspectTurn(t.id, t.response?.excerpts[0]?.citation_number)
                          }
                          className="font-mono text-[11px] font-semibold text-crimson-400 hover:text-ivory"
                        >
                          Inspect Conflicting Sources →
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Abstained / Unresolved Gaps */}
            <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-5 shadow-dossier">
              <div className="flex items-center gap-2 border-b border-ash-700 pb-3">
                <Ban className="h-4 w-4 text-clue-400" aria-hidden="true" />
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ivory">
                  Unresolved / Abstained Questions ({abstainedTurns.length})
                </h3>
              </div>
              {abstainedTurns.length === 0 ? (
                <p className="mt-3 text-xs text-muted">
                  No abstained inquiries recorded in this session.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {abstainedTurns.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-xl border border-clue-400/35 bg-obsidian-950 p-3 space-y-1"
                    >
                      <p className="text-xs font-semibold text-ivory">{t.question}</p>
                      <p className="text-xs text-clue-300/90">{t.response?.answer_text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Right 5 cols: Investigator Session Notes */}
          <aside className="lg:col-span-5">
            <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-5 shadow-dossier">
              <div className="flex items-center justify-between gap-2 border-b border-ash-700 pb-3">
                <div className="flex items-center gap-2">
                  <NotebookPen className="h-4 w-4 text-clue-400" aria-hidden="true" />
                  <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ivory">
                    Investigator Notes
                  </h3>
                </div>
                <span className="rounded border border-ash-700 bg-obsidian-950 px-2 py-0.5 font-mono text-[10px] text-muted">
                  Session Local
                </span>
              </div>

              <p className="mt-2.5 text-[11px] text-muted">
                Record working hypotheses or follow-up questions. User notes are stored only in this
                browser session and are never treated as verified evidence.
              </p>

              <form onSubmit={handleAddNote} className="mt-3 space-y-2">
                <textarea
                  rows={3}
                  maxLength={500}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Add an investigator note or follow-up lead..."
                  aria-label="Add investigator note"
                  className="w-full resize-none rounded-lg border border-ash-500/80 bg-obsidian-850 p-2.5 text-xs text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40"
                />
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-crimson-600 px-3 py-2 text-xs font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500 disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Note
                </button>
              </form>

              <ul className="mt-4 space-y-2.5">
                {notes.map((n) => (
                  <li
                    key={n.id}
                    className="rounded-lg border border-ash-700/80 bg-obsidian-950 p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="whitespace-pre-wrap text-ink leading-relaxed">{n.text}</p>
                      <button
                        type="button"
                        onClick={() => setNotes((prev) => prev.filter((item) => item.id !== n.id))}
                        aria-label="Delete note"
                        className="shrink-0 text-muted hover:text-crimson-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1.5 font-mono text-[10px] text-muted">
                      User Note · {n.createdAt}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
