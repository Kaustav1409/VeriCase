import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  FileStack,
  FolderOpen,
  Layers,
  Loader2,
  MessageSquare,
  Network,
  Pencil,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { CaseRecord, DocumentRecord, SessionTurn } from '../api/types';
import { classifyDocument } from '../utils/evidenceMeta';
import { formatBytes, formatTimestamp, MAX_CASE_SIZE_BYTES } from '../utils/format';
import { EvidenceTypeIcon } from './DocumentRow';

export type WorkspaceView =
  | 'interrogation'
  | 'briefing'
  | 'evidence'
  | 'board'
  | 'timeline'
  | 'findings';

interface CaseBriefingProps {
  caseInfo: CaseRecord | null;
  documents: DocumentRecord[];
  turns: SessionTurn[];
  totalBytes: number;
  onSwitchView: (view: WorkspaceView) => void;
  onCaseUpdated?: (updated: CaseRecord) => void;
}

export function CaseBriefing({
  caseInfo,
  documents,
  turns,
  totalBytes,
  onSwitchView,
  onCaseUpdated,
}: CaseBriefingProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState(caseInfo?.title ?? '');
  const [savingRename, setSavingRename] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameSuccess, setRenameSuccess] = useState<string | null>(null);

  useEffect(() => {
    setRenaming(false);
    setRenameTitle(caseInfo?.title ?? '');
    setRenameError(null);
    setRenameSuccess(null);
  }, [caseInfo?.case_id]);

  async function handleSaveRename(e: FormEvent) {
    e.preventDefault();
    if (!caseInfo || savingRename) return;
    const trimmed = renameTitle.trim();
    if (trimmed.length < 3 || trimmed.length > 120) {
      setRenameError('Case title must be between 3 and 120 characters.');
      return;
    }
    if (trimmed === caseInfo.title) {
      setRenaming(false);
      setRenameError(null);
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    setRenameSuccess(null);
    try {
      const updated = await api.updateCase(caseInfo.case_id, { title: trimmed });
      onCaseUpdated?.(updated);
      setRenaming(false);
      setRenameSuccess('Case name updated.');
    } catch (err) {
      setRenameError(
        err instanceof ApiClientError ? err.message : 'Unable to rename case. Please try again.',
      );
    } finally {
      setSavingRename(false);
    }
  }
  const indexedCount = documents.filter((d) => d.status === 'INDEXED').length;
  const failedCount = documents.filter((d) => d.status === 'FAILED').length;
  const inFlightCount = documents.filter(
    (d) => d.status === 'QUEUED' || d.status === 'EXTRACTING' || d.status === 'INDEXING',
  ).length;
  const totalSegments = documents.reduce((acc, d) => acc + d.segment_count, 0);
  const pctUsed = Math.min(100, Math.round((totalBytes / MAX_CASE_SIZE_BYTES) * 100));

  const answeredCount = turns.filter(
    (t) => t.response && (t.response.status === 'ANSWERED' || t.response.status === 'PARTIAL'),
  ).length;
  const conflictingCount = turns.filter((t) => t.response?.status === 'CONFLICTING').length;
  const abstainedCount = turns.filter((t) => t.response?.status === 'ABSTAINED').length;

  return (
    <section
      aria-label="Case Briefing"
      className="h-full overflow-y-auto forensic-backdrop px-4 py-6 sm:px-8"
    >
      <div className="mx-auto max-w-5xl space-y-6 animate-fade-up">
        {/* Editorial Dossier Header */}
        <div className="relative overflow-hidden rounded-2xl border border-ash-700 bg-obsidian-900 p-6 shadow-dossier sm:p-8">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-crimson-600 via-clue-400/60 to-transparent" />

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-clue-400">
                <span>Case Dossier Briefing</span>
                {caseInfo && (
                  <>
                    <span className="text-ash-600">·</span>
                    <span className="text-muted">ID {caseInfo.case_id.slice(0, 8)}</span>
                  </>
                )}
              </div>
              {renaming && caseInfo ? (
                <form onSubmit={(e) => void handleSaveRename(e)} className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      maxLength={120}
                      disabled={savingRename}
                      value={renameTitle}
                      onChange={(e) => setRenameTitle(e.target.value)}
                      aria-label="Edit case title"
                      className="min-w-[240px] flex-1 rounded-lg border border-ash-500/80 bg-obsidian-850 px-3 py-1.5 text-sm font-semibold text-white focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={savingRename}
                      className="inline-flex items-center gap-1 rounded-lg bg-crimson-600 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                    >
                      {savingRename ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {savingRename ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      disabled={savingRename}
                      onClick={() => {
                        setRenaming(false);
                        setRenameTitle(caseInfo.title);
                        setRenameError(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-ash-700 bg-obsidian-800 px-3 py-1.5 text-xs font-semibold text-ink hover:bg-obsidian-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-crimson-500"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                  {renameError && (
                    <p role="alert" className="text-xs text-crimson-400">
                      {renameError}
                    </p>
                  )}
                </form>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <h1 className="font-display text-2xl font-bold text-ivory sm:text-3xl">
                    {caseInfo?.title ?? 'Investigation Case'}
                  </h1>
                  {caseInfo && onCaseUpdated && (
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTitle(caseInfo.title);
                        setRenameError(null);
                        setRenameSuccess(null);
                        setRenaming(true);
                      }}
                      aria-label={`Rename case ${caseInfo.title}`}
                      className="inline-flex items-center gap-1 rounded-md border border-ash-700 bg-obsidian-850 px-2 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-crimson-500/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      Rename
                    </button>
                  )}
                </div>
              )}
              {renameSuccess && !renaming && (
                <p role="status" className="mt-1 font-mono text-[11px] text-verified">
                  {renameSuccess}
                </p>
              )}
              <p className="mt-3 text-sm leading-relaxed text-ink/85">
                {caseInfo?.description?.trim()
                  ? caseInfo.description
                  : 'No case briefing narrative was provided when this dossier was opened. Review the uploaded evidence inventory below or begin interrogating indexed documents.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSwitchView('interrogation')}
                className="inline-flex items-center gap-2 rounded-lg bg-crimson-600 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-ivory shadow-crimson-glow transition-colors hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Interrogate Evidence
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSwitchView('board')}
                className="inline-flex items-center gap-2 rounded-lg border border-ash-700 bg-obsidian-800 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-ink transition-colors hover:border-clue-400/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-clue-400"
              >
                <Network className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
                Investigation Board
              </button>
            </div>
          </div>

          {caseInfo && (
            <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-ash-700/70 pt-4 font-mono text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
                Opened: {formatTimestamp(caseInfo.created_at)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <FileStack className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
                Updated: {formatTimestamp(caseInfo.updated_at)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-verified">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Strict Case Isolation Enforced
              </span>
            </div>
          )}
        </div>

        {/* Real Inventory & Session Telemetry */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-ash-700 bg-obsidian-800 p-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
              Indexed Evidence
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-verified">
              {indexedCount} / {documents.length}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              {inFlightCount > 0
                ? `${inFlightCount} processing`
                : failedCount > 0
                  ? `${failedCount} failed`
                  : 'All files processed'}
            </p>
          </div>

          <div className="rounded-xl border border-ash-700 bg-obsidian-800 p-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
              Indexed Segments
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-ivory">{totalSegments}</p>
            <p className="mt-1 text-[11px] text-muted">Searchable vector + FTS passages</p>
          </div>

          <div className="rounded-xl border border-ash-700 bg-obsidian-800 p-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
              Case Storage Used
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-clue-300">
              {formatBytes(totalBytes)}
            </p>
            <p className="mt-1 text-[11px] text-muted">{pctUsed}% of 50 MB case quota</p>
          </div>

          <div className="rounded-xl border border-ash-700 bg-obsidian-800 p-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
              Session Inquiries
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-ivory">{turns.length}</p>
            <p className="mt-1 text-[11px] text-muted">
              {answeredCount} verified · {conflictingCount} conflicting · {abstainedCount} abstained
            </p>
          </div>
        </div>

        {/* Evidence Inventory Quick Preview */}
        <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-5 shadow-dossier">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ash-700 pb-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-clue-400" aria-hidden="true" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-ivory">
                Evidence Inventory ({documents.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onSwitchView('evidence')}
              className="text-xs font-semibold text-clue-300 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-clue-400"
            >
              Open Full Evidence Explorer →
            </button>
          </div>

          {documents.length === 0 ? (
            <div className="py-8 text-center">
              <FolderOpen className="mx-auto h-7 w-7 text-muted" aria-hidden="true" />
              <p className="mt-2 text-xs font-semibold text-ivory">No documents uploaded yet</p>
              <p className="mt-1 text-xs text-muted">
                Switch to Evidence Explorer or Interrogation to upload fictional case files.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {documents.map((doc) => {
                const meta = classifyDocument(doc);
                return (
                  <div
                    key={doc.document_id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-ash-700/80 bg-obsidian-950/75 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <EvidenceTypeIcon archetype={meta.archetype} className="h-4 w-4 shrink-0" />
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-semibold text-ivory">
                          {doc.filename}
                        </p>
                        <p className="text-[11px] text-muted">
                          {meta.label} · {formatBytes(doc.size_bytes)}
                          {doc.segment_count > 0 ? ` · ${doc.segment_count} chunks` : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-semibold uppercase ${
                        doc.status === 'INDEXED'
                          ? 'text-verified'
                          : doc.status === 'FAILED'
                            ? 'text-crimson-400'
                            : 'text-clue-300'
                      }`}
                    >
                      {doc.status === 'INDEXED' && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                      {doc.status}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
