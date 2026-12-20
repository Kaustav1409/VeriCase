import { useState, type FormEvent } from 'react';
import { FolderPlus, X } from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { CaseRecord } from '../api/types';

interface CreateCaseModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (created: CaseRecord) => void;
}

export function CreateCaseModal({ open, onClose, onCreated }: CreateCaseModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const trimmedTitle = title.trim();
  const titleValid = trimmedTitle.length >= 3 && trimmedTitle.length <= 120;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!titleValid) {
      setError('Case title must be between 3 and 120 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createCase(trimmedTitle, description.trim());
      setTitle('');
      setDescription('');
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create case.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-case-title"
    >
      <div className="w-full max-w-lg animate-fade-up rounded-xl border border-ash-700 bg-obsidian-800 p-6 shadow-dossier">
        <div className="mb-5 flex items-center justify-between border-b border-ash-700 pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-crimson-600/40 bg-crimson-950/70 text-crimson-400">
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-widest text-clue-400">
                New Dossier
              </p>
              <h2 id="create-case-title" className="font-display text-lg font-bold text-ivory">
                Create Investigation Case
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-muted transition-colors hover:bg-obsidian-700 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="case-title-input" className="text-xs font-semibold uppercase tracking-wider text-ink">
                Case Title <span className="text-crimson-400">*</span>
              </label>
              <span className="font-mono text-[11px] text-muted">{trimmedTitle.length} / 120</span>
            </div>
            <input
              id="case-title-input"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Case 042 — Meridian Lab After-Hours Access"
              className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 px-3 py-2.5 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="case-desc-input" className="text-xs font-semibold uppercase tracking-wider text-ink">
                Case Briefing <span className="font-normal normal-case text-muted">(optional)</span>
              </label>
              <span className="font-mono text-[11px] text-muted">{description.length} / 500</span>
            </div>
            <textarea
              id="case-desc-input"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief summary of the fictional investigation scope..."
              className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 px-3 py-2.5 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-crimson-600/50 bg-crimson-950/60 px-3 py-2 text-xs text-crimson-400"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-ash-700 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-ash-700 bg-obsidian-900 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-ink transition-colors hover:bg-obsidian-700 focus:outline-none focus:ring-2 focus:ring-crimson-500"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !titleValid}
              className="rounded-lg bg-crimson-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-ivory shadow-crimson-glow transition-colors hover:bg-crimson-500 disabled:cursor-not-allowed disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-crimson-400"
            >
              {submitting ? 'Creating...' : 'Create Case'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
