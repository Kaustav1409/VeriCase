import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md animate-fade-up rounded-xl border border-ash-700 bg-obsidian-800 p-5 shadow-dossier">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-crimson-600/40 bg-crimson-950/70 text-crimson-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id="confirm-dialog-title" className="font-display text-base font-bold text-ivory">
              {title}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-ash-700 pt-4">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-ash-700 bg-obsidian-900 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-ink transition-colors hover:bg-obsidian-700 focus:outline-none focus:ring-2 focus:ring-crimson-500"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-crimson-600 px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-ivory transition-colors hover:bg-crimson-500 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-crimson-400"
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
