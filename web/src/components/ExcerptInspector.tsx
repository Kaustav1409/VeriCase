import { useEffect, useRef } from 'react';
import { Ban, BookOpen, ChevronLeft, ChevronRight, FileText, Sparkles } from 'lucide-react';
import type { ExcerptItem, SessionTurn } from '../api/types';
import { sliceHighlightedText } from '../utils/highlight';

interface ExcerptInspectorProps {
  selectedTurn: SessionTurn | null;
  selectedCitationNumber: number | null;
  onSelectCitation: (citationNumber: number) => void;
}

function HighlightedExcerptBody({ excerpt }: { excerpt: ExcerptItem }) {
  const slices = sliceHighlightedText(
    excerpt.content,
    excerpt.highlight_start,
    excerpt.highlight_end,
  );
  const isLogLike = /\.(log|txt)$/i.test(excerpt.filename);

  return (
    <pre
      className={`whitespace-pre-wrap break-words rounded-lg border border-ash-700/80 bg-obsidian-950 p-3 text-xs leading-relaxed text-ink ${
        isLogLike ? 'font-mono' : 'font-sans'
      }`}
    >
      {slices.hasHighlight ? (
        <>
          {slices.before}
          <mark className="rounded bg-clue-400/30 px-0.5 text-ivory ring-1 ring-clue-400/70">
            {slices.highlighted}
          </mark>
          {slices.after}
        </>
      ) : (
        slices.before
      )}
    </pre>
  );
}

export function ExcerptInspector({
  selectedTurn,
  selectedCitationNumber,
  onSelectCitation,
}: ExcerptInspectorProps) {
  const cardRefs = useRef<Map<number, HTMLElement>>(new Map());
  const excerpts = selectedTurn?.response?.excerpts ?? [];
  const isAbstained = selectedTurn?.response?.status === 'ABSTAINED';

  const currentIdx = excerpts.findIndex((e) => e.citation_number === selectedCitationNumber);

  useEffect(() => {
    if (selectedCitationNumber === null) return;
    const node = cardRefs.current.get(selectedCitationNumber);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedCitationNumber, selectedTurn?.id]);

  function stepCitation(delta: -1 | 1) {
    if (excerpts.length === 0) return;
    const base = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = (base + delta + excerpts.length) % excerpts.length;
    onSelectCitation(excerpts[nextIdx].citation_number);
  }

  return (
    <aside
      aria-label="Evidence Excerpt Inspector"
      className="flex h-full flex-col border-l border-ash-700 bg-obsidian-900"
    >
      <div className="flex items-center justify-between border-b border-ash-700 px-4 py-3">
        <div>
          <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-clue-400">
            Evidence Excerpt Inspector
          </h2>
          <p className="text-[11px] text-muted">
            Verbatim source passages &amp; FR-21 highlights
          </p>
        </div>

        {excerpts.length > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepCitation(-1)}
              aria-label="Previous citation excerpt"
              className="rounded border border-ash-700 bg-obsidian-950 p-1 text-ink hover:border-clue-400/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-clue-400"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-1 font-mono text-[11px] text-muted">
              {currentIdx >= 0 ? currentIdx + 1 : 1}/{excerpts.length}
            </span>
            <button
              type="button"
              onClick={() => stepCitation(1)}
              aria-label="Next citation excerpt"
              className="rounded border border-ash-700 bg-obsidian-950 p-1 text-ink hover:border-clue-400/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-clue-400"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
        {!selectedTurn || !selectedTurn.response ? (
          <div className="mt-8 rounded-xl border border-ash-700 bg-obsidian-950/60 p-5 text-center">
            <BookOpen className="mx-auto h-7 w-7 text-muted" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-ivory">No citation selected</p>
            <p className="mt-1 text-[11px] text-muted">
              Ask a question and click any inline <span className="font-mono text-clue-400">[1]</span>{' '}
              citation pill to inspect the exact verbatim source excerpt here.
            </p>
          </div>
        ) : isAbstained || excerpts.length === 0 ? (
          <div className="mt-6 rounded-xl border border-clue-400/35 bg-obsidian-950/80 p-5 text-center">
            <Ban className="mx-auto h-7 w-7 text-clue-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-clue-300">
              No supporting evidence excerpts
            </p>
            <p className="mt-1 text-[11px] text-muted">
              VeriCase abstained because the uploaded case files did not contain sufficient
              verified evidence to support an answer.
            </p>
          </div>
        ) : (
          excerpts.map((ex) => {
            const isActive = ex.citation_number === selectedCitationNumber;
            const hasVerifiedHighlight =
              ex.highlight_start !== null &&
              ex.highlight_end !== null &&
              ex.highlight_start >= 0 &&
              ex.highlight_end <= ex.content.length &&
              ex.highlight_start < ex.highlight_end;

            return (
              <section
                key={`${ex.segment_id}-${ex.citation_number}`}
                ref={(el) => {
                  if (el) cardRefs.current.set(ex.citation_number, el);
                  else cardRefs.current.delete(ex.citation_number);
                }}
                onClick={() => onSelectCitation(ex.citation_number)}
                className={`rounded-xl border p-3 transition-all cursor-pointer ${
                  isActive
                    ? 'border-clue-400 bg-obsidian-800 shadow-amber-glow'
                    : 'border-ash-700/80 bg-obsidian-800/60 hover:border-ash-600'
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`inline-flex shrink-0 items-center justify-center rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                        isActive
                          ? 'bg-clue-400 text-obsidian-950'
                          : 'border border-crimson-600/45 bg-crimson-950/70 text-ivory'
                      }`}
                    >
                      [{ex.citation_number}]
                    </span>
                    <div className="min-w-0">
                      <p
                        className="flex items-center gap-1 truncate font-mono text-xs font-semibold text-ivory"
                        title={ex.filename}
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-clue-400" aria-hidden="true" />
                        <span className="truncate">{ex.filename}</span>
                      </p>
                      <p className="font-mono text-[11px] text-clue-300">{ex.location}</p>
                    </div>
                  </div>
                  {hasVerifiedHighlight && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-clue-400/45 bg-clue-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-clue-300">
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      Verified Match
                    </span>
                  )}
                </div>

                <HighlightedExcerptBody excerpt={ex} />
              </section>
            );
          })
        )}
      </div>
    </aside>
  );
}
