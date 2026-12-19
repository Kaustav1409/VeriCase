import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Database,
  FileStack,
  FolderPlus,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type {
  CaseRecord,
  DocumentRecord,
  LoadSampleResponse,
  UploadFileResult,
} from '../api/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCaseModal } from '../components/CreateCaseModal';
import { TopNav } from '../components/TopNav';
import { formatTimestamp } from '../utils/format';

interface CasesDashboardProps {
  onOpenCase: (caseId: string) => void;
  onOpenEval?: () => void;
}

const PROCESSING_STATUSES = new Set(['QUEUED', 'EXTRACTING', 'INDEXING']);

function hasActiveDocuments(docs: DocumentRecord[]): boolean {
  return docs.some((d) => PROCESSING_STATUSES.has(d.status));
}

export function CasesDashboard({ onOpenCase, onOpenEval }: CasesDashboardProps) {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CaseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Sample Case 042 loader state
  const [loadingSample, setLoadingSample] = useState(false);
  const [sampleResult, setSampleResult] = useState<LoadSampleResponse | null>(null);
  const [sampleDocs, setSampleDocs] = useState<DocumentRecord[]>([]);
  const [samplePollingActive, setSamplePollingActive] = useState(false);
  const [samplePollingError, setSamplePollingError] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<{
    error_id: string;
    message: string;
    results?: UploadFileResult[];
  } | null>(null);

  const samplePollRef = useRef<number | null>(null);
  const samplePollFailuresRef = useRef(0);
  const samplePollInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const stopSamplePolling = useCallback(() => {
    if (samplePollRef.current !== null) {
      window.clearInterval(samplePollRef.current);
      samplePollRef.current = null;
    }
    samplePollFailuresRef.current = 0;
    samplePollInFlightRef.current = false;
    if (mountedRef.current) {
      setSamplePollingActive(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopSamplePolling();
    };
  }, [stopSamplePolling]);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listCases();
      if (mountedRef.current) setCases(list);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof ApiClientError ? err.message : 'Unable to load cases.');
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const startSamplePolling = useCallback(
    (caseId: string) => {
      stopSamplePolling();
      setSamplePollingError(null);
      setSamplePollingActive(true);

      const pollOnce = async () => {
        if (samplePollInFlightRef.current || !mountedRef.current) return;
        samplePollInFlightRef.current = true;
        try {
          const latestDocs = await api.listDocuments(caseId);
          if (!mountedRef.current) return;
          samplePollFailuresRef.current = 0;
          setSamplePollingError(null);
          setSampleDocs(latestDocs);
          if (!hasActiveDocuments(latestDocs)) {
            stopSamplePolling();
            void loadCases();
          }
        } catch (err) {
          if (!mountedRef.current) return;
          if (err instanceof ApiClientError && err.status === 404) {
            stopSamplePolling();
            setSamplePollingError(
              'Demo Case 042 is no longer available (404). Reload the sample case to continue.',
            );
            return;
          }
          samplePollFailuresRef.current += 1;
          if (samplePollFailuresRef.current >= 5) {
            stopSamplePolling();
            const msg =
              err instanceof ApiClientError
                ? err.message
                : 'Unable to check Case 042 indexing status after multiple attempts.';
            setSamplePollingError(msg);
          }
        } finally {
          samplePollInFlightRef.current = false;
        }
      };

      samplePollRef.current = window.setInterval(() => {
        void pollOnce();
      }, 2000);
    },
    [loadCases, stopSamplePolling],
  );

  async function handleLoadSample() {
    if (loadingSample) return;
    setLoadingSample(true);
    setSampleError(null);
    setSamplePollingError(null);
    stopSamplePolling();

    try {
      const res = await api.loadSampleCase();
      if (!mountedRef.current) return;
      setSampleResult(res);
      setSampleDocs(res.documents);
      await loadCases();
      if (hasActiveDocuments(res.documents)) {
        startSamplePolling(res.case.case_id);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setSampleResult(null);
      setSampleDocs([]);
      if (err instanceof ApiClientError) {
        setSampleError({
          error_id: err.errorId,
          message: err.message,
          results: err.results,
        });
      } else {
        setSampleError({
          error_id: 'ERR-UNKNOWN',
          message: 'Unable to load Demo Case 042. Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) setLoadingSample(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteCase(deleteTarget.case_id);
      if (sampleResult?.case.case_id === deleteTarget.case_id) {
        stopSamplePolling();
        setSampleResult(null);
        setSampleDocs([]);
      }
      setDeleteTarget(null);
      await loadCases();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete case.');
    } finally {
      setDeleting(false);
    }
  }

  const sampleIndexedCount = sampleDocs.filter((d) => d.status === 'INDEXED').length;
  const sampleFailedCount = sampleDocs.filter((d) => d.status === 'FAILED').length;
  const sampleProcessing = samplePollingActive && hasActiveDocuments(sampleDocs);
  const sampleRejectedItems =
    sampleResult?.results.filter((r) => r.status === 'REJECTED' || r.status === 'FAILED') ?? [];

  return (
    <div className="flex min-h-screen flex-col bg-navy-900">
      <TopNav activeRoute="dashboard" onOpenEval={onOpenEval} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-teal-400">
              FOR06 · Forensic Evidence Intelligence
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
              Investigation Case Workspaces
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Every case is strictly isolated. Ask questions across uploaded evidence and verify
              every claim with verbatim source excerpts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleLoadSample()}
              disabled={loadingSample}
              aria-busy={loadingSample}
              className="inline-flex items-center gap-2 rounded-lg border border-teal-500/50 bg-teal-500/15 px-4 py-2.5 text-sm font-bold text-teal-200 hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-300"
            >
              {loadingSample ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Database className="h-4 w-4" aria-hidden="true" />
              )}
              {loadingSample ? 'Loading Case 042...' : 'Load Demo Case 042'}
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2.5 text-sm font-bold text-navy-950 hover:bg-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-300"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              New Case
            </button>
          </div>
        </div>

        {/* Sample Case 042 Loader Feedback Banner */}
        {sampleError && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-rose-100">
                    Failed to load Demo Case 042 ({sampleError.error_id})
                  </p>
                  <p className="mt-0.5 text-xs text-rose-200/90">{sampleError.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLoadSample()}
                disabled={loadingSample}
                className="rounded-md border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30 focus:outline-none focus:ring-2 focus:ring-rose-300"
              >
                Retry
              </button>
            </div>
            {sampleError.results && sampleError.results.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-rose-500/25 pt-2.5 text-xs">
                {sampleError.results.map((item, idx) => (
                  <li key={`${item.filename}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-rose-100">{item.filename}</span>
                    <span className="text-rose-200">
                      {item.status}
                      {item.error_id ? ` (${item.error_id})` : ''}
                      {item.message ? ` — ${item.message}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {sampleResult && (
          <section
            aria-live="polite"
            aria-label="Demo Case 042 Status"
            className={`mt-5 rounded-xl border p-4 text-sm ${
              samplePollingError || sampleResult.status === 'PARTIAL' || sampleFailedCount > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                : 'border-teal-500/40 bg-teal-500/10 text-teal-100'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {sampleProcessing ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-teal-300" aria-hidden="true" />
                ) : samplePollingError || sampleResult.status === 'PARTIAL' || sampleFailedCount > 0 ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-300" aria-hidden="true" />
                )}
                <div>
                  <p className="font-bold">
                    {samplePollingError
                      ? 'Demo Case 042 Status Check Interrupted'
                      : sampleResult.already_loaded && !sampleProcessing
                        ? 'Demo Case 042 Already Loaded & Ready'
                        : sampleResult.status === 'PARTIAL' || sampleFailedCount > 0
                          ? 'Demo Case 042 Partially Loaded — Review Issues'
                          : sampleProcessing
                            ? 'Demo Case 042 Indexing In Progress'
                            : 'Demo Case 042 Loaded & Ready'}
                  </p>
                  <p className="mt-0.5 text-xs opacity-90">
                    {sampleResult.case.title} · {sampleIndexedCount} / {sampleDocs.length} documents
                    indexed
                    {sampleFailedCount > 0 ? ` · ${sampleFailedCount} failed` : ''}
                    {sampleResult.retried_document_ids.length > 0
                      ? ` · ${sampleResult.retried_document_ids.length} retried`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCase(sampleResult.case.case_id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-3 py-1.5 text-xs font-bold text-navy-950 hover:bg-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-300"
                >
                  Open Case 042
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {onOpenEval && (
                  <button
                    type="button"
                    onClick={onOpenEval}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:border-teal-500/50 focus:outline-none focus:ring-2 focus:ring-teal-300"
                  >
                    <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                    Open /eval Scoreboard
                  </button>
                )}
              </div>
            </div>

            {samplePollingError && (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100"
              >
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                  {samplePollingError}
                </span>
                <button
                  type="button"
                  onClick={() => startSamplePolling(sampleResult.case.case_id)}
                  className="rounded border border-rose-400/50 bg-rose-500/25 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/35 focus:outline-none focus:ring-2 focus:ring-rose-300"
                >
                  Retry Status Check
                </button>
              </div>
            )}

            {sampleDocs.length > 0 && (
              <div className="mt-3 grid gap-1.5 border-t border-slate-800/60 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                {sampleDocs.map((doc) => (
                  <div
                    key={doc.document_id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-navy-900/70 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono text-slate-200" title={doc.filename}>
                      {doc.filename}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        doc.status === 'INDEXED'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : doc.status === 'FAILED'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {doc.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {sampleRejectedItems.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-amber-500/25 pt-2.5 text-xs text-amber-200">
                {sampleRejectedItems.map((item, idx) => (
                  <li key={`${item.filename}-${idx}`}>
                    <span className="font-mono font-semibold">{item.filename}</span>: {item.status}
                    {item.error_id ? ` (${item.error_id})` : ''}
                    {item.message ? ` — ${item.message}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200"
          >
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              {error}
            </span>
            <button
              type="button"
              onClick={() => void loadCases()}
              className="rounded-md border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-40 animate-pulse rounded-xl bg-navy-800" />
            ))}
          </div>
        ) : cases.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-slate-800 bg-navy-850 p-10 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-teal-500/40 bg-teal-500/15 text-teal-300">
              <Search className="h-6 w-6" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-bold text-white">No case workspaces yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
              Create your first fictional investigation case, or load the built-in Case 042 demo
              bundle to test hybrid retrieval, citations, and abstention immediately.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleLoadSample()}
                disabled={loadingSample}
                className="inline-flex items-center gap-2 rounded-lg border border-teal-500/50 bg-teal-500/15 px-4 py-2 text-sm font-bold text-teal-200 hover:bg-teal-500/25 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-300"
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                Load Demo Case 042
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-sm font-bold text-navy-950 hover:bg-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-300"
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                Create First Case
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cases.map((c) => {
              const docCount = c.document_count ?? 0;
              const idxCount = c.indexed_count ?? 0;
              return (
                <article
                  key={c.case_id}
                  className="flex flex-col justify-between rounded-xl border border-slate-800 bg-navy-800 p-5 hover:border-teal-500/50 transition-colors"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-bold text-white line-clamp-2">{c.title}</h2>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        aria-label={`Delete case ${c.title}`}
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    {c.description && (
                      <p className="mt-1.5 text-xs text-slate-400 line-clamp-2">{c.description}</p>
                    )}
                  </div>

                  <div className="mt-5 pt-3 border-t border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
                      <span className="inline-flex items-center gap-1 text-teal-300 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {idxCount} / {docCount} Indexed
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <FileStack className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatTimestamp(c.updated_at)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenCase(c.case_id)}
                      className="w-full rounded-lg border border-teal-500/40 bg-teal-500/15 py-2 text-xs font-bold text-teal-200 hover:bg-teal-500/25 focus:outline-none focus:ring-2 focus:ring-teal-400"
                    >
                      Open Workbench
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <CreateCaseModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setCreateOpen(false);
          onOpenCase(created.case_id);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Investigation Case?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" and all of its uploaded documents and indexed evidence?`
            : ''
        }
        confirmLabel="Delete Case"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
