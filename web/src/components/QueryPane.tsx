import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Loader2, Search, Send, Sparkles } from 'lucide-react';
import type { SessionTurn } from '../api/types';
import { AnswerCard } from './AnswerCard';

interface QueryPaneProps {
  indexedCount: number;
  turns: SessionTurn[];
  asking: boolean;
  selectedTurnId: string | null;
  selectedCitationNumber: number | null;
  onAsk: (question: string) => void;
  onSelectTurn: (turnId: string) => void;
  onSelectCitation: (turnId: string, citationNumber: number) => void;
}

export function QueryPane({
  indexedCount,
  turns,
  asking,
  selectedTurnId,
  selectedCitationNumber,
  onAsk,
  onSelectTurn,
  onSelectCitation,
}: QueryPaneProps) {
  const [input, setInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const disabledNoDocs = indexedCount === 0;
  const trimmed = input.trim();

  function submitQuestion() {
    if (disabledNoDocs || asking) return;
    if (trimmed.length < 3 || trimmed.length > 1000) {
      setValidationError('Question must be between 3 and 1,000 characters.');
      return;
    }
    setValidationError(null);
    const q = trimmed;
    setInput('');
    onAsk(q);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submitQuestion();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitQuestion();
    }
  }

  return (
    <section
      aria-label="Investigator Query and Answers"
      className="flex h-full flex-col bg-navy-900"
    >
      {/* Conversation Stream */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4" aria-live="polite">
        {turns.length === 0 && !asking ? (
          <div className="mx-auto mt-10 max-w-md rounded-xl border border-slate-800 bg-navy-850 p-6 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-teal-500/35 bg-teal-500/10 text-teal-300">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            {disabledNoDocs ? (
              <>
                <h3 className="mt-3 text-base font-bold text-white">
                  Upload Evidence to Begin Inquiry
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Upload at least one fictional case document (.pdf, .txt, .log, .md) in the
                  Evidence Explorer. Once indexed, ask natural-language questions across all files.
                </p>
              </>
            ) : (
              <>
                <h3 className="mt-3 text-base font-bold text-white">
                  {indexedCount} Evidence Document{indexedCount === 1 ? '' : 's'} Ready
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Ask about people, timestamps, badge IDs, events, or discrepancies. Every claim is
                  verified against retrieved excerpts, or VeriCase will explicitly abstain.
                </p>
              </>
            )}
          </div>
        ) : (
          turns.map((turn) => (
            <AnswerCard
              key={turn.id}
              turn={turn}
              isSelectedTurn={selectedTurnId === turn.id}
              selectedCitationNumber={selectedCitationNumber}
              retryDisabled={asking || disabledNoDocs}
              onSelectTurn={onSelectTurn}
              onSelectCitation={onSelectCitation}
              onRetryQuestion={(q) => {
                if (asking || disabledNoDocs) return;
                onAsk(q);
              }}
            />
          ))
        )}

        {asking && (
          <div
            role="status"
            className="rounded-xl border border-teal-500/35 bg-navy-800/80 p-4 text-xs text-teal-200"
          >
            <div className="flex items-center gap-2.5 font-semibold">
              <Loader2 className="h-4 w-4 animate-spin text-teal-400" aria-hidden="true" />
              <span>Searching hybrid evidence index &amp; verifying citations...</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Running vector + full-text retrieval, sufficiency checks, and server-side citation validation.
            </p>
          </div>
        )}
      </div>

      {/* Sticky Query Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-800 bg-navy-950/90 p-3.5"
      >
        {disabledNoDocs && (
          <p className="mb-2 text-xs text-amber-300">
            Upload and index at least one document before asking questions.
          </p>
        )}
        {validationError && (
          <p role="alert" className="mb-2 text-xs text-rose-300">
            {validationError}
          </p>
        )}
        <div className="flex items-end gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500"
              aria-hidden="true"
            />
            <textarea
              rows={2}
              maxLength={1000}
              disabled={disabledNoDocs || asking}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                disabledNoDocs
                  ? 'Waiting for indexed case documents...'
                  : 'Ask a natural-language question across case evidence... (Enter to ask)'
              }
              aria-label="Ask a question across case evidence"
              className="w-full resize-none rounded-lg border border-slate-700 bg-navy-900 py-2.5 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400 disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
          <button
            type="submit"
            disabled={disabledNoDocs || asking || trimmed.length < 3}
            className="inline-flex h-[62px] items-center gap-1.5 rounded-lg bg-teal-500 px-4 text-sm font-bold text-navy-950 hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-teal-300"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Ask
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
          <span>Shift+Enter for new line</span>
          <span>{trimmed.length} / 1,000</span>
        </div>
      </form>
    </section>
  );
}
