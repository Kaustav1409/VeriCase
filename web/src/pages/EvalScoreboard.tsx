import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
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
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          COMPLETED
        </span>
      );
    case 'COMPLETED_WITH_ERRORS':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          COMPLETED WITH ERRORS
        </span>
      );
    case 'INCOMPLETE':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          INCOMPLETE
        </span>
      );
    case 'FAILED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-xs font-bold text-rose-200">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          FAILED
        </span>
      );
  }
}

function ActualStatusBadge({ status }: { status: EvalActualStatus }) {
  const styles: Record<EvalActualStatus, string> = {
    ANSWERED: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
    PARTIAL: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
    CONFLICTING: 'border-orange-500/40 bg-orange-500/15 text-orange-200',
    ABSTAINED: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
    ERROR: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-bold tracking-wide ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function PassFailBadge({ outcome }: { outcome: EvalQuestionOutcome }) {
  if (outcome.actual_status === 'ERROR') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/20 px-2 py-0.5 text-xs font-bold text-rose-200">
        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
        ERROR
      </span>
    );
  }
  if (outcome.passed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        PASS
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-xs font-bold text-rose-200">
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
    },
    {
      label: 'Abstention Accuracy',
      value: formatPercent(metrics?.abstention_accuracy),
      sub: 'Target ≥ 95%',
    },
    {
      label: 'False-Abstention Rate',
      value: formatPercent(metrics?.false_abstention_rate),
      sub: 'Target ≤ 10%',
    },
    {
      label: 'Citation Validity',
      value: formatPercent(metrics?.citation_validity),
      sub: 'Target 100%',
    },
    {
      label: 'Recall@K',
      value: formatPercent(metrics?.recall_at_k),
      sub: 'From retrieved candidates',
    },
    {
      label: 'Median Latency',
      value: formatLatency(metrics?.median_latency_ms),
      sub: summary ? `Total ${formatDuration(summary.duration_ms)}` : 'Per-question median',
    },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-navy-900">
      <TopNav
        activeRoute="eval"
        onBackToCases={onBackToCases}
        onOpenEval={() => undefined}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {/* Header & Run Controls */}
        <section
          aria-label="Evaluation Run Controls"
          className="rounded-2xl border border-slate-800 bg-navy-850 p-5"
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-teal-400">
                FR-22 · Live Benchmark Scoreboard
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
                Case 042 Forensic Evaluation
              </h1>
              <p className="mt-1 text-sm text-slate-400">
                Executes EVAL-01 through EVAL-12 sequentially against indexed evidence using the
                strict four-part pass rule and persists verified results.
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1 sm:flex-none">
                <label
                  htmlFor="eval-case-select"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Target Case
                </label>
                <select
                  id="eval-case-select"
                  value={selectedCaseId}
                  onChange={(e) => setSelectedCaseId(e.target.value)}
                  disabled={runningEval}
                  className="w-full rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-400/50 disabled:opacity-60"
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
                className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-sm font-bold text-navy-950 hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-300"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-teal-500/50 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
                >
                  Open Case 042 Workspace
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Current Run State Indicator */}
          <div
            aria-live="polite"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-400">State:</span>
              {runningEval ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 font-semibold text-sky-200">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Live Evaluation In Progress (EVAL-01 → EVAL-12)
                </span>
              ) : activeRun ? (
                <>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                      activeRunSource === 'historical'
                        ? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
                        : 'border-teal-500/40 bg-teal-500/15 text-teal-200'
                    }`}
                  >
                    {activeRunSource === 'historical' ? 'Viewing Historical Run' : 'Viewing Latest Run'}
                  </span>
                  <RunStatusBadge status={activeRun.summary.status} />
                </>
              ) : (
                <span className="text-slate-400">Ready — no evaluation run selected yet</span>
              )}
            </div>

            {summary && (
              <div className="text-slate-400 font-mono">
                Run {summary.run_id.slice(0, 8)} · {summary.models.llm_model} ·{' '}
                {summary.models.embedding_model}
              </div>
            )}
          </div>

          {/* Actionable Run Error Banner (409 / 400 / 404 / 503 / 500) */}
          {runError && (
            <div
              role="alert"
              className={`mt-4 rounded-xl border p-4 text-sm ${
                runError.status === 409
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-100'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {runError.status === 409 ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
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
                  <p className="mt-0.5 text-xs opacity-90">{runError.message}</p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* KPI Cards */}
        <section aria-label="Evaluation Summary Metrics" className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {kpiCards.map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-slate-800 bg-navy-800 p-4"
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {card.label}
              </p>
              <p className="mt-2 text-2xl font-bold text-white font-mono">{card.value}</p>
              <p className="mt-1 text-xs text-slate-400">{card.sub}</p>
            </div>
          ))}
        </section>

        {/* Main Content Grid: Question Results + Run History */}
        <div className="mt-6 grid gap-6 xl:grid-cols-12">
          {/* Question Results (Left / Main 8 cols on xl) */}
          <section
            aria-label="Benchmark Question Results"
            className="xl:col-span-8 rounded-2xl border border-slate-800 bg-navy-850 overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-white">
                  Benchmark Questions (EVAL-01 – EVAL-12)
                </h2>
                {activeRun && (
                  <p className="text-xs text-slate-400 mt-0.5">
                    {activeRun.summary.case_title} · Completed{' '}
                    {formatTimestamp(activeRun.summary.completed_at)}
                  </p>
                )}
              </div>
              {detailLoading && (
                <span className="inline-flex items-center gap-1.5 text-xs text-teal-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Loading run...
                </span>
              )}
            </div>

            {detailError && (
              <div role="alert" className="m-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {detailError}
              </div>
            )}

            {initialLoading ? (
              <div className="p-6 space-y-3" aria-busy="true">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-12 animate-pulse rounded-lg bg-navy-800" />
                ))}
              </div>
            ) : !activeRun ? (
              <div className="p-10 text-center">
                <p className="text-sm font-semibold text-slate-200">
                  No persisted evaluation runs yet
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Load Demo Case 042 on the Dashboard, wait for all 6 files to index, then click{' '}
                  <strong className="text-teal-300">Run Evaluation</strong>.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table (lg+) */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-navy-900/70 text-[11px] uppercase tracking-wider text-slate-400">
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
                    <tbody className="divide-y divide-slate-800/80">
                      {activeRun.results.map((item) => {
                        const failInfo = buildFailureSummary(item);
                        return (
                          <tr key={item.eval_id} className="hover:bg-navy-800/40 align-top">
                            <td className="px-4 py-3 font-mono font-bold text-teal-300 whitespace-nowrap">
                              {item.eval_id}
                            </td>
                            <td className="px-4 py-3 max-w-md">
                              <p className="text-slate-100 leading-snug">{item.question}</p>
                              <p className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">
                                {formatCategory(item.category)}
                              </p>
                              {failInfo && (
                                <p className="mt-1.5 rounded bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 border border-rose-500/25">
                                  {failInfo}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <ActualStatusBadge status={item.expected_status} />
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <ActualStatusBadge status={item.actual_status} />
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <PassFailBadge outcome={item} />
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  item.citations_valid ? 'text-emerald-300' : 'text-rose-300'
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
                            <td className="px-3 py-3 font-mono text-slate-200 whitespace-nowrap">
                              {formatPercent(item.recall_at_k)}
                            </td>
                            <td className="px-3 py-3 font-mono text-slate-300 whitespace-nowrap">
                              {formatLatency(item.latency_ms)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Tablet Card List (< lg) */}
                <div className="lg:hidden divide-y divide-slate-800">
                  {activeRun.results.map((item) => {
                    const failInfo = buildFailureSummary(item);
                    return (
                      <article key={item.eval_id} className="p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-teal-300">
                              {item.eval_id}
                            </span>
                            <span className="text-[11px] uppercase tracking-wide text-slate-400">
                              {formatCategory(item.category)}
                            </span>
                          </div>
                          <PassFailBadge outcome={item} />
                        </div>

                        <p className="text-xs text-slate-100 leading-relaxed">{item.question}</p>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg bg-navy-900/70 p-2">
                            <span className="block text-[10px] uppercase text-slate-400 mb-1">
                              Expected
                            </span>
                            <ActualStatusBadge status={item.expected_status} />
                          </div>
                          <div className="rounded-lg bg-navy-900/70 p-2">
                            <span className="block text-[10px] uppercase text-slate-400 mb-1">
                              Actual
                            </span>
                            <ActualStatusBadge status={item.actual_status} />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              item.citations_valid ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {item.citations_valid ? 'Citations Valid' : 'Citations Invalid'} (
                            {item.citation_count})
                          </span>
                          <span className="font-mono">
                            Recall@K: {formatPercent(item.recall_at_k)}
                          </span>
                          <span className="font-mono">{formatLatency(item.latency_ms)}</span>
                        </div>

                        {failInfo && (
                          <p className="rounded bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200 border border-rose-500/25">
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
            className="xl:col-span-4 rounded-2xl border border-slate-800 bg-navy-850 overflow-hidden h-fit"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-teal-400" aria-hidden="true" />
                <h2 className="text-sm font-bold text-white">Saved Run History</h2>
              </div>
              <button
                type="button"
                onClick={() => void refreshHistory()}
                aria-label="Refresh run history"
                className="rounded-md p-1.5 text-slate-400 hover:bg-navy-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-400"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {historyError && (
              <div role="alert" className="m-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <p>{historyError}</p>
                <button
                  type="button"
                  onClick={() => void refreshHistory()}
                  className="mt-2 rounded border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
                >
                  Retry
                </button>
              </div>
            )}

            {initialLoading ? (
              <div className="p-4 space-y-2.5" aria-busy="true">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-20 animate-pulse rounded-xl bg-navy-800" />
                ))}
              </div>
            ) : runs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No saved evaluation runs found.
              </div>
            ) : (
              <ul className="divide-y divide-slate-800 max-h-[680px] overflow-y-auto">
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
                        className={`w-full text-left px-4 py-3.5 transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-teal-400 ${
                          isSelected
                            ? 'bg-teal-500/15 border-l-2 border-teal-400'
                            : 'hover:bg-navy-800/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-slate-200">
                            {run.run_id.slice(0, 8)}
                          </span>
                          <RunStatusBadge status={run.summary.status} />
                        </div>
                        <p className="mt-1 truncate text-xs font-medium text-slate-300">
                          {run.summary.case_title}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="font-semibold text-teal-300">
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
