import {
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DocumentRecord, DocumentStatus } from '../api/types';
import { formatBytes } from '../utils/format';

interface DocumentRowProps {
  doc: DocumentRecord;
  retrying: boolean;
  onRetry: (doc: DocumentRecord) => void;
  onDelete: (doc: DocumentRecord) => void;
}

function StatusPill({ status }: { status: DocumentStatus }) {
  switch (status) {
    case 'INDEXED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Indexed
        </span>
      );
    case 'FAILED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          Failed
        </span>
      );
    case 'EXTRACTING':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Extracting
        </span>
      );
    case 'INDEXING':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-teal-500/35 bg-teal-500/15 px-2 py-0.5 text-[11px] font-semibold text-teal-300">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Indexing
        </span>
      );
    case 'QUEUED':
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-600 bg-slate-700/50 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Queued
        </span>
      );
  }
}

export function DocumentRow({ doc, retrying, onRetry, onDelete }: DocumentRowProps) {
  return (
    <li className="rounded-lg border border-slate-800 bg-navy-800/80 p-2.5 hover:border-slate-700 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-100" title={doc.filename}>
              {doc.filename}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {formatBytes(doc.size_bytes)}
              {doc.page_count !== null ? ` · ${doc.page_count} pg` : ''}
              {doc.status === 'INDEXED' ? ` · ${doc.segment_count} chunks` : ''}
            </p>
          </div>
        </div>
        <StatusPill status={doc.status} />
      </div>

      {doc.status === 'FAILED' && doc.error_message && (
        <p className="mt-2 rounded bg-rose-950/60 border border-rose-500/25 px-2 py-1 text-[11px] text-rose-200">
          {doc.error_message}
        </p>
      )}

      <div className="mt-2 flex items-center justify-end gap-1.5">
        {doc.status === 'FAILED' && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => onRetry(doc)}
            className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            {retrying ? 'Retrying...' : 'Retry'}
          </button>
        )}
        <button
          type="button"
          onClick={() => onDelete(doc)}
          className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-[11px] font-medium text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-400"
          aria-label={`Delete ${doc.filename}`}
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
          Delete
        </button>
      </div>
    </li>
  );
}
