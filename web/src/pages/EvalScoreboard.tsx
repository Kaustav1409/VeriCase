import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  History,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  XCircle,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type {
  CaseRecord,
  EvalActualStatus,
  EvalQuestionOutcome,
  EvalRunDetail,
  EvalRunListItem,
  EvalRunStatus,
} from '../api/types';
import { NoirAtmosphere } from '../components/NoirAtmosphere';
import { TopNav } from '../components/TopNav';
import { formatTimestamp } from '../utils/format';

const SAMPLE_CASE_TITLE = 'Case 042 — Meridian Lab After-Hours Access';

interface EvalScoreboardProps {
  onBackToCases: () => void;
  onOpenCase: (caseId: string) => void;
}

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'N/A';
  }
  return `${(value * 100).toFixed(1)}%`;
}

function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) {
    return 'N/A';
  }
  return `${Math.round(ms)} ms`;
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) {
    return 'N/A';
  }
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatCategory(category: string): string {
  return category.replace(/_/g, ' ');
}

function RunStatusBadge({ status }: { status: EvalRunStatus }) {
  switch (status) {
    case 'COMPLETED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-verified/40 bg-verified/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-verified">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          COMPLETED
        </span>
      );
    case 'COMPLETED_WITH_ERRORS':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-clue-400/45 bg-clue-400/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-clue-300">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          COMPLETED WITH ERRORS
        </span>
      );
    case 'INCOMPLETE':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-clue-400/45 bg-clue-400/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-clue-300">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          INCOMPLETE
        </span>
      );
    case 'FAILED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-crimson-600/50 bg-crimson-950/80 px-2.5 py-0.5 font-mono text-[11px] font-bold text-crimson-400">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          FAILED
        </span>
      );
  }
}

function ActualStatusBadge({ status }: { status: EvalActualStatus }) {
  const styles: Record<EvalActualStatus, string> = {
    ANSWERED: 'border-verified/40 bg-verified/15 text-verified',
    PARTIAL: 'border-clue-400/45 bg-clue-400/15 text-clue-300',
    CONFLICTING: 'border-crimson-500/50 bg-crimson-950/60 text-clue-300',
    ABSTAINED: 'border-ash-600 bg-obsidian-950 text-ivory',
    ERROR: 'border-crimson-600/50 bg-crimson-950/80 text-crimson-400',
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function PassFailBadge({ outcome }: { outcome: EvalQuestionOutcome }) {
  if (outcome.actual_status === 'ERROR') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-crimson-600/50 bg-crimson-950/80 px-2 py-0.5 font-mono text-[11px] font-bold text-crimson-400">
        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
        ERROR
      </span>
    );
  }
  if (outcome.passed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-verified/40 bg-verified/15 px-2 py-0.5 font-mono text-[11px] font-bold text-verified">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        PASS
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-crimson-600/50 bg-crimson-950/70 px-2 py-0.5 font-mono text-[11px] font-bold text-crimson-400">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      FAIL
    </span>
  );
}

function buildFailureSummary(outcome: EvalQuestionOutcome): string | null {
  const parts: string[] = [];
  if (outcome.error_id || outcome.error_message) {
    parts.push(
      `${outcome.error_id ? `[${outcome.error_id}] ` : ''}${outcome.error_message ?? 'Query failed'}`,
    );
  }
  if (!outcome.status_matched && outcome.actual_status !== 'ERROR') {
    parts.push(`Expected ${outcome.expected_status}, got ${outcome.actual_status}`);
  }
  if (outcome.missing_docs.length > 0) {
    parts.push(`Missing docs: ${outcome.missing_docs.join(', ')}`);
  }
  if (outcome.missing_substrings.length > 0) {
    parts.push(`Missing terms: ${outcome.missing_substrings.join(', ')}`);
  }
  if (!outcome.citations_valid && !outcome.error_id) {
    parts.push('Citation validation failed');
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function EvalScoreboard({ onBackToCases, onOpenCase }: EvalScoreboardProps) {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [runs, setRuns] = useState<EvalRunListItem[]>([]);
  const [activeRun, setActiveRun] = useState<EvalRunDetail | null>(null);
  const [activeRunSource, setActiveRunSource] = useState<'none' | 'latest' | 'historical'>('none');
  const [expandedEvalId, setExpandedEvalId] = useState<string | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [runningEval, setRunningEval] = useState(false);
  const [runError, setRunError] = useState<{
    status: number;
    error_id: string;
    message: string;
  } | null>(null);

  const detailReqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadRunDetail = useCallback(
    async (runId: string, source: 'latest' | 'historical') => {
      const reqId = ++detailReqIdRef.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const detail = await api.getEvalRun(runId);
        if (!mountedRef.current || detailReqIdRef.current !== reqId) return;
        setActiveRun(detail);
        setActiveRunSource(source);
        setExpandedEvalId(null);
      } catch (err) {
        if (!mountedRef.current || detailReqIdRef.current !== reqId) return;
        setDetailError(
          err instanceof ApiClientError
            ? `${err.errorId}: ${err.message}`
            : 'Unable to load evaluation run details.',
        );
      } finally {
        if (mountedRef.current && detailReqIdRef.current === reqId) {
          setDetailLoading(false);
        }
      }
    },
    [],
  );

  const loadInitialData = useCallback(async () => {
    setInitialLoading(true);
    setHistoryError(null);

    const [casesOutcome, runsOutcome] = await Promise.allSettled([
      api.listCases(),
      api.listEvalRuns(),
    ]);

    if (!mountedRef.current) return;

    if (casesOutcome.status === 'fulfilled') {
      const list = casesOutcome.value;
      setCases(list);
      const sample = list.find((c) => c.title === SAMPLE_CASE_TITLE);
      setSelectedCaseId((prev) => prev || sample?.case_id || list[0]?.case_id || '');
    }

    if (runsOutcome.status === 'fulfilled') {
      const list = runsOutcome.value;
      setRuns(list);
      if (list.length > 0) {
        void loadRunDetail(list[0].run_id, 'latest');
      }
    } else {
      const err = runsOutcome.reason;
      setHistoryError(
        err instanceof ApiClientError
          ? `${err.errorId}: ${err.message}`
          : 'Unable to load saved evaluation runs.',
      );
    }

    setInitialLoading(false);
  }, [loadRunDetail]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  async function refreshHistory() {
    setHistoryError(null);
    try {
      const list = await api.listEvalRuns();
      if (mountedRef.current) setRuns(list);
    } catch (err) {
      if (mountedRef.current) {
        setHistoryError(
          err instanceof ApiClientError
            ? `${err.errorId}: ${err.message}`
            : 'Unable to refresh evaluation run history.',
        );
      }
    }
  }

  async function handleRunEvaluation() {
    if (runningEval) return;
    setRunningEval(true);
    setRunError(null);
    setDetailError(null);

    try {
      const result = await api.runEvaluation(selectedCaseId || undefined);
      if (!mountedRef.current) return;
      detailReqIdRef.current += 1;
      setActiveRun(result);
      setActiveRunSource('latest');
      setExpandedEvalId(null);
      await refreshHistory();
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiClientError) {
        setRunError({
          status: err.status,
          error_id: err.errorId,
          message: err.message,
        });
      } else {
        setRunError({
          status: 0,
          error_id: 'ERR-UNKNOWN',
          message: 'Evaluation run failed unexpectedly. Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) setRunningEval(false);
    }
  }

  const selectedCase = cases.find((c) => c.case_id === selectedCaseId) ?? null;
  const workspaceTargetCaseId = selectedCase?.case_id ?? activeRun?.summary.case_id ?? null;

  const summary = activeRun?.summary ?? null;
  const metrics = summary?.metrics ?? null;

  const kpiCards = [
    {
      label: 'Passed / Total',
      value: summary ? `${summary.passed_count} / ${summary.total_questions}` : 'N/A',
      sub: summary
        ? summary.error_count > 0
          ? `${summary.error_count} errored · ${summary.failed_count} failed`
          : `${summary.failed_count} failed`
        : 'No run selected',
      accent:
        summary && summary.passed_count === summary.total_questions
          ? 'text-verified'
          : summary && summary.passed_count === 0
            ? 'text-crimson-400'
            : 'text-ivory',
    },
    {
      label: 'Abstention Accuracy',
      value: formatPercent(metrics?.abstention_accuracy),
      sub: 'Target ≥ 95%',
      accent:
        metrics?.abstention_accuracy !== null &&
        metrics?.abstention_accuracy !== undefined &&
        metrics.abstention_accuracy >= 0.95
          ? 'text-verified'
          : 'text-ivory',
    },
    {
      label: 'False-Abstention Rate',
      value: formatPercent(metrics?.false_abstention_rate),
      sub: 'Target ≤ 10%',
      accent:
        metrics?.false_abstention_rate !== null &&
        metrics?.false_abstention_rate !== undefined &&
        metrics.false_abstention_rate <= 0.1
          ? 'text-verified'
          : 'text-ivory',
    },
    {
      label: 'Citation Validity',
      value: formatPercent(metrics?.citation_validity),
      sub: 'Target 100%',
      accent:
        metrics?.citation_validity === 1 ? 'text-verified' : 'text-ivory',
    },
    {
      label: 'Recall@K',
      value: formatPercent(metrics?.recall_at_k),
      sub: 'From retrieved candidates',
      accent:
        metrics?.recall_at_k !== null &&
        metrics?.recall_at_k !== undefined &&
        metrics.recall_at_k >= 0.85
          ? 'text-verified'
          : 'text-ivory',
    },
    {
      label: 'Median Latency',
      value: formatLatency(metrics?.median_latency_ms),
      sub: summary ? `Total ${formatDuration(summary.duration_ms)}` : 'Per-question median',
      accent: 'text-clue-300',
    },
  ];

  return (
    <div className="relative flex min-h-screen flex-col forensic-backdrop">
      <NoirAtmosphere />

      <TopNav
        activeRoute="eval"
        onBackToCases={onBackToCases}
        onOpenEval={() => undefined}
      />

      <main className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {/* Header & Run Controls */}
        <section
          aria-label="Evaluation Run Controls"
          className="relative overflow-hidden rounded-2xl border border-ash-700 bg-obsidian-900/95 p-5 shadow-dossier sm:p-6"
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-crimson-600 via-clue-400/70 to-transparent" />

          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-clue-400">
                FR-22 · Live Benchmark Scoreboard
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ivory sm:text-3xl">
                Case 042 Forensic Evaluation
              </h1>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted sm:text-sm">
                Executes EVAL-01 through EVAL-12 sequentially against indexed evidence using the
                strict four-part pass rule and persists verified results.
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1 sm:flex-none">
                <label
                  htmlFor="eval-case-select"
                  className="mb-1 block font-mono text-[10px] font-semibold uppercase tracking-wider text-muted"
                >
                  Target Case
                </label>
                <select
                  id="eval-case-select"
                  value={selectedCaseId}
                  onChange={(e) => setSelectedCaseId(e.target.value)}
                  disabled={runningEval}
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 px-3 py-2 text-xs text-white focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                >
                  {cases.length === 0 ? (
                    <option value="">Default: Case 042 Sample</option>
                  ) : (
                    cases.map((c) => (
                      <option key={c.case_id} value={c.case_id}>
                        {c.title} ({c.indexed_count ?? 0}/{c.document_count ?? 0} indexed)
                      </option>
                    ))
                  )}
                </select>
              </div>

              <button
                type="button"
                onClick={() => void handleRunEvaluation()}
                disabled={runningEval}
                aria-busy={runningEval}
                className="razor-btn cyber-cut-sm inline-flex items-center gap-2 bg-crimson-600 px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.14em] text-ivory shadow-crimson-glow transition-colors hover:bg-crimson-500 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-crimson-400"
              >
                {runningEval ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                {runningEval ? 'Running Evaluation...' : 'Run Evaluation'}
              </button>

              {workspaceTargetCaseId && (
                <button
                  type="button"
                  onClick={() => onOpenCase(workspaceTargetCaseId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ash-700 bg-obsidian-800 px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-clue-400/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-clue-400"
                >
                  Open Case 042 Workspace
                  <ArrowUpRight className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Current Run State Indicator */}
          <div
            aria-live="polite"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ash-700/80 pt-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
                State:
              </span>
              {runningEval ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-clue-400/45 bg-clue-400/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-clue-300">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Live Evaluation In Progress (EVAL-01 → EVAL-12)
                </span>
              ) : activeRun ? (
                <>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      activeRunSource === 'historical'
                        ? 'border-clue-400/40 bg-clue-400/10 text-clue-300'
                        : 'border-verified/40 bg-verified/10 text-verified'
                    }`}
                  >
                    {activeRunSource === 'historical' ? 'Viewing Historical Run' : 'Viewing Latest Run'}
                  </span>
                  <RunStatusBadge status={activeRun.summary.status} />
                </>
              ) : (
                <span className="text-muted">Ready — no evaluation run selected yet</span>
              )}
            </div>

            {summary && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-ash-700 bg-obsidian-950 px-3 py-1 font-mono text-[11px] text-muted">
                <Cpu className="h-3 w-3 text-clue-400" aria-hidden="true" />
                <span>Run {summary.run_id.slice(0, 8)}</span>
                <span className="text-ash-600">·</span>
                <span className="text-ink">{summary.models.llm_model}</span>
                <span className="text-ash-600">·</span>
                <span>{summary.models.embedding_model}</span>
              </div>
            )}
          </div>

          {/* Actionable Run Error Banner (409 / 400 / 404 / 503 / 500) */}
          {runError && (
            <div
              role="alert"
              className={`mt-4 rounded-xl border p-4 text-sm ${
                runError.status === 409
                  ? 'border-clue-400/50 bg-clue-400/10 text-ivory'
                  : 'border-crimson-600/50 bg-crimson-950/60 text-ivory'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {runError.status === 409 ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clue-400" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
                )}
                <div>
                  <p className="font-bold">
                    {runError.status === 409
                      ? `Evaluation Already Running (${runError.error_id})`
                      : runError.status === 400
                        ? `Case Not Ready for Evaluation (${runError.error_id})`
                        : runError.status === 404
                          ? `Target Case Not Found (${runError.error_id})`
                          : runError.status === 503
                            ? `Evaluation Lock or Service Unavailable (${runError.error_id})`
                            : runError.status === 500
                              ? `Evaluation Persistence Error (${runError.error_id})`
                              : `Evaluation Error (${runError.error_id})`}
                  </p>
                  <p className="mt-0.5 text-xs text-ink/85">{runError.message}</p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* KPI Cards */}
        <section
          aria-label="Evaluation Summary Metrics"
          className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          {kpiCards.map((card) => (
            <div
              key={card.label}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
                e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
              }}
              className="dossier-card cyber-cut-sm border border-ash-700 bg-obsidian-900/90 p-4 shadow-dossier backdrop-blur-md hover:border-crimson-500/75 hover:shadow-crimson-glow"
            >
              <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-muted">
                {card.label}
              </p>
              <p className={`mt-2 font-mono text-2xl font-bold ${card.accent}`}>{card.value}</p>
              <p className="mt-1 text-[11px] text-muted">{card.sub}</p>
            </div>
          ))}
        </section>

        {/* Main Content Grid: Question Results + Run History */}
        <div className="mt-6 grid gap-6 xl:grid-cols-12">
          {/* Question Results (Left / Main 8 cols on xl) */}
          <section
            aria-label="Benchmark Question Results"
            className="overflow-hidden rounded-2xl border border-ash-700 bg-obsidian-900 shadow-dossier xl:col-span-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ash-700 px-5 py-3.5">
              <div>
                <h2 className="font-mono text-xs font-bold uppercase tracking-[0.14em] text-ivory">
                  Benchmark Questions (EVAL-01 – EVAL-12)
                </h2>
                {activeRun && (
                  <p className="mt-0.5 text-xs text-muted">
                    {activeRun.summary.case_title} · Completed{' '}
                    {formatTimestamp(activeRun.summary.completed_at)} · Click any row to inspect answer
                  </p>
                )}
              </div>
              {detailLoading && (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-clue-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Loading run...
                </span>
              )}
            </div>

            {detailError && (
              <div
                role="alert"
                className="m-4 rounded-xl border border-crimson-600/50 bg-crimson-950/60 p-3 text-xs text-ivory"
              >
                {detailError}
              </div>
            )}

            {initialLoading ? (
              <div className="space-y-3 p-6" aria-busy="true">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-12 animate-pulse rounded-lg bg-obsidian-800" />
                ))}
              </div>
            ) : !activeRun ? (
              <div className="p-10 text-center">
                <p className="text-sm font-semibold text-ivory">
                  No persisted evaluation runs yet
                </p>
                <p className="mt-1 text-xs text-muted">
                  Load Demo Case 042 on the Dashboard, wait for all 6 files to index, then click{' '}
                  <strong className="text-clue-300">Run Evaluation</strong>.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table (lg+) */}
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-ash-700 bg-obsidian-950/80 font-mono text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-3">EVAL ID</th>
                        <th scope="col" className="px-4 py-3">Question / Category</th>
                        <th scope="col" className="px-3 py-3">Expected</th>
                        <th scope="col" className="px-3 py-3">Actual</th>
                        <th scope="col" className="px-3 py-3">Result</th>
                        <th scope="col" className="px-3 py-3">Citations</th>
                        <th scope="col" className="px-3 py-3">Recall@K</th>
                        <th scope="col" className="px-3 py-3">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ash-700/70">
                      {activeRun.results.map((item) => {
                        const failInfo = buildFailureSummary(item);
                        const isExpanded = expandedEvalId === item.eval_id;
                        return (
                          <Fragment key={item.eval_id}>
                            <tr
                              onClick={() =>
                                setExpandedEvalId(isExpanded ? null : item.eval_id)
                              }
                              className="cursor-pointer align-top transition-colors hover:bg-obsidian-800/70"
                            >
                              <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-clue-400">
                                <span className="inline-flex items-center gap-1">
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                                  )}
                                  {item.eval_id}
                                </span>
                              </td>
                              <td className="max-w-md px-4 py-3">
                                <p className="leading-snug text-ivory">{item.question}</p>
                                <p className="mt-1 font-mono text-[10px] uppercase tracking-wide text-muted">
                                  {formatCategory(item.category)}
                                </p>
                                {failInfo && (
                                  <p className="mt-1.5 rounded border border-crimson-600/40 bg-crimson-950/60 px-2 py-1 text-[11px] text-crimson-400">
                                    {failInfo}
                                  </p>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <ActualStatusBadge status={item.expected_status} />
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <ActualStatusBadge status={item.actual_status} />
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <PassFailBadge outcome={item} />
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <span
                                  className={`inline-flex items-center gap-1 font-mono font-semibold ${
                                    item.citations_valid ? 'text-verified' : 'text-crimson-400'
                                  }`}
                                >
                                  {item.citations_valid ? (
                                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <ShieldX className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                  {item.citations_valid ? 'Valid' : 'Invalid'} ({item.citation_count})
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 font-mono text-ink">
                                {formatPercent(item.recall_at_k)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 font-mono text-muted">
                                {formatLatency(item.latency_ms)}
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-obsidian-950/90">
                                <td colSpan={8} className="px-6 py-4">
                                  <div className="grid gap-3 md:grid-cols-2">
                                    <div className="space-y-1.5">
                                      <p className="font-mono text-[10px] uppercase tracking-wider text-clue-400">
                                        Model Answer
                                      </p>
                                      <p className="rounded-lg border border-ash-700 bg-obsidian-900 p-3 text-xs leading-relaxed text-ink">
                                        {item.answer_text ?? 'No answer text returned.'}
                                      </p>
                                      {item.uncertainty_notes && (
                                        <p className="text-[11px] text-clue-300">
                                          Uncertainty: {item.uncertainty_notes}
                                        </p>
                                      )}
                                    </div>
                                    <div className="space-y-2 font-mono text-[11px]">
                                      <div>
                                        <span className="text-muted">Expected Docs: </span>
                                        <span className="text-ivory">
                                          {item.expected_docs.length > 0
                                            ? item.expected_docs.join(', ')
                                            : 'None (abstention expected)'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-muted">Cited Docs: </span>
                                        <span className="text-verified">
                                          {item.cited_docs.length > 0
                                            ? item.cited_docs.join(', ')
                                            : 'None'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-muted">Retrieved Candidates: </span>
                                        <span className="text-ink">
                                          {item.retrieved_docs.length > 0
                                            ? item.retrieved_docs.join(', ')
                                            : 'None'}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Tablet Card List (< lg) */}
                <div className="divide-y divide-ash-700 lg:hidden">
                  {activeRun.results.map((item) => {
                    const failInfo = buildFailureSummary(item);
                    return (
                      <article key={item.eval_id} className="space-y-2.5 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-clue-400">
                              {item.eval_id}
                            </span>
                            <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
                              {formatCategory(item.category)}
                            </span>
                          </div>
                          <PassFailBadge outcome={item} />
                        </div>

                        <p className="text-xs leading-relaxed text-ivory">{item.question}</p>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg border border-ash-700/70 bg-obsidian-950 p-2">
                            <span className="mb-1 block font-mono text-[10px] uppercase text-muted">
                              Expected
                            </span>
                            <ActualStatusBadge status={item.expected_status} />
                          </div>
                          <div className="rounded-lg border border-ash-700/70 bg-obsidian-950 p-2">
                            <span className="mb-1 block font-mono text-[10px] uppercase text-muted">
                              Actual
                            </span>
                            <ActualStatusBadge status={item.actual_status} />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              item.citations_valid ? 'text-verified' : 'text-crimson-400'
                            }`}
                          >
                            {item.citations_valid ? 'Citations Valid' : 'Citations Invalid'} (
                            {item.citation_count})
                          </span>
                          <span>Recall@K: {formatPercent(item.recall_at_k)}</span>
                          <span>{formatLatency(item.latency_ms)}</span>
                        </div>

                        {failInfo && (
                          <p className="rounded border border-crimson-600/40 bg-crimson-950/60 px-2.5 py-1.5 text-[11px] text-crimson-400">
                            {failInfo}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* Saved Run History (Right 4 cols on xl) */}
          <aside
            aria-label="Evaluation Run History"
            className="h-fit overflow-hidden rounded-2xl border border-ash-700 bg-obsidian-900 shadow-dossier xl:col-span-4"
          >
            <div className="flex items-center justify-between border-b border-ash-700 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-clue-400" aria-hidden="true" />
                <h2 className="font-mono text-xs font-bold uppercase tracking-[0.14em] text-ivory">
                  Saved Run History
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void refreshHistory()}
                aria-label="Refresh run history"
                className="rounded-md p-1.5 text-muted hover:bg-obsidian-800 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {historyError && (
              <div
                role="alert"
                className="m-3 rounded-xl border border-crimson-600/50 bg-crimson-950/60 p-3 text-xs text-ivory"
              >
                <p>{historyError}</p>
                <button
                  type="button"
                  onClick={() => void refreshHistory()}
                  className="mt-2 rounded border border-crimson-500/50 bg-crimson-600/25 px-2.5 py-1 text-[11px] font-semibold text-ivory hover:bg-crimson-600/45"
                >
                  Retry
                </button>
              </div>
            )}

            {initialLoading ? (
              <div className="space-y-2.5 p-4" aria-busy="true">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-20 animate-pulse rounded-xl bg-obsidian-800" />
                ))}
              </div>
            ) : runs.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted">
                No saved evaluation runs found.
              </div>
            ) : (
              <ul className="max-h-[680px] divide-y divide-ash-700/80 overflow-y-auto">
                {runs.map((run, idx) => {
                  const isSelected = activeRun?.run_id === run.run_id;
                  return (
                    <li key={run.run_id}>
                      <button
                        type="button"
                        onClick={() =>
                          void loadRunDetail(run.run_id, idx === 0 ? 'latest' : 'historical')
                        }
                        aria-current={isSelected ? 'true' : undefined}
                        className={`w-full px-4 py-3.5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-crimson-500 ${
                          isSelected
                            ? 'border-l-2 border-crimson-500 bg-obsidian-800'
                            : 'hover:bg-obsidian-800/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-ivory">
                            {run.run_id.slice(0, 8)}
                          </span>
                          <RunStatusBadge status={run.summary.status} />
                        </div>
                        <p className="mt-1 truncate text-xs font-medium text-ink">
                          {run.summary.case_title}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted">
                          <span className="font-semibold text-verified">
                            {run.summary.passed_count} / {run.summary.total_questions} passed
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatDuration(run.summary.duration_ms)}
                          </span>
                          <span>{formatTimestamp(run.created_at)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
