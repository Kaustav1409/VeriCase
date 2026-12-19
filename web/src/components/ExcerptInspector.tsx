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
      className={`whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-navy-950/90 p-3 text-xs leading-relaxed text-slate-200 ${
        isLogLike ? 'font-mono' : 'font-sans'
      }`}
    >
      {slices.hasHighlight ? (
        <>
          {slices.before}
          <mark className="rounded bg-amber-400/30 px-0.5 text-amber-100 ring-1 ring-amber-400/60">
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
      className="flex h-full flex-col border-l border-slate-800 bg-navy-850"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-teal-300">
            Evidence Excerpt Inspector
          </h2>
          <p className="text-[11px] text-slate-400">
            Verbatim source passages &amp; verified highlights
          </p>
        </div>

        {excerpts.length > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepCitation(-1)}
              aria-label="Previous citation excerpt"
              className="rounded border border-slate-700 bg-navy-900 p-1 text-slate-300 hover:border-teal-500/50 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-1 font-mono text-[11px] text-slate-400">
              {currentIdx >= 0 ? currentIdx + 1 : 1}/{excerpts.length}
            </span>
            <button
              type="button"
              onClick={() => stepCitation(1)}
              aria-label="Next citation excerpt"
              className="rounded border border-slate-700 bg-navy-900 p-1 text-slate-300 hover:border-teal-500/50 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {!selectedTurn || !selectedTurn.response ? (
          <div className="mt-8 rounded-xl border border-slate-800 bg-navy-900/50 p-5 text-center">
            <BookOpen className="mx-auto h-7 w-7 text-slate-500" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-slate-300">No citation selected</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Ask a question and click any inline <span className="font-mono text-teal-300">[1]</span>{' '}
              citation pill to inspect the exact verbatim source excerpt here.
            </p>
          </div>
        ) : isAbstained || excerpts.length === 0 ? (
          <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-950/20 p-5 text-center">
            <Ban className="mx-auto h-7 w-7 text-amber-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-amber-200">
              No supporting evidence excerpts
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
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
                    ? 'border-amber-400 bg-navy-800 ring-1 ring-amber-400/40'
                    : 'border-slate-800 bg-navy-800/60 hover:border-slate-700'
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`inline-flex shrink-0 items-center justify-center rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                        isActive
                          ? 'bg-amber-400 text-navy-950'
                          : 'bg-teal-500/20 text-teal-300 border border-teal-500/35'
                      }`}
                    >
                      [{ex.citation_number}]
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white flex items-center gap-1" title={ex.filename}>
                        <FileText className="h-3.5 w-3.5 shrink-0 text-teal-400" aria-hidden="true" />
                        <span className="truncate">{ex.filename}</span>
                      </p>
                      <p className="text-[11px] font-mono text-teal-300/90">{ex.location}</p>
                    </div>
                  </div>
                  {hasVerifiedHighlight && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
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
