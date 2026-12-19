import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileStack,
  FolderPlus,
  Search,
  Trash2,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { CaseRecord } from '../api/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCaseModal } from '../components/CreateCaseModal';
import { TopNav } from '../components/TopNav';
import { formatTimestamp } from '../utils/format';

interface CasesDashboardProps {
  onOpenCase: (caseId: string) => void;
}

export function CasesDashboard({ onOpenCase }: CasesDashboardProps) {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CaseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listCases();
      setCases(list);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load cases.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteCase(deleteTarget.case_id);
      setDeleteTarget(null);
      await loadCases();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete case.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-navy-900">
      <TopNav />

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
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2.5 text-sm font-bold text-navy-950 hover:bg-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-300"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            New Case
          </button>
        </div>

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
              Create your first fictional investigation case, upload PDF reports, logs, or
              transcripts, and run evidence-grounded queries with inline citations.
            </p>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-sm font-bold text-navy-950 hover:bg-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-300"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              Create First Case
            </button>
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
