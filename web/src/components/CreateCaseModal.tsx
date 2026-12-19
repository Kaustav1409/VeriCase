import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-case-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-navy-800 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 id="create-case-title" className="text-lg font-bold text-white">
            Create Investigation Case
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-navy-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="case-title-input" className="text-sm font-medium text-slate-200">
                Case Title <span className="text-rose-400">*</span>
              </label>
              <span className="text-xs text-slate-400">{trimmedTitle.length} / 120</span>
            </div>
            <input
              id="case-title-input"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Case 042 — Meridian Lab After-Hours Access"
              className="w-full rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="case-desc-input" className="text-sm font-medium text-slate-200">
                Description <span className="text-slate-500">(optional)</span>
              </label>
              <span className="text-xs text-slate-400">{description.length} / 500</span>
            </div>
            <textarea
              id="case-desc-input"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief summary of the fictional case scope..."
              className="w-full rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-navy-700 focus:outline-none focus:ring-2 focus:ring-teal-400"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !titleValid}
              className="rounded-lg bg-teal-500 px-4 py-2 text-sm font-semibold text-navy-950 hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-teal-300"
            >
              {submitting ? 'Creating...' : 'Create Case'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
