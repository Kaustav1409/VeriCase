import { ArrowLeft, BarChart3, CheckCircle2, ShieldAlert, Search } from 'lucide-react';

interface TopNavProps {
  activeCaseTitle?: string;
  indexedCount?: number;
  totalCount?: number;
  activeRoute?: 'dashboard' | 'case' | 'eval';
  onBackToCases?: () => void;
  onOpenEval?: () => void;
}

export function TopNav({
  activeCaseTitle,
  indexedCount = 0,
  totalCount = 0,
  activeRoute = 'dashboard',
  onBackToCases,
  onOpenEval,
}: TopNavProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-navy-950 px-4 py-2.5">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onBackToCases}
          className="flex items-center gap-2 rounded-md text-left focus:outline-none focus:ring-2 focus:ring-teal-400"
          aria-label="VeriCase Dashboard"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-500/15 border border-teal-500/40 text-teal-300">
            <Search className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-base font-bold tracking-tight text-white">VeriCase</span>
        </button>

        {activeCaseTitle && (
          <>
            <span className="text-slate-600" aria-hidden="true">/</span>
            {onBackToCases && (
              <button
                type="button"
                onClick={onBackToCases}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-navy-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Cases
              </button>
            )}
            <span
              className="truncate max-w-[220px] sm:max-w-xs text-sm font-semibold text-slate-100"
              title={activeCaseTitle}
            >
              {activeCaseTitle}
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-2.5 py-0.5 text-xs font-medium text-teal-300"
              aria-live="polite"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {indexedCount} / {totalCount} Indexed
            </span>
          </>
        )}

        {activeRoute === 'eval' && !activeCaseTitle && (
          <>
            <span className="text-slate-600" aria-hidden="true">/</span>
            {onBackToCases && (
              <button
                type="button"
                onClick={onBackToCases}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-navy-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Cases
              </button>
            )}
            <span className="text-sm font-semibold text-teal-300">Evaluation Scoreboard</span>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {onOpenEval && (
          <button
            type="button"
            onClick={onOpenEval}
            aria-current={activeRoute === 'eval' ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-teal-400 ${
              activeRoute === 'eval'
                ? 'border-teal-400/60 bg-teal-500/20 text-teal-200'
                : 'border-slate-700 bg-navy-800 text-slate-200 hover:border-teal-500/50 hover:text-white'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            /eval Scoreboard
          </button>
        )}

        <div className="flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-200">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>AI-assisted lookup — verify claims via source excerpts</span>
        </div>
      </div>
    </header>
  );
}
