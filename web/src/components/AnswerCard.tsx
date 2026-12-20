import { useState } from 'react';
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

export function AnswerStatusBadge({ status }: { status: AnswerStatus }) {
  switch (status) {
    case 'ANSWERED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-verified/40 bg-verified/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-verified">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Evidence-Backed
        </span>
      );
    case 'PARTIAL':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-clue-400/45 bg-clue-400/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-clue-300">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Partial Evidence
        </span>
      );
    case 'CONFLICTING':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-crimson-500/50 bg-crimson-950/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-clue-300">
          <GitCompareArrows className="h-3.5 w-3.5 text-crimson-400" aria-hidden="true" />
          Conflicting Evidence
        </span>
      );
    case 'ABSTAINED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-clue-400/40 bg-obsidian-950 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-clue-300">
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
  const [hoveredCit, setHoveredCit] = useState<number | null>(null);

  const excerptByNum = new Map(
    (response?.excerpts ?? []).map((ex) => [ex.citation_number, ex]),
  );

  return (
    <article
      onClick={() => onSelectTurn(turn.id)}
      className={`animate-fade-up rounded-xl border p-4 transition-all cursor-pointer ${
        isSelectedTurn
          ? 'border-crimson-600/70 bg-obsidian-800 shadow-dossier'
          : 'border-ash-700/80 bg-obsidian-900/90 hover:border-ash-600'
      }`}
    >
      {/* Question Header */}
      <div className="mb-3 flex items-start justify-between gap-3 border-b border-ash-700/60 pb-2.5">
        <div>
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted">
            Inquiry
          </span>
          <p className="mt-0.5 text-sm font-semibold text-ivory">{turn.question}</p>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-muted">{turn.createdAt}</span>
      </div>

      {/* Recoverable Query Error State */}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-crimson-600/50 bg-crimson-950/60 p-3 text-xs text-ivory"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
              <div>
                <p className="font-semibold text-ivory">
                  Unable to complete inquiry ({error.error_id})
                </p>
                <p className="mt-0.5 text-ink/85">{error.message}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={retryDisabled}
              onClick={(e) => {
                e.stopPropagation();
                if (!retryDisabled) onRetryQuestion(turn.question);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-crimson-500/50 bg-crimson-600/25 px-2.5 py-1 text-xs font-semibold text-ivory hover:bg-crimson-600/45 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-crimson-400"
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
            <AnswerStatusBadge status={response.status} />
            {response.citations.length > 0 && (
              <span className="font-mono text-[11px] text-muted">
                {response.citations.length} verified source{response.citations.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {response.status === 'ABSTAINED' ? (
            <div className="rounded-lg border border-clue-400/35 bg-obsidian-950/85 p-3.5 text-sm text-ivory">
              <p className="leading-relaxed">{response.answer_text}</p>
              {response.uncertainty_notes && (
                <p className="mt-2 font-mono text-xs text-clue-300/90">
                  {response.uncertainty_notes}
                </p>
              )}
            </div>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-ink">
                {parseAnswerWithCitations(
                  response.answer_text,
                  new Set(response.citations.map((c) => c.citation_number)),
                ).map((part, idx) => {
                  if (part.type !== 'citation') {
                    return <span key={`txt-${idx}`}>{part.value}</span>;
                  }
                  const preview = excerptByNum.get(part.number);
                  const active = isSelectedTurn && selectedCitationNumber === part.number;
                  return (
                    <span key={`cit-${part.number}-${idx}`} className="relative inline-block">
                      <button
                        type="button"
                        onMouseEnter={() => setHoveredCit(part.number)}
                        onMouseLeave={() => setHoveredCit((cur) => (cur === part.number ? null : cur))}
                        onFocus={() => setHoveredCit(part.number)}
                        onBlur={() => setHoveredCit((cur) => (cur === part.number ? null : cur))}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectCitation(turn.id, part.number);
                        }}
                        aria-label={`Inspect citation ${part.number}`}
                        className={`mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 font-mono text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-clue-400 ${
                          active
                            ? 'bg-clue-400 text-obsidian-950 shadow-amber-glow'
                            : 'border border-crimson-600/50 bg-crimson-950/70 text-ivory hover:border-clue-400 hover:bg-clue-400/20 hover:text-clue-300'
                        }`}
                      >
                        [{part.number}]
                      </button>

                      {/* Inline Hover Excerpt Preview Tooltip */}
                      {hoveredCit === part.number && preview && (
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-72 -translate-x-1/2 rounded-lg border border-clue-400/50 bg-obsidian-950 p-2.5 text-left shadow-dossier sm:block"
                        >
                          <span className="block truncate font-mono text-[10px] font-bold uppercase tracking-wider text-clue-300">
                            [{preview.citation_number}] {preview.filename} · {preview.location}
                          </span>
                          <span className="mt-1 block line-clamp-3 font-mono text-[11px] leading-snug text-ink/90">
                            {preview.supporting_sentence || preview.content}
                          </span>
                        </span>
                      )}
                    </span>
                  );
                })}
              </p>

              {response.uncertainty_notes && (
                <div className="rounded-lg border border-clue-400/35 bg-clue-400/10 px-3 py-2 text-xs text-clue-300">
                  <strong className="font-semibold text-ivory">Uncertainty Note: </strong>
                  {response.uncertainty_notes}
                </div>
              )}

              {/* Quick Citation Pill Bar */}
              {response.citations.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-ash-700/70 pt-2.5">
                  <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-muted">
                    Sources:
                  </span>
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
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-clue-400 ${
                          active
                            ? 'border-clue-400 bg-clue-400/20 text-ivory'
                            : 'border-ash-700 bg-obsidian-950 text-ink hover:border-crimson-600/60 hover:text-ivory'
                        }`}
                      >
                        <span className="font-mono font-bold text-clue-400">
                          [{c.citation_number}]
                        </span>
                        <span className="max-w-[140px] truncate font-mono">{c.filename}</span>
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
