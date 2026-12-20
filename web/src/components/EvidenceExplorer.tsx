import { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileSearch,
  FolderOpen,
  MessageSquare,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { DocumentRecord, ExcerptItem, SessionTurn } from '../api/types';
import { classifyDocument } from '../utils/evidenceMeta';
import { formatBytes, formatTimestamp, MAX_CASE_SIZE_BYTES } from '../utils/format';
import { ConfirmDialog } from './ConfirmDialog';
import { DocumentStatusPill, EvidenceTypeIcon } from './DocumentRow';
import { UploadDropzone } from './UploadDropzone';

interface EvidenceExplorerProps {
  caseId: string;
  documents: DocumentRecord[];
  turns: SessionTurn[];
  totalBytes: number;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onGoToInterrogation: () => void;
}

export function EvidenceExplorer({
  caseId,
  documents,
  turns,
  totalBytes,
  loading,
  error,
  onRefresh,
  onGoToInterrogation,
}: EvidenceExplorerProps) {
  const [selectedDoc, setSelectedDoc] = useState<DocumentRecord | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const pctUsed = Math.min(100, Math.round((totalBytes / MAX_CASE_SIZE_BYTES) * 100));

  // Collect real verified excerpts from this session's turns for a given document_id
  function getCitedExcerptsForDoc(docId: string): Array<{ question: string; excerpt: ExcerptItem }> {
    const matches: Array<{ question: string; excerpt: ExcerptItem }> = [];
    for (const t of turns) {
      if (!t.response) continue;
      for (const ex of t.response.excerpts) {
        if (ex.document_id === docId) {
          matches.push({ question: t.question, excerpt: ex });
        }
      }
    }
    return matches;
  }

  async function handleRetry(doc: DocumentRecord) {
    setRetryingId(doc.document_id);
    setActionError(null);
    try {
      await api.retryDocument(caseId, doc.document_id);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteDocument(caseId, deleteTarget.document_id);
      if (selectedDoc?.document_id === deleteTarget.document_id) {
        setSelectedDoc(null);
      }
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  }

  const activeDoc = selectedDoc
    ? documents.find((d) => d.document_id === selectedDoc.document_id) ?? null
    : null;
  const activeCitedExcerpts = activeDoc ? getCitedExcerptsForDoc(activeDoc.document_id) : [];

  return (
    <section
      aria-label="Interactive Evidence Explorer"
      className="flex h-full overflow-hidden forensic-backdrop"
    >
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-5xl space-y-6 animate-fade-up">
          {/* Header & Storage Quota */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ash-700 pb-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-clue-400">
                Forensic Artifact Archive
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold text-ivory">
                Evidence Explorer ({documents.length})
              </h2>
            </div>
            <div className="w-full max-w-xs">
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-muted">
                <span>Case Storage Quota</span>
                <span>
                  {formatBytes(totalBytes)} / 50 MB ({pctUsed}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full border border-ash-700 bg-obsidian-950">
                <div
                  className={`h-full rounded-full transition-all ${
                    pctUsed >= 90 ? 'bg-crimson-500' : pctUsed >= 70 ? 'bg-clue-400' : 'bg-verified'
                  }`}
                  style={{ width: `${pctUsed}%` }}
                />
              </div>
            </div>
          </div>

          <UploadDropzone caseId={caseId} onUploaded={onRefresh} />

          {(error || actionError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-crimson-600/50 bg-crimson-950/60 p-3 text-xs text-ivory"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
              <span>{actionError ?? error}</span>
            </div>
          )}

          {loading && documents.length === 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-44 animate-pulse rounded-xl bg-obsidian-800" />
              ))}
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-10 text-center">
              <FolderOpen className="mx-auto h-8 w-8 text-muted" aria-hidden="true" />
              <p className="mt-3 font-display text-lg font-bold text-ivory">
                No evidence artifacts in this case
              </p>
              <p className="mt-1 text-xs text-muted">
                Drop fictional PDFs, access logs, transcripts, or markdown statements above.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {documents.map((doc) => {
                const meta = classifyDocument(doc);
                const citedCount = getCitedExcerptsForDoc(doc.document_id).length;
                const isSelected = activeDoc?.document_id === doc.document_id;
                return (
                  <article
                    key={doc.document_id}
                    onClick={() => setSelectedDoc(doc)}
                    className={`dossier-card group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-4 shadow-dossier ${
                      isSelected
                        ? 'border-clue-400 bg-obsidian-800 shadow-amber-glow'
                        : 'border-ash-700 bg-obsidian-900 hover:border-crimson-600/70 hover:bg-obsidian-800'
                    }`}
                  >
                    <div
                      className={`absolute inset-x-0 top-0 h-[2px] ${meta.accentBarClass}`}
                      aria-hidden="true"
                    />

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${meta.tagColorClass}`}
                        >
                          <EvidenceTypeIcon archetype={meta.archetype} className="h-3 w-3" />
                          {meta.label}
                        </span>
                        <DocumentStatusPill status={doc.status} />
                      </div>

                      <h3
                        className="mt-3 truncate font-mono text-sm font-bold text-ivory"
                        title={doc.filename}
                      >
                        {doc.filename}
                      </h3>

                      <dl className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[11px] text-muted">
                        <div>
                          <dt className="text-[10px] uppercase text-muted">Size</dt>
                          <dd className="text-ink">{formatBytes(doc.size_bytes)}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] uppercase text-muted">Segments</dt>
                          <dd className="text-ink">
                            {doc.segment_count} {doc.page_count ? `(${doc.page_count} pg)` : ''}
                          </dd>
                        </div>
                      </dl>

                      {doc.status === 'FAILED' && doc.error_message && (
                        <p className="mt-2.5 rounded border border-crimson-600/40 bg-crimson-950/60 px-2 py-1 text-[11px] text-crimson-400">
                          {doc.error_message}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-ash-700/70 pt-3">
                      <span className="font-mono text-[10px] text-clue-300">
                        {citedCount > 0
                          ? `${citedCount} cited excerpt${citedCount === 1 ? '' : 's'} in session`
                          : 'Click to inspect'}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {doc.status === 'FAILED' && (
                          <button
                            type="button"
                            disabled={retryingId === doc.document_id}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRetry(doc);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-clue-400/45 bg-clue-400/10 px-2 py-0.5 text-[11px] font-semibold text-clue-300 hover:bg-clue-400/20"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(doc);
                          }}
                          aria-label={`Delete ${doc.filename}`}
                          className="rounded p-1 text-muted hover:bg-crimson-950 hover:text-crimson-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Slide-out Forensic Artifact Inspector Drawer */}
      {activeDoc && (
        <aside
          aria-label="Document Preview Inspector"
          className="hidden md:flex w-96 shrink-0 flex-col border-l border-ash-700 bg-obsidian-900 shadow-dossier"
        >
          <div className="flex items-start justify-between gap-2 border-b border-ash-700 p-4">
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-widest text-clue-400">
                Artifact Dossier
              </p>
              <h3 className="mt-1 truncate font-mono text-sm font-bold text-ivory" title={activeDoc.filename}>
                {activeDoc.filename}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDoc(null)}
              aria-label="Close document preview"
              className="rounded p-1 text-muted hover:bg-obsidian-800 hover:text-ivory"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-xl border border-ash-700 bg-obsidian-950 p-3.5 space-y-2 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Status</span>
                <DocumentStatusPill status={activeDoc.status} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted">MIME Type</span>
                <span className="text-ink">{activeDoc.mime_type}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">File Size</span>
                <span className="text-ink">{formatBytes(activeDoc.size_bytes)}</span>
              </div>
              {activeDoc.page_count !== null && (
                <div className="flex justify-between">
                  <span className="text-muted">Pages</span>
                  <span className="text-ink">{activeDoc.page_count}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted">Indexed Chunks</span>
                <span className="text-ink">{activeDoc.segment_count}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Uploaded</span>
                <span className="text-ink">{formatTimestamp(activeDoc.uploaded_at)}</span>
              </div>
              {activeDoc.indexed_at && (
                <div className="flex justify-between">
                  <span className="text-muted">Indexed</span>
                  <span className="text-verified">{formatTimestamp(activeDoc.indexed_at)}</span>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-clue-400">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Verified Session Excerpts ({activeCitedExcerpts.length})
              </div>

              {activeCitedExcerpts.length === 0 ? (
                <div className="rounded-xl border border-ash-700 bg-obsidian-950/70 p-4 text-center">
                  <FileSearch className="mx-auto h-6 w-6 text-muted" aria-hidden="true" />
                  <p className="mt-2 text-xs font-semibold text-ivory">
                    No excerpts cited yet in this session
                  </p>
                  <p className="mt-1 text-[11px] text-muted">
                    Verbatim source passages from this artifact appear here whenever cited by an
                    interrogation query.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToInterrogation}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    Interrogate Case
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {activeCitedExcerpts.map(({ question, excerpt }, idx) => (
                    <div
                      key={`${excerpt.segment_id}-${idx}`}
                      className="rounded-lg border border-ash-700 bg-obsidian-950 p-3 space-y-1.5"
                    >
                      <p className="font-mono text-[10px] text-clue-300">
                        [{excerpt.citation_number}] {excerpt.location}
                      </p>
                      <p className="text-[11px] italic text-muted">Q: {question}</p>
                      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink">
                        {excerpt.content}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Evidence Document?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.filename}" and remove all of its indexed segments from this case?`
            : ''
        }
        confirmLabel="Delete Document"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </section>
  );
}
