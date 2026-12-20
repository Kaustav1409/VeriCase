import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Crosshair,
  FolderKanban,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api/client';
import type { HealthResponse } from '../api/types';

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
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getHealth()
      .then((res) => {
        if (!cancelled) setHealth(res);
      })
      .catch(() => {
        // Gracefully degrade when health endpoint is unreachable or unmocked in isolated tests
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-ash-700/80 bg-obsidian-950/85 backdrop-blur-xl">
      {/* Animated crimson laser hairline */}
      <div className="relative h-[2px] w-full overflow-hidden bg-obsidian-900">
        <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-crimson-500 to-transparent animate-scanline" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToCases}
            className="group flex items-center gap-2.5 rounded-md text-left focus:outline-none focus:ring-2 focus:ring-crimson-500"
            aria-label="VeriCase Dashboard"
          >
            <span className="cyber-cut-sm flex h-9 w-9 items-center justify-center border border-crimson-500/60 bg-crimson-950/80 text-crimson-500 shadow-crimson-glow transition-all group-hover:scale-105 group-hover:bg-crimson-500 group-hover:text-ivory">
              <Crosshair className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="leading-none">
              <span className="font-display text-base font-bold uppercase tracking-[0.2em] text-ivory">
                VeriCase
              </span>
              <span className="ml-2 hidden sm:inline-block rounded border border-crimson-500/40 bg-crimson-950/50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-crimson-400">
                FOR06
              </span>
            </div>
          </button>

          {activeCaseTitle && (
            <>
              <span className="text-ash-600" aria-hidden="true">/</span>
              {onBackToCases && (
                <button
                  type="button"
                  onClick={onBackToCases}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-obsidian-800 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Cases
                </button>
              )}
              <span
                className="max-w-[200px] truncate text-sm font-semibold text-ivory sm:max-w-xs"
                title={activeCaseTitle}
              >
                {activeCaseTitle}
              </span>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-verified/40 bg-verified/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-verified"
                aria-live="polite"
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                {indexedCount} / {totalCount} Indexed
              </span>
            </>
          )}

          {activeRoute === 'eval' && !activeCaseTitle && (
            <>
              <span className="text-ash-600" aria-hidden="true">/</span>
              {onBackToCases && (
                <button
                  type="button"
                  onClick={onBackToCases}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-obsidian-800 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Cases
                </button>
              )}
              <span className="font-display text-sm font-semibold uppercase tracking-wider text-crimson-400">
                Evaluation Scoreboard
              </span>
            </>
          )}
        </div>

        <nav aria-label="Primary Navigation" className="flex flex-wrap items-center gap-2.5">
          {onBackToCases && (
            <button
              type="button"
              onClick={onBackToCases}
              aria-current={activeRoute === 'dashboard' ? 'page' : undefined}
              className={`relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.14em] transition-colors focus:outline-none focus:ring-2 focus:ring-crimson-500 ${
                activeRoute === 'dashboard'
                  ? 'text-ivory'
                  : 'text-muted hover:text-ivory'
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5 text-crimson-500" aria-hidden="true" />
              Command Room
              {activeRoute === 'dashboard' && (
                <span className="absolute inset-x-3 -bottom-[13px] h-[2px] bg-crimson-500 shadow-crimson-glow" />
              )}
            </button>
          )}

          {onOpenEval && (
            <button
              type="button"
              onClick={onOpenEval}
              aria-current={activeRoute === 'eval' ? 'page' : undefined}
              className={`razor-btn cyber-cut-sm inline-flex items-center gap-1.5 border px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-[0.12em] focus:outline-none focus:ring-2 focus:ring-crimson-500 ${
                activeRoute === 'eval'
                  ? 'border-crimson-500 bg-crimson-500 text-ivory shadow-crimson-glow'
                  : 'border-ash-700 bg-obsidian-900/90 text-ink hover:border-crimson-500/70 hover:text-ivory'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              /eval Scoreboard
            </button>
          )}

          {health && (
            <div
              title={`LLM: ${health.llm_model} · Embeddings: ${health.embedding_model}`}
              className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-ash-700 bg-obsidian-900/90 px-3 py-1 font-mono text-[11px] text-muted"
            >
              <Activity className="h-3 w-3 text-verified animate-pulse-soft" aria-hidden="true" />
              <span className="font-semibold text-verified">ONLINE</span>
              <span className="text-ash-600">·</span>
              <span className="max-w-[140px] truncate text-ink/85">{health.llm_model}</span>
            </div>
          )}

          <div className="hidden xl:flex items-center gap-1.5 rounded-full border border-clue-400/35 bg-clue-400/10 px-3 py-1 text-[11px] text-clue-300">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-clue-400" aria-hidden="true" />
            <span>AI-assisted lookup — verify claims via source excerpts</span>
          </div>
        </nav>
      </div>
    </header>
  );
}
