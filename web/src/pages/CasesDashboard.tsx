import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Database,
  FileStack,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  Radar,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type {
  CaseRecord,
  DocumentRecord,
  LoadSampleResponse,
  UploadFileResult,
} from '../api/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCaseModal } from '../components/CreateCaseModal';
import { ForensicHeroStage } from '../components/ForensicHeroStage';
import { NoirAtmosphere } from '../components/NoirAtmosphere';
import { TopNav } from '../components/TopNav';
import { formatTimestamp } from '../utils/format';

interface CasesDashboardProps {
  onOpenCase: (caseId: string) => void;
  onOpenEval?: () => void;
}

const PROCESSING_STATUSES = new Set(['QUEUED', 'EXTRACTING', 'INDEXING']);
const CANONICAL_SAMPLE_TITLE = 'Case 042 — Meridian Lab After-Hours Access';

function hasActiveDocuments(docs: DocumentRecord[]): boolean {
  return docs.some((d) => PROCESSING_STATUSES.has(d.status));
}

function handleCardMouseMove(e: MouseEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

export function CasesDashboard({ onOpenCase, onOpenEval }: CasesDashboardProps) {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CaseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline Case Rename state (PATCH /cases/:id)
  const [renamingCaseId, setRenamingCaseId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  // Sample Case 042 loader state
  const [loadingSample, setLoadingSample] = useState(false);
  const [sampleResult, setSampleResult] = useState<LoadSampleResponse | null>(null);
  const [sampleDocs, setSampleDocs] = useState<DocumentRecord[]>([]);
  const [samplePollingActive, setSamplePollingActive] = useState(false);
  const [samplePollingError, setSamplePollingError] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<{
    error_id: string;
    message: string;
    results?: UploadFileResult[];
  } | null>(null);

  const samplePollRef = useRef<number | null>(null);
  const samplePollFailuresRef = useRef(0);
  const samplePollInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const dossiersRef = useRef<HTMLElement | null>(null);

  const stopSamplePolling = useCallback(() => {
    if (samplePollRef.current !== null) {
      window.clearInterval(samplePollRef.current);
      samplePollRef.current = null;
    }
    samplePollFailuresRef.current = 0;
    samplePollInFlightRef.current = false;
    if (mountedRef.current) {
      setSamplePollingActive(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopSamplePolling();
    };
  }, [stopSamplePolling]);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listCases();
      if (mountedRef.current) setCases(list);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof ApiClientError ? err.message : 'Unable to load cases.');
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const startSamplePolling = useCallback(
    (caseId: string) => {
      stopSamplePolling();
      setSamplePollingError(null);
      setSamplePollingActive(true);

      const pollOnce = async () => {
        if (samplePollInFlightRef.current || !mountedRef.current) return;
        samplePollInFlightRef.current = true;
        try {
          const latestDocs = await api.listDocuments(caseId);
          if (!mountedRef.current) return;
          samplePollFailuresRef.current = 0;
          setSamplePollingError(null);
          setSampleDocs(latestDocs);
          if (!hasActiveDocuments(latestDocs)) {
            stopSamplePolling();
            void loadCases();
          }
        } catch (err) {
          if (!mountedRef.current) return;
          if (err instanceof ApiClientError && err.status === 404) {
            stopSamplePolling();
            setSamplePollingError(
              'Demo Case 042 is no longer available (404). Reload the sample case to continue.',
            );
            return;
          }
          samplePollFailuresRef.current += 1;
          if (samplePollFailuresRef.current >= 5) {
            stopSamplePolling();
            const msg =
              err instanceof ApiClientError
                ? err.message
                : 'Unable to check Case 042 indexing status after multiple attempts.';
            setSamplePollingError(msg);
          }
        } finally {
          samplePollInFlightRef.current = false;
        }
      };

      samplePollRef.current = window.setInterval(() => {
        void pollOnce();
      }, 2000);
    },
    [loadCases, stopSamplePolling],
  );

  async function handleLoadSample() {
    if (loadingSample) return;
    setLoadingSample(true);
    setSampleError(null);
    setSamplePollingError(null);
    stopSamplePolling();

    try {
      const res = await api.loadSampleCase();
      if (!mountedRef.current) return;
      setSampleResult(res);
      setSampleDocs(res.documents);
      await loadCases();
      if (hasActiveDocuments(res.documents)) {
        startSamplePolling(res.case.case_id);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setSampleResult(null);
      setSampleDocs([]);
      if (err instanceof ApiClientError) {
        setSampleError({
          error_id: err.errorId,
          message: err.message,
          results: err.results,
        });
      } else {
        setSampleError({
          error_id: 'ERR-UNKNOWN',
          message: 'Unable to load Demo Case 042. Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) setLoadingSample(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteCase(deleteTarget.case_id);
      if (sampleResult?.case.case_id === deleteTarget.case_id) {
        stopSamplePolling();
        setSampleResult(null);
        setSampleDocs([]);
      }
      setDeleteTarget(null);
      await loadCases();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete case.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleSaveCaseRename(e: FormEvent, target: CaseRecord) {
    e.preventDefault();
    if (savingRename) return;
    const trimmed = renameDraft.trim();
    if (trimmed.length < 3 || trimmed.length > 120) {
      setRenameError('Case title must be between 3 and 120 characters.');
      return;
    }
    if (trimmed === target.title) {
      setRenamingCaseId(null);
      setRenameError(null);
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    try {
      const updated = await api.updateCase(target.case_id, { title: trimmed });
      if (!mountedRef.current) return;
      setCases((prev) =>
        prev.map((item) =>
          item.case_id === target.case_id
            ? { ...item, title: updated.title, updated_at: updated.updated_at }
            : item,
        ),
      );
      setRenamingCaseId(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setRenameError(
        err instanceof ApiClientError ? err.message : 'Could not rename case. Please try again.',
      );
    } finally {
      if (mountedRef.current) setSavingRename(false);
    }
  }

  function handleEnterInvestigation() {
    const primaryCase =
      cases.find((c) => c.title === CANONICAL_SAMPLE_TITLE) ?? cases[0] ?? null;
    if (primaryCase) {
      onOpenCase(primaryCase.case_id);
    } else {
      void handleLoadSample();
    }
  }

  function handleScrollToDossiers() {
    dossiersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const sampleIndexedCount = sampleDocs.filter((d) => d.status === 'INDEXED').length;
  const sampleFailedCount = sampleDocs.filter((d) => d.status === 'FAILED').length;
  const sampleProcessing = samplePollingActive && hasActiveDocuments(sampleDocs);
  const sampleRejectedItems =
    sampleResult?.results.filter((r) => r.status === 'REJECTED' || r.status === 'FAILED') ?? [];

  const totalIndexedDocs = cases.reduce((acc, c) => acc + (c.indexed_count ?? 0), 0);
  const totalUploadedDocs = cases.reduce((acc, c) => acc + (c.document_count ?? 0), 0);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredCases = normalizedSearch
    ? cases.filter(
        (c) =>
          c.title.toLowerCase().includes(normalizedSearch) ||
          c.case_id.toLowerCase().includes(normalizedSearch) ||
          c.description.toLowerCase().includes(normalizedSearch),
      )
    : cases;

  return (
    <div className="relative flex min-h-screen flex-col forensic-backdrop">
      {/* Blurred prowling suspect shadow, blade glint, fractured glass & cursor spotlight */}
      <NoirAtmosphere intense />

      <TopNav activeRoute="dashboard" onOpenEval={onOpenEval} />

      {/* Left Cyber-Noir Vertical HUD Rail (Desktop) */}
      <aside
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 left-0 z-20 hidden w-12 flex-col items-center justify-between border-r border-ash-700/40 bg-obsidian-950/40 py-24 backdrop-blur-sm xl:flex"
      >
        <div className="flex flex-col items-center gap-3">
          <span className="h-2 w-2 rounded-full bg-crimson-500 shadow-crimson-glow animate-pulse-soft" />
          <div className="h-16 w-[1px] bg-gradient-to-b from-crimson-500/70 to-transparent" />
        </div>
        <span className="[writing-mode:vertical-rl] rotate-180 font-mono text-[10px] uppercase tracking-[0.28em] text-muted">
          FOR06 // EVIDENCE UNIT
        </span>
        <div className="flex flex-col items-center gap-2">
          <span className="[writing-mode:vertical-rl] rotate-180 font-mono text-[9px] uppercase tracking-[0.22em] text-crimson-400">
            SCROLL DOWN
          </span>
          <ArrowDown className="h-3.5 w-3.5 text-crimson-500 animate-bounce" />
        </div>
      </aside>

      <main className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 pb-20 pt-6 sm:px-6 xl:pl-16">
        {/* FULL-BLEED CYBER-NOIR HERO STAGE */}
        <section
          aria-label="Investigation Command Room"
          className="animate-shatter-reveal relative overflow-hidden rounded-2xl border border-ash-700/50 bg-obsidian-950/75 px-5 pb-7 pt-8 shadow-dossier backdrop-blur-md sm:px-10 sm:pt-10"
        >
          {/* Ambient crimson & violet volumetric rim lighting */}
          <div
            className="pointer-events-none absolute left-1/2 top-1/3 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-crimson-500/20 blur-[96px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute right-8 top-10 h-56 w-56 rounded-full bg-clue-400/10 blur-[80px]"
            aria-hidden="true"
          />

          {/* Top Micro-Metadata Row */}
          <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-muted">
            <span className="inline-flex items-center gap-2 text-crimson-400">
              <span className="h-1.5 w-1.5 rounded-full bg-crimson-500 animate-pulse-soft" />
              ENTER THE EVIDENCE CHAMBER
            </span>
            <span className="hidden sm:inline-flex items-center gap-2">
              WHERE EVIDENCE MEETS VERIFICATION
              <span className="font-bold text-crimson-500">01</span>
            </span>
          </div>

          {/* Giant Poster Typography + Non-Overlapping 3-Zone Noir Stage */}
          <div
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 14;
              const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 10;
              e.currentTarget.style.setProperty('--hx', `${nx.toFixed(1)}px`);
              e.currentTarget.style.setProperty('--hy', `${ny.toFixed(1)}px`);
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.setProperty('--hx', '0px');
              e.currentTarget.style.setProperty('--hy', '0px');
            }}
            className="relative mt-4"
          >
            {/* MASSIVE EDGE-TO-EDGE BACKGROUND POSTER WORDMARK */}
            <div
              aria-hidden="true"
              className="pointer-events-none relative z-0 flex w-full select-none items-center justify-center px-2 pb-3"
            >
              <span className="poster-wordmark animate-glitch-flicker block max-w-full whitespace-nowrap text-center font-poster text-[clamp(2rem,7.2vw,6.2rem)] font-extrabold uppercase leading-none tracking-[0.04em]">
                VERICASE
              </span>
            </div>

            {/* Clean 3-Column Non-Overlapping Grid (Left Narrative | Center Crime-Scene Stage | Right Narrative) */}
            <div className="relative z-10 mt-2 grid items-center gap-6 lg:grid-cols-12">
              {/* Left Narrative + Primary CTA */}
              <div className="order-2 space-y-3 rounded-xl border border-ash-700/50 bg-obsidian-950/65 p-4 backdrop-blur-md lg:order-1 lg:col-span-4 lg:border-transparent lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
                <h1 className="font-display text-xl font-bold uppercase tracking-[0.14em] text-crimson-500 sm:text-2xl">
                  EVERY CLUE HAS A STORY.
                </h1>
                <p className="text-xs leading-relaxed text-ink/90 sm:text-sm">
                  Investigate evidence. Uncover connections. Establish the truth with server-side
                  citation verification and zero fabrication.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleEnterInvestigation}
                    disabled={loadingSample}
                    className="razor-btn cyber-cut-sm inline-flex items-center gap-2 border border-crimson-500 bg-crimson-600 px-5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.15em] text-ivory shadow-crimson-glow hover:bg-crimson-500 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                  >
                    Enter Investigation
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Center Pure Crime-Scene / Evidence Thriller Centerpiece (No Person) */}
              <div className="order-1 flex items-center justify-center lg:order-2 lg:col-span-4">
                <ForensicHeroStage />
              </div>

              {/* Right Narrative + Sample Case 042 Trigger */}
              <div className="order-3 space-y-3 rounded-xl border border-ash-700/50 bg-obsidian-950/65 p-4 backdrop-blur-md lg:col-span-4 lg:border-transparent lg:bg-transparent lg:p-0 lg:text-right lg:backdrop-blur-none">
                <p className="font-display text-xl font-bold uppercase tracking-[0.14em] text-crimson-500 sm:text-2xl">
                  FORENSIC PRECISION
                </p>
                <p className="text-xs leading-relaxed text-ink/90 sm:text-sm">
                  Hybrid vector + full-text search, FR-21 verbatim sentence highlighting, and
                  strict abstention whenever evidence is absent.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1 lg:justify-end">
                  <button
                    type="button"
                    onClick={() => void handleLoadSample()}
                    disabled={loadingSample}
                    aria-busy={loadingSample}
                    className="razor-btn cyber-cut-sm inline-flex items-center gap-2 border border-crimson-500/60 bg-obsidian-900/90 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.14em] text-ivory hover:border-crimson-400 hover:bg-crimson-950/70 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                  >
                    {loadingSample ? (
                      <Loader2 className="h-4 w-4 animate-spin text-crimson-400" aria-hidden="true" />
                    ) : (
                      <Database className="h-4 w-4 text-crimson-400" aria-hidden="true" />
                    )}
                    {loadingSample ? 'Loading Case 042...' : 'Load Demo Case 042'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* FLOATING GLASSY CYBER-CUT BOTTOM HUD BAR (100% REAL LIVE METRICS) */}
          <div className="cyber-cut relative z-20 mt-7 grid gap-4 border border-ash-700/90 bg-obsidian-900/85 p-4 backdrop-blur-xl sm:grid-cols-3 sm:items-center sm:px-6">
            {/* Metric 1: Rotating Forensic Radar + Active Cases */}
            <div className="flex items-center gap-3.5">
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-crimson-500/45 bg-crimson-950/50 shadow-crimson-glow">
                <Radar
                  className="h-6 w-6 text-crimson-500 animate-radar-spin"
                  aria-hidden="true"
                />
              </div>
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-muted">
                    Open Cases
                  </span>
                  <span className="font-display text-2xl font-bold text-crimson-500">
                    {loading ? '—' : cases.length}
                  </span>
                </div>
                <p className="text-[11px] text-muted">
                  Strictly isolated case workspaces
                </p>
              </div>
            </div>

            {/* Metric 2: Indexed Evidence Files */}
            <div className="border-t border-ash-700/60 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted">
                  Indexed Evidence
                </span>
                <span className="font-display text-2xl font-bold text-verified">
                  {loading ? '—' : `${totalIndexedDocs}/${totalUploadedDocs}`}
                </span>
              </div>
              <p className="text-[11px] text-muted">
                Vector + full-text searchable artifacts
              </p>
            </div>

            {/* Metric 3: Verification Protocol + Circular Action Button */}
            <div className="flex items-center justify-between gap-3 border-t border-ash-700/60 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
              <div>
                <p className="flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider text-ivory">
                  <ShieldCheck className="h-4 w-4 text-verified" aria-hidden="true" />
                  FR-21 Citation Gate
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Verbatim highlights &amp; abstention
                </p>
              </div>

              <button
                type="button"
                onClick={handleScrollToDossiers}
                aria-label="View Open Cases"
                title="View Open Cases"
                className="group flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-crimson-500/70 bg-crimson-950/70 text-ivory shadow-crimson-glow transition-all hover:scale-105 hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
              >
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </section>

        {/* Sample Case 042 Loader Feedback Banner */}
        {sampleError && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-crimson-500/60 bg-crimson-950/60 p-4 text-sm text-ivory backdrop-blur-md"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-ivory">
                    Failed to load Demo Case 042 ({sampleError.error_id})
                  </p>
                  <p className="mt-0.5 text-xs text-ink/85">{sampleError.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLoadSample()}
                disabled={loadingSample}
                className="razor-btn rounded-md border border-crimson-500/60 bg-crimson-600/30 px-3 py-1 text-xs font-semibold text-ivory hover:bg-crimson-600/50 focus:outline-none focus:ring-2 focus:ring-crimson-400"
              >
                Retry
              </button>
            </div>
            {sampleError.results && sampleError.results.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-crimson-500/30 pt-2.5 text-xs">
                {sampleError.results.map((item, idx) => (
                  <li key={`${item.filename}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-ivory">{item.filename}</span>
                    <span className="text-crimson-400">
                      {item.status}
                      {item.error_id ? ` (${item.error_id})` : ''}
                      {item.message ? ` — ${item.message}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {sampleResult && (
          <section
            aria-live="polite"
            aria-label="Demo Case 042 Status"
            className={`mt-6 rounded-xl border p-4 text-sm backdrop-blur-md ${
              samplePollingError || sampleResult.status === 'PARTIAL' || sampleFailedCount > 0
                ? 'border-clue-400/50 bg-clue-400/10 text-ivory'
                : 'border-verified/45 bg-obsidian-900/90 text-ivory'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {sampleProcessing ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-clue-400" aria-hidden="true" />
                ) : samplePollingError || sampleResult.status === 'PARTIAL' || sampleFailedCount > 0 ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clue-400" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-verified" aria-hidden="true" />
                )}
                <div>
                  <p className="font-bold text-ivory">
                    {samplePollingError
                      ? 'Demo Case 042 Status Check Interrupted'
                      : sampleResult.already_loaded && !sampleProcessing
                        ? 'Demo Case 042 Already Loaded & Ready'
                        : sampleResult.status === 'PARTIAL' || sampleFailedCount > 0
                          ? 'Demo Case 042 Partially Loaded — Review Issues'
                          : sampleProcessing
                            ? 'Demo Case 042 Indexing In Progress'
                            : 'Demo Case 042 Loaded & Ready'}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-muted">
                    {sampleResult.case.title} · {sampleIndexedCount} / {sampleDocs.length} documents
                    indexed
                    {sampleFailedCount > 0 ? ` · ${sampleFailedCount} failed` : ''}
                    {sampleResult.retried_document_ids.length > 0
                      ? ` · ${sampleResult.retried_document_ids.length} retried`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCase(sampleResult.case.case_id)}
                  className="razor-btn cyber-cut-sm inline-flex items-center gap-1.5 bg-crimson-600 px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                >
                  Open Case 042
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {onOpenEval && (
                  <button
                    type="button"
                    onClick={onOpenEval}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-ash-700 bg-obsidian-800 px-3 py-1.5 text-xs font-semibold text-ink hover:border-crimson-500/60 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-400"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
                    Open /eval Scoreboard
                  </button>
                )}
              </div>
            </div>

            {samplePollingError && (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-crimson-500/50 bg-crimson-950/70 px-3 py-2 text-xs text-ivory"
              >
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-crimson-400" aria-hidden="true" />
                  {samplePollingError}
                </span>
                <button
                  type="button"
                  onClick={() => startSamplePolling(sampleResult.case.case_id)}
                  className="rounded border border-crimson-500/60 bg-crimson-600/35 px-2.5 py-1 text-[11px] font-semibold text-ivory hover:bg-crimson-600/55 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                >
                  Retry Status Check
                </button>
              </div>
            )}

            {sampleDocs.length > 0 && (
              <div className="mt-3 grid gap-1.5 border-t border-ash-700/70 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                {sampleDocs.map((doc) => (
                  <div
                    key={doc.document_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-ash-700/60 bg-obsidian-950/80 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono text-ink" title={doc.filename}>
                      {doc.filename}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        doc.status === 'INDEXED'
                          ? 'border border-verified/35 bg-verified/15 text-verified'
                          : doc.status === 'FAILED'
                            ? 'border border-crimson-500/45 bg-crimson-950 text-crimson-400'
                            : 'border border-clue-400/35 bg-clue-400/15 text-clue-300'
                      }`}
                    >
                      {doc.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {sampleRejectedItems.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-clue-400/30 pt-2.5 text-xs text-clue-300">
                {sampleRejectedItems.map((item, idx) => (
                  <li key={`${item.filename}-${idx}`}>
                    <span className="font-mono font-semibold text-ivory">{item.filename}</span>:{' '}
                    {item.status}
                    {item.error_id ? ` (${item.error_id})` : ''}
                    {item.message ? ` — ${item.message}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* INTERACTIVE CASE DOSSIERS SECTION */}
        <section
          id="case-dossiers"
          ref={dossiersRef}
          aria-label="Investigation Case Dossiers"
          className="mt-12"
        >
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ash-700/80 pb-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-crimson-400">
                Classified Case Archive
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold uppercase tracking-wide text-ivory">
                My Investigation Cases
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Case Name or Case ID..."
                  aria-label="Search cases by name or ID"
                  className="w-64 rounded-lg border border-ash-600/80 bg-obsidian-850 py-2 pl-8 pr-7 text-xs text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear case search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ivory"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="razor-btn cyber-cut-sm inline-flex items-center gap-2 border border-crimson-500/60 bg-obsidian-800/90 px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.14em] text-ivory hover:bg-crimson-600 focus:outline-none focus:ring-2 focus:ring-crimson-400"
              >
                <FolderPlus className="h-4 w-4 text-crimson-400" aria-hidden="true" />
                New Case
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-crimson-500/60 bg-crimson-950/60 p-4 text-sm text-ivory"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
                {error}
              </span>
              <button
                type="button"
                onClick={() => void loadCases()}
                className="rounded-md border border-crimson-500/60 bg-crimson-600/30 px-3 py-1 text-xs font-semibold text-ivory hover:bg-crimson-600/50"
              >
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-56 animate-pulse rounded-xl border border-ash-700/60 bg-obsidian-900/80"
                />
              ))}
            </div>
          ) : cases.length === 0 ? (
            <div className="cyber-cut mt-8 border border-ash-700 bg-obsidian-900/85 p-10 text-center shadow-dossier backdrop-blur-md">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-crimson-500/50 bg-crimson-950/70 text-crimson-400 shadow-crimson-glow">
                <Search className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-display text-xl font-bold uppercase tracking-wide text-ivory">
                No case workspaces yet
              </h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted">
                Create your first fictional investigation dossier, or load the built-in Case 042
                evidence bundle to test hybrid retrieval, citations, and abstention immediately.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleLoadSample()}
                  disabled={loadingSample}
                  className="razor-btn cyber-cut-sm inline-flex items-center gap-2 border border-clue-400/50 bg-clue-400/10 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-clue-300 hover:bg-clue-400/20 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-clue-400"
                >
                  <Database className="h-4 w-4" aria-hidden="true" />
                  Load Demo Case 042
                </button>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="razor-btn cyber-cut-sm inline-flex items-center gap-2 bg-crimson-600 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-ivory shadow-crimson-glow hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                >
                  <FolderPlus className="h-4 w-4" aria-hidden="true" />
                  Create First Case
                </button>
              </div>
            </div>
          ) : filteredCases.length === 0 ? (
            <div className="mt-6 rounded-xl border border-ash-700 bg-obsidian-900/85 p-8 text-center">
              <p className="font-display text-base font-bold uppercase tracking-wider text-ivory">
                No matching cases
              </p>
              <p className="mt-1 text-xs text-muted">
                No cases in your archive matched &ldquo;{searchQuery.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-4 rounded-lg border border-ash-600 bg-obsidian-800 px-3 py-1.5 text-xs font-semibold text-ivory hover:border-crimson-500/70"
              >
                Clear Search
              </button>
            </div>
          ) : (
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCases.map((c) => {
                const docCount = c.document_count ?? 0;
                const idxCount = c.indexed_count ?? 0;
                const isReady = docCount > 0 && idxCount === docCount;
                return (
                  <article
                    key={c.case_id}
                    onMouseMove={handleCardMouseMove}
                    className="dossier-card cyber-cut group relative flex flex-col justify-between overflow-hidden border border-ash-700/90 bg-obsidian-900/90 p-5 shadow-dossier backdrop-blur-md hover:border-crimson-500/80 hover:shadow-crimson-intense"
                  >
                    {/* Top crimson fracture edge */}
                    <div
                      className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-crimson-500 via-crimson-400/50 to-transparent opacity-60 transition-opacity group-hover:opacity-100"
                      aria-hidden="true"
                    />

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          title={c.case_id}
                          className="inline-flex max-w-[180px] items-center gap-1.5 truncate rounded border border-ash-700 bg-obsidian-950/90 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-muted select-all"
                        >
                          <FolderOpen className="h-3 w-3 shrink-0 text-crimson-400" aria-hidden="true" />
                          <span className="truncate">{c.case_id}</span>
                        </span>

                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                              isReady
                                ? 'border-verified/45 bg-verified/10 text-verified'
                                : 'border-clue-400/40 bg-clue-400/10 text-clue-300'
                            }`}
                          >
                            {isReady ? 'Indexed' : docCount === 0 ? 'Awaiting Files' : 'Active'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingCaseId(c.case_id);
                              setRenameDraft(c.title);
                              setRenameError(null);
                            }}
                            aria-label={`Rename case ${c.title}`}
                            className="rounded p-1 text-muted transition-colors hover:bg-obsidian-800 hover:text-ivory focus:outline-none focus:ring-2 focus:ring-crimson-500"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            aria-label={`Delete case ${c.title}`}
                            className="rounded p-1 text-muted transition-colors hover:bg-crimson-950 hover:text-crimson-400 focus:outline-none focus:ring-2 focus:ring-crimson-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {renamingCaseId === c.case_id ? (
                        <form
                          onSubmit={(e) => void handleSaveCaseRename(e, c)}
                          className="mt-3 space-y-2"
                        >
                          <input
                            type="text"
                            maxLength={120}
                            disabled={savingRename}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            aria-label={`Edit title for ${c.title}`}
                            className="w-full rounded-md border border-ash-500/80 bg-obsidian-850 px-2.5 py-1.5 text-xs font-semibold text-white focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                          />
                          {renameError && (
                            <p role="alert" className="text-[11px] text-crimson-400">
                              {renameError}
                            </p>
                          )}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="submit"
                              disabled={savingRename}
                              className="inline-flex items-center gap-1 rounded bg-crimson-600 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500 disabled:opacity-50"
                            >
                              {savingRename ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              )}
                              {savingRename ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              disabled={savingRename}
                              onClick={() => {
                                setRenamingCaseId(null);
                                setRenameError(null);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-ash-700 bg-obsidian-800 px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-obsidian-700 disabled:opacity-50"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <h3 className="mt-4 font-display text-lg font-bold leading-snug text-ivory line-clamp-2 transition-colors group-hover:text-white">
                          {c.title}
                        </h3>
                      )}

                      {c.description ? (
                        <p className="mt-2 text-xs leading-relaxed text-ink line-clamp-2">
                          {c.description}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs italic text-muted">
                          No case briefing summary recorded.
                        </p>
                      )}
                    </div>

                    <div className="mt-5 border-t border-ash-700/80 pt-3.5">
                      <div className="mb-3.5 flex items-center justify-between font-mono text-[11px] text-muted">
                        <span className="inline-flex items-center gap-1 text-verified">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {idxCount} / {docCount} Indexed
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <FileStack className="h-3.5 w-3.5 text-clue-400/80" aria-hidden="true" />
                          {formatTimestamp(c.updated_at)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenCase(c.case_id)}
                        className="razor-btn cyber-cut-sm inline-flex w-full items-center justify-center gap-1.5 border border-crimson-500/60 bg-crimson-950/70 py-2.5 font-display text-xs font-bold uppercase tracking-[0.15em] text-ivory hover:bg-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-400"
                      >
                        Open Workbench
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <CreateCaseModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setCreateOpen(false);
          onOpenCase(created.case_id);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Investigation Case?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" and all of its uploaded documents and indexed evidence?`
            : ''
        }
        confirmLabel="Delete Case"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
