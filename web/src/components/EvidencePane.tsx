import { useState } from 'react';
import { AlertCircle, FolderOpen, RefreshCw } from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { DocumentRecord } from '../api/types';
import { formatBytes, MAX_CASE_SIZE_BYTES } from '../utils/format';
import { ConfirmDialog } from './ConfirmDialog';
import { DocumentRow } from './DocumentRow';
import { UploadDropzone } from './UploadDropzone';

interface EvidencePaneProps {
  caseId: string;
  documents: DocumentRecord[];
  loading: boolean;
  error: string | null;
  totalBytes: number;
  hasInFlight: boolean;
  onRefresh: () => void;
}

export function EvidencePane({
  caseId,
  documents,
  loading,
  error,
  totalBytes,
  hasInFlight,
  onRefresh,
}: EvidencePaneProps) {
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const pctUsed = Math.min(100, Math.round((totalBytes / MAX_CASE_SIZE_BYTES) * 100));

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
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <aside
      aria-label="Case Evidence Explorer"
      className="flex h-full flex-col border-r border-slate-800 bg-navy-850"
    >
      <div className="border-b border-slate-800 p-3.5">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Case Evidence ({documents.length})
          </h2>
          {hasInFlight && (
            <span className="inline-flex items-center gap-1 text-[11px] text-teal-300" aria-live="polite">
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              Syncing
            </span>
          )}
        </div>

        {/* 50 MB Per-Case Quota Meter */}
        <div className="mb-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
            <span>Case Storage</span>
            <span>
              {formatBytes(totalBytes)} / 50 MB
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-navy-950">
            <div
              className={`h-full rounded-full transition-all ${
                pctUsed >= 90 ? 'bg-rose-500' : pctUsed >= 70 ? 'bg-amber-400' : 'bg-teal-400'
              }`}
              style={{ width: `${pctUsed}%` }}
            />
          </div>
        </div>

        <UploadDropzone caseId={caseId} onUploaded={onRefresh} />
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {(error || actionError) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{actionError ?? error}</span>
          </div>
        )}

        {loading && documents.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-16 animate-pulse rounded-lg bg-navy-800" />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="rounded-lg border border-slate-800 bg-navy-900/50 p-5 text-center">
            <FolderOpen className="mx-auto h-7 w-7 text-slate-500" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-slate-300">No evidence uploaded yet</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Upload fictional reports, logs, or transcripts above to start investigating.
            </p>
          </div>
        ) : (
          <ul className="space-y-2" aria-label="Uploaded evidence documents">
            {documents.map((doc) => (
              <DocumentRow
                key={doc.document_id}
                doc={doc}
                retrying={retryingId === doc.document_id}
                onRetry={handleRetry}
                onDelete={setDeleteTarget}
              />
            ))}
          </ul>
        )}
      </div>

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
    </aside>
  );
}
