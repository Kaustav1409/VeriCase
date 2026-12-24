import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ClipboardList,
  Clock,
  FileSearch,
  FolderOpen,
  MessageSquare,
  Network,
  PanelLeft,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { CaseRecord, SessionTurn } from '../api/types';
import { CaseBriefing, type WorkspaceView } from '../components/CaseBriefing';
import { EvidenceExplorer } from '../components/EvidenceExplorer';
import { EvidencePane } from '../components/EvidencePane';
import { ExcerptInspector } from '../components/ExcerptInspector';
import { FindingsPanel } from '../components/FindingsPanel';
import { InvestigationBoard } from '../components/InvestigationBoard';
import { InvestigationTimeline } from '../components/InvestigationTimeline';
import { NoirAtmosphere } from '../components/NoirAtmosphere';
import { PageSlashTransition } from '../components/PageSlashTransition';
import { QueryPane } from '../components/QueryPane';
import { TopNav } from '../components/TopNav';
import { useDocumentsPolling } from '../hooks/useDocumentsPolling';

interface CaseWorkspaceProps {
  caseId: string;
  onBackToCases: () => void;
  onOpenEval?: () => void;
}

const WORKSPACE_TABS: Array<{
  id: WorkspaceView;
  label: string;
  Icon: typeof MessageSquare;
}> = [
  { id: 'interrogation', label: 'Interrogation', Icon: MessageSquare },
  { id: 'briefing', label: 'Briefing', Icon: ClipboardList },
  { id: 'evidence', label: 'Evidence', Icon: FileSearch },
  { id: 'board', label: 'Investigation Board', Icon: Network },
  { id: 'timeline', label: 'Timeline', Icon: Clock },
  { id: 'findings', label: 'Findings', Icon: ShieldCheck },
];

export function CaseWorkspace({ caseId, onBackToCases, onOpenEval }: CaseWorkspaceProps) {
  const [caseInfo, setCaseInfo] = useState<CaseRecord | null>(null);
  const [caseLoading, setCaseLoading] = useState(true);
  const [caseNotFound, setCaseNotFound] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<WorkspaceView>('interrogation');
  const [turns, setTurns] = useState<SessionTurn[]>([]);
  const [asking, setAsking] = useState(false);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [selectedCitationNumber, setSelectedCitationNumber] = useState<number | null>(null);

  // Responsive controls for the 3-pane Interrogation view
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'evidence' | 'ask' | 'excerpts'>('ask');

  const docs = useDocumentsPolling(caseId);
  const activeCaseRef = useRef(caseId);

  // Reset case-scoped UI state immediately on caseId switch (strict isolation in UI)
  useEffect(() => {
    activeCaseRef.current = caseId;
    setActiveView('interrogation');
    setTurns([]);
    setAsking(false);
    setSelectedTurnId(null);
    setSelectedCitationNumber(null);
    setCaseNotFound(null);
    setCaseLoading(true);

    let cancelled = false;
    api
      .getCase(caseId)
      .then((c) => {
        if (!cancelled) setCaseInfo(c);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load this case workspace.';
        setCaseNotFound(msg);
      })
      .finally(() => {
        if (!cancelled) setCaseLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [caseId]);

  async function handleAsk(question: string) {
    const requestCaseId = caseId;
    setAsking(true);
    const localId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const timestamp = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

    try {
      const response = await api.askQuestion(requestCaseId, question);
      if (activeCaseRef.current !== requestCaseId) return;
      const newTurn: SessionTurn = {
        id: response.turn_id || localId,
        question,
        createdAt: timestamp,
        response,
      };
      setTurns((prev) => [...prev, newTurn]);
      setSelectedTurnId(newTurn.id);
      setSelectedCitationNumber(response.excerpts[0]?.citation_number ?? null);
    } catch (err) {
      if (activeCaseRef.current !== requestCaseId) return;
      const errorPayload =
        err instanceof ApiClientError
          ? { error_id: err.errorId, message: err.message }
          : { error_id: 'ERR-UNKNOWN', message: 'An unexpected error occurred. Please retry.' };
      const failedTurn: SessionTurn = {
        id: localId,
        question,
        createdAt: timestamp,
        error: errorPayload,
      };
      setTurns((prev) => [...prev, failedTurn]);
      setSelectedTurnId(failedTurn.id);
      setSelectedCitationNumber(null);
    } finally {
      if (activeCaseRef.current === requestCaseId) {
        setAsking(false);
      }
    }
  }

  function handleSelectTurn(turnId: string) {
    setSelectedTurnId(turnId);
    const found = turns.find((t) => t.id === turnId);
    setSelectedCitationNumber(found?.response?.excerpts[0]?.citation_number ?? null);
  }

  function handleSelectCitation(turnId: string, citationNumber: number) {
    setSelectedTurnId(turnId);
    setSelectedCitationNumber(citationNumber);
    setMobileTab('excerpts');
  }

  function handleInspectFromFindings(turnId: string, citationNumber?: number) {
    setSelectedTurnId(turnId);
    setSelectedCitationNumber(citationNumber ?? null);
    setActiveView('interrogation');
    setMobileTab('excerpts');
  }

  const selectedTurn = turns.find((t) => t.id === selectedTurnId) ?? null;

  if (!caseLoading && caseNotFound) {
    return (
      <div className="flex min-h-screen flex-col forensic-backdrop">
        <TopNav onBackToCases={onBackToCases} onOpenEval={onOpenEval} />
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-md rounded-2xl border border-ash-700 bg-obsidian-900 p-8 text-center shadow-dossier">
            <AlertCircle className="mx-auto h-10 w-10 text-crimson-400" aria-hidden="true" />
            <h1 className="mt-3 font-display text-xl font-bold text-ivory">Case Not Found</h1>
            <p className="mt-2 text-sm text-muted">{caseNotFound}</p>
            <button
              type="button"
              onClick={onBackToCases}
              className="mt-5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-ivory hover:bg-crimson-500"
            >
              Return to Cases Dashboard
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-obsidian-950">
      <NoirAtmosphere />
      <PageSlashTransition transitionKey={`view-${activeView}`} />
      <TopNav
        activeCaseTitle={caseInfo?.title ?? (caseLoading ? 'Loading case...' : 'Case Workspace')}
        indexedCount={docs.indexedCount}
        totalCount={docs.documents.length}
        activeRoute="case"
        onBackToCases={onBackToCases}
        onOpenEval={onOpenEval}
      />

      {/* Investigation Mode Sub-Navigation Bar */}
      <nav
        aria-label="Case Investigation Views"
        className="relative z-20 flex items-center justify-between gap-3 overflow-x-auto border-b border-ash-700 bg-obsidian-900/90 px-4 backdrop-blur-md"
      >
        <div className="flex items-center gap-1">
          {WORKSPACE_TABS.map(({ id, label, Icon }) => {
            const isActive = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveView(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-crimson-500 ${
                  isActive ? 'text-ivory' : 'text-muted hover:text-ink'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${isActive ? 'text-crimson-400' : 'text-muted'}`}
                  aria-hidden="true"
                />
                <span>{label}</span>
                {id === 'evidence' && (
                  <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    {docs.documents.length}
                  </span>
                )}
                {id === 'findings' && turns.length > 0 && (
                  <span className="rounded bg-crimson-950 px-1.5 py-0.5 font-mono text-[10px] text-crimson-400">
                    {turns.length}
                  </span>
                )}
                {isActive && (
                  <span className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-crimson-500" />
                )}
              </button>
            );
          })}
        </div>

        <span
          data-testid="workspace-case-id"
          title={caseId}
          className="hidden shrink-0 items-center gap-1.5 rounded border border-ash-700/80 bg-obsidian-950/90 px-2.5 py-1 font-mono text-[10px] text-muted select-all md:inline-flex"
        >
          <span className="uppercase tracking-wider text-crimson-400">Case ID</span>
          <span className="text-ink">{caseId}</span>
        </span>
      </nav>

      {/* Secondary Views (Briefing / Evidence / Board / Timeline / Findings) */}
      {activeView === 'briefing' && (
        <main className="relative z-10 flex-1 overflow-hidden">
          <CaseBriefing
            caseInfo={caseInfo}
            documents={docs.documents}
            turns={turns}
            totalBytes={docs.totalBytes}
            onSwitchView={setActiveView}
            onCaseUpdated={(updated) => setCaseInfo(updated)}
          />
        </main>
      )}

      {activeView === 'evidence' && (
        <main className="relative z-10 flex-1 overflow-hidden">
          <EvidenceExplorer
            caseId={caseId}
            documents={docs.documents}
            turns={turns}
            totalBytes={docs.totalBytes}
            loading={docs.loading}
            error={docs.error}
            onRefresh={() => void docs.refresh(true)}
            onGoToInterrogation={() => setActiveView('interrogation')}
          />
        </main>
      )}

      {activeView === 'board' && (
        <main className="relative z-10 flex-1 overflow-hidden">
          <InvestigationBoard caseId={caseId} documents={docs.documents} />
        </main>
      )}

      {activeView === 'timeline' && (
        <main className="relative z-10 flex-1 overflow-hidden">
          <InvestigationTimeline documents={docs.documents} turns={turns} />
        </main>
      )}

      {activeView === 'findings' && (
        <main className="relative z-10 flex-1 overflow-hidden">
          <FindingsPanel
            caseId={caseId}
            caseInfo={caseInfo}
            turns={turns}
            onInspectTurn={handleInspectFromFindings}
          />
        </main>
      )}

      {/* Default 3-Pane Interrogation Workbench */}
      {activeView === 'interrogation' && (
        <>
          {/* Tablet Evidence Drawer Toggle (md..xl) */}
          <div className="hidden items-center justify-between border-b border-ash-700 bg-obsidian-950 px-4 py-1.5 md:flex xl:hidden">
            <button
              type="button"
              onClick={() => setTabletDrawerOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-md border border-ash-700 bg-obsidian-800 px-2.5 py-1 text-xs font-semibold text-ink hover:border-crimson-600/60"
            >
              <PanelLeft className="h-3.5 w-3.5 text-clue-400" aria-hidden="true" />
              {tabletDrawerOpen
                ? 'Hide Evidence Explorer'
                : `Show Evidence Explorer (${docs.documents.length})`}
            </button>
          </div>

          {/* Mobile Tab Bar (< md) */}
          <div className="flex border-b border-ash-700 bg-obsidian-950 md:hidden">
            {(
              [
                { id: 'evidence', label: `Evidence (${docs.documents.length})`, Icon: FolderOpen },
                { id: 'ask', label: 'Ask & Verify', Icon: MessageSquare },
                { id: 'excerpts', label: 'Excerpts', Icon: BookOpen },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2.5 text-xs font-semibold transition-colors ${
                  mobileTab === id
                    ? 'border-crimson-500 bg-obsidian-900 text-ivory'
                    : 'border-transparent text-muted'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <main className="relative z-10 flex flex-1 overflow-hidden">
            {/* LEFT PANE: Case & Evidence Explorer */}
            <div
              className={`${
                mobileTab === 'evidence' ? 'block w-full' : 'hidden'
              } ${
                tabletDrawerOpen
                  ? 'md:absolute md:inset-y-0 md:left-0 md:z-30 md:block md:w-80 md:shadow-2xl'
                  : 'md:hidden'
              } h-full xl:static xl:block xl:w-[27%] xl:min-w-[300px] xl:max-w-[380px]`}
            >
              <EvidencePane
                caseId={caseId}
                documents={docs.documents}
                loading={docs.loading}
                error={docs.error}
                totalBytes={docs.totalBytes}
                hasInFlight={docs.hasInFlight}
                onRefresh={() => void docs.refresh(true)}
              />
            </div>

            {/* CENTER PANE: Investigator Query & Answer */}
            <div
              className={`${
                mobileTab === 'ask' ? 'flex w-full' : 'hidden'
              } h-full min-w-0 md:flex md:flex-1`}
            >
              <div className="h-full w-full">
                <QueryPane
                  indexedCount={docs.indexedCount}
                  turns={turns}
                  asking={asking}
                  selectedTurnId={selectedTurnId}
                  selectedCitationNumber={selectedCitationNumber}
                  onAsk={(q) => void handleAsk(q)}
                  onSelectTurn={handleSelectTurn}
                  onSelectCitation={handleSelectCitation}
                />
              </div>
            </div>

            {/* RIGHT PANE: Verbatim Evidence Excerpt Inspector */}
            <div
              className={`${
                mobileTab === 'excerpts' ? 'block w-full' : 'hidden'
              } h-full md:block md:w-[36%] xl:w-[31%] xl:min-w-[320px] xl:max-w-[440px]`}
            >
              <ExcerptInspector
                selectedTurn={selectedTurn}
                selectedCitationNumber={selectedCitationNumber}
                onSelectCitation={(num) => setSelectedCitationNumber(num)}
              />
            </div>
          </main>
        </>
      )}
    </div>
  );
}
