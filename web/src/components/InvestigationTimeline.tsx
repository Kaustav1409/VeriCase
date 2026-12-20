import { useState } from 'react';
import { Clock, FileCheck2, MessageSquare, UploadCloud } from 'lucide-react';
import type { DocumentRecord, SessionTurn } from '../api/types';
import { formatTimestamp } from '../utils/format';

interface TimelineEntry {
  id: string;
  kind: 'upload' | 'indexed' | 'inquiry';
  timestampLabel: string;
  sortKey: number;
  title: string;
  subtitle: string;
  detail: string;
}

interface InvestigationTimelineProps {
  documents: DocumentRecord[];
  turns: SessionTurn[];
}

export function InvestigationTimeline({ documents, turns }: InvestigationTimelineProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const entries: TimelineEntry[] = [];

  for (const doc of documents) {
    const uploadMs = Date.parse(doc.uploaded_at) || 0;
    entries.push({
      id: `upload-${doc.document_id}`,
      kind: 'upload',
      timestampLabel: formatTimestamp(doc.uploaded_at),
      sortKey: uploadMs,
      title: `Evidence Uploaded: ${doc.filename}`,
      subtitle: `${doc.mime_type} · Status: ${doc.status}`,
      detail: `Document ID ${doc.document_id.slice(0, 8)} registered into isolated case storage.`,
    });

    if (doc.indexed_at) {
      const idxMs = Date.parse(doc.indexed_at) || uploadMs + 1;
      entries.push({
        id: `indexed-${doc.document_id}`,
        kind: 'indexed',
        timestampLabel: formatTimestamp(doc.indexed_at),
        sortKey: idxMs,
        title: `Indexed for Hybrid Search: ${doc.filename}`,
        subtitle: `${doc.segment_count} searchable segment${doc.segment_count === 1 ? '' : 's'}`,
        detail:
          doc.page_count !== null
            ? `Extracted ${doc.page_count} page(s) and stored vector + full-text representations.`
            : 'Extracted text segments and stored vector + full-text representations.',
      });
    }
  }

  turns.forEach((turn, idx) => {
    const citedLocations =
      turn.response?.excerpts.map((e) => `${e.filename} (${e.location})`).join(' · ') ?? '';
    entries.push({
      id: `turn-${turn.id}`,
      kind: 'inquiry',
      timestampLabel: `Session · ${turn.createdAt}`,
      sortKey: Date.now() + idx,
      title: `Inquiry: ${turn.question}`,
      subtitle: turn.response
        ? `Result: ${turn.response.status} · ${turn.response.citations.length} citation(s)`
        : `Error: ${turn.error?.error_id ?? 'ERR-UNKNOWN'}`,
      detail: citedLocations
        ? `Cited passages: ${citedLocations}`
        : turn.response?.answer_text ?? turn.error?.message ?? '',
    });
  });

  entries.sort((a, b) => a.sortKey - b.sortKey);

  return (
    <section
      aria-label="Investigation Timeline"
      className="h-full overflow-y-auto forensic-backdrop px-4 py-6 sm:px-8"
    >
      <div className="mx-auto max-w-4xl space-y-6 animate-fade-up">
        <div className="border-b border-ash-700 pb-4">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-clue-400">
            Recorded Case Activity
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold text-ivory">
            Investigation Timeline
          </h2>
          <p className="mt-1 text-xs text-muted">
            Chronological log of verified document ingestion timestamps and session inquiries.
            VeriCase never fabricates incident timelines outside recorded data.
          </p>
        </div>

        {entries.length === 0 ? (
          <div className="rounded-2xl border border-ash-700 bg-obsidian-900 p-10 text-center">
            <Clock className="mx-auto h-7 w-7 text-muted" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-ivory">No recorded events yet</p>
            <p className="mt-1 text-xs text-muted">
              Upload evidence files or submit an interrogation query to populate the timeline.
            </p>
          </div>
        ) : (
          <ol className="relative space-y-4 border-l border-ash-700 pl-6">
            {entries.map((entry) => {
              const isSelected = selectedId === entry.id;
              return (
                <li key={entry.id} className="relative">
                  <span
                    className={`absolute -left-[31px] top-4 flex h-4 w-4 items-center justify-center rounded-full border-2 ${
                      isSelected
                        ? 'border-crimson-500 bg-crimson-600'
                        : entry.kind === 'indexed'
                          ? 'border-verified bg-obsidian-950'
                          : entry.kind === 'inquiry'
                            ? 'border-clue-400 bg-obsidian-950'
                            : 'border-ash-500 bg-obsidian-950'
                    }`}
                    aria-hidden="true"
                  />

                  <button
                    type="button"
                    onClick={() => setSelectedId(isSelected ? null : entry.id)}
                    className={`w-full rounded-xl border p-4 text-left transition-all focus:outline-none focus:ring-2 focus:ring-crimson-500 ${
                      isSelected
                        ? 'border-crimson-600/70 bg-obsidian-800 shadow-dossier'
                        : 'border-ash-700/80 bg-obsidian-900/90 hover:border-ash-600'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-clue-300">
                        {entry.kind === 'upload' ? (
                          <UploadCloud className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                        ) : entry.kind === 'indexed' ? (
                          <FileCheck2 className="h-3.5 w-3.5 text-verified" aria-hidden="true" />
                        ) : (
                          <MessageSquare className="h-3.5 w-3.5 text-crimson-400" aria-hidden="true" />
                        )}
                        {entry.timestampLabel}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-muted">
                        {entry.subtitle}
                      </span>
                    </div>

                    <p className="mt-1.5 text-sm font-semibold text-ivory">{entry.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{entry.detail}</p>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
