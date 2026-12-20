import {
  CheckCircle2,
  Clock,
  FileCode2,
  FileText,
  Loader2,
  Mail,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DocumentRecord, DocumentStatus } from '../api/types';
import { classifyDocument, type EvidenceArchetype } from '../utils/evidenceMeta';
import { formatBytes } from '../utils/format';

interface DocumentRowProps {
  doc: DocumentRecord;
  retrying: boolean;
  onRetry: (doc: DocumentRecord) => void;
  onDelete: (doc: DocumentRecord) => void;
  onInspect?: (doc: DocumentRecord) => void;
}

export function EvidenceTypeIcon({
  archetype,
  className = 'h-4 w-4',
}: {
  archetype: EvidenceArchetype;
  className?: string;
}) {
  switch (archetype) {
    case 'pdf_dossier':
      return <FileText className={`${className} text-crimson-400`} aria-hidden="true" />;
    case 'access_log':
      return <FileCode2 className={`${className} text-clue-400`} aria-hidden="true" />;
    case 'witness_statement':
      return <ScrollText className={`${className} text-ivory`} aria-hidden="true" />;
    case 'audit_report':
      return <ShieldCheck className={`${className} text-verified`} aria-hidden="true" />;
    case 'communication':
      return <Mail className={`${className} text-clue-300`} aria-hidden="true" />;
    default:
      return <FileText className={`${className} text-muted`} aria-hidden="true" />;
  }
}

export function DocumentStatusPill({ status }: { status: DocumentStatus }) {
  switch (status) {
    case 'INDEXED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-verified/35 bg-verified/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-verified">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Indexed
        </span>
      );
    case 'FAILED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-crimson-600/50 bg-crimson-950/70 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-crimson-400">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          Failed
        </span>
      );
    case 'EXTRACTING':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-clue-400/40 bg-clue-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-clue-300">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Extracting
        </span>
      );
    case 'INDEXING':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-clue-400/40 bg-clue-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-clue-300">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Indexing
        </span>
      );
    case 'QUEUED':
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-ash-700 bg-obsidian-950 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-muted">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Queued
        </span>
      );
  }
}

export function DocumentRow({ doc, retrying, onRetry, onDelete, onInspect }: DocumentRowProps) {
  const meta = classifyDocument(doc);

  return (
    <li className="group relative overflow-hidden rounded-lg border border-ash-700/80 bg-obsidian-800/85 p-2.5 transition-all hover:border-crimson-600/50 hover:bg-obsidian-800">
      <div className={`absolute inset-y-0 left-0 w-[2px] ${meta.accentBarClass} opacity-75`} aria-hidden="true" />

      <div className="flex items-start justify-between gap-2 pl-1.5">
        <div
          className={`flex items-start gap-2 min-w-0 ${onInspect ? 'cursor-pointer' : ''}`}
          onClick={onInspect ? () => onInspect(doc) : undefined}
        >
          <EvidenceTypeIcon archetype={meta.archetype} className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <p className="truncate font-mono text-xs font-semibold text-ivory" title={doc.filename}>
              {doc.filename}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              {meta.label} · {formatBytes(doc.size_bytes)}
              {doc.page_count !== null ? ` · ${doc.page_count} pg` : ''}
              {doc.status === 'INDEXED' ? ` · ${doc.segment_count} chunks` : ''}
            </p>
          </div>
        </div>
        <DocumentStatusPill status={doc.status} />
      </div>

      {doc.status === 'FAILED' && doc.error_message && (
        <p className="mt-2 ml-1.5 rounded border border-crimson-600/35 bg-crimson-950/60 px-2 py-1 text-[11px] text-crimson-400">
          {doc.error_message}
        </p>
      )}

      <div className="mt-2 flex items-center justify-end gap-1.5 pl-1.5">
        {doc.status === 'FAILED' && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => onRetry(doc)}
            className="inline-flex items-center gap-1 rounded border border-clue-400/45 bg-clue-400/10 px-2 py-0.5 text-[11px] font-semibold text-clue-300 hover:bg-clue-400/20 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-clue-400"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            {retrying ? 'Retrying...' : 'Retry'}
          </button>
        )}
        <button
          type="button"
          onClick={() => onDelete(doc)}
          className="inline-flex items-center gap-1 rounded border border-ash-700 px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:border-crimson-600/50 hover:bg-crimson-950/60 hover:text-crimson-400 focus:outline-none focus:ring-2 focus:ring-crimson-500"
          aria-label={`Delete ${doc.filename}`}
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
          Delete
        </button>
      </div>
    </li>
  );
}
