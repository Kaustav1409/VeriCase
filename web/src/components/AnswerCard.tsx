import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CheckCircle2,
  GitCompareArrows,
  RotateCcw,
} from 'lucide-react';
import type { AnswerStatus, SessionTurn } from '../api/types';
import { parseAnswerWithCitations } from '../utils/citations';

interface AnswerCardProps {
  turn: SessionTurn;
  isSelectedTurn: boolean;
  selectedCitationNumber: number | null;
  retryDisabled?: boolean;
  onSelectTurn: (turnId: string) => void;
  onSelectCitation: (turnId: string, citationNumber: number) => void;
  onRetryQuestion: (question: string) => void;
}

function StatusBadge({ status }: { status: AnswerStatus }) {
  switch (status) {
    case 'ANSWERED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Evidence-Backed
        </span>
      );
    case 'PARTIAL':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Partial Evidence
        </span>
      );
    case 'CONFLICTING':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
          <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
          Conflicting Evidence
        </span>
      );
    case 'ABSTAINED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          Insufficient Evidence (Abstained)
        </span>
      );
  }
}

export function AnswerCard({
  turn,
  isSelectedTurn,
  selectedCitationNumber,
  retryDisabled = false,
  onSelectTurn,
  onSelectCitation,
  onRetryQuestion,
}: AnswerCardProps) {
  const { response, error } = turn;

  return (
    <article
      onClick={() => onSelectTurn(turn.id)}
      className={`rounded-xl border p-4 transition-colors cursor-pointer ${
        isSelectedTurn
          ? 'border-teal-500/60 bg-navy-800 shadow-lg shadow-teal-950/30'
          : 'border-slate-800 bg-navy-800/60 hover:border-slate-700'
      }`}
    >
      {/* Question Header */}
      <div className="mb-3 flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-white">{turn.question}</p>
        <span className="shrink-0 text-[11px] text-slate-500">{turn.createdAt}</span>
      </div>

      {/* Recoverable Query Error State */}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <div>
                <p className="font-semibold text-rose-100">Unable to complete inquiry ({error.error_id})</p>
                <p className="mt-0.5">{error.message}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={retryDisabled}
              onClick={(e) => {
                e.stopPropagation();
                if (!retryDisabled) onRetryQuestion(turn.question);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-rose-400"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Grounded / Abstained Response */}
      {response && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusBadge status={response.status} />
            {response.citations.length > 0 && (
              <span className="text-[11px] text-slate-400">
                {response.citations.length} verified source{response.citations.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {response.status === 'ABSTAINED' ? (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-3.5 text-sm text-amber-100">
              <p className="leading-relaxed">{response.answer_text}</p>
              {response.uncertainty_notes && (
                <p className="mt-2 text-xs text-amber-300/90">{response.uncertainty_notes}</p>
              )}
            </div>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-slate-100">
                {parseAnswerWithCitations(
                  response.answer_text,
                  new Set(response.citations.map((c) => c.citation_number)),
                ).map((part, idx) =>
                  part.type === 'citation' ? (
                    <button
                      key={`cit-${part.number}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCitation(turn.id, part.number);
                      }}
                      aria-label={`Inspect citation ${part.number}`}
                      className={`mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 font-mono text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                        isSelectedTurn && selectedCitationNumber === part.number
                          ? 'bg-amber-400 text-navy-950'
                          : 'bg-teal-500/20 text-teal-200 border border-teal-500/40 hover:bg-teal-500/35'
                      }`}
                    >
                      [{part.number}]
                    </button>
                  ) : (
                    <span key={`txt-${idx}`}>{part.value}</span>
                  ),
                )}
              </p>

              {response.uncertainty_notes && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <strong className="font-semibold text-amber-100">Uncertainty Note: </strong>
                  {response.uncertainty_notes}
                </div>
              )}

              {/* Quick Citation Pill Bar */}
              {response.citations.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">Sources:</span>
                  {response.citations.map((c) => {
                    const active = isSelectedTurn && selectedCitationNumber === c.citation_number;
                    return (
                      <button
                        key={c.segment_id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectCitation(turn.id, c.citation_number);
                        }}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                          active
                            ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                            : 'border-slate-700 bg-navy-900 text-slate-300 hover:border-teal-500/50 hover:text-teal-200'
                        }`}
                      >
                        <span className="font-mono font-bold text-teal-300">[{c.citation_number}]</span>
                        <span className="truncate max-w-[140px]">{c.filename}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </article>
  );
}
