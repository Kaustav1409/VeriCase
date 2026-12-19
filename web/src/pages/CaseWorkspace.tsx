import { useEffect, useRef, useState } from 'react';
import { AlertCircle, BookOpen, FolderOpen, MessageSquare, PanelLeft } from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import type { CaseRecord, SessionTurn } from '../api/types';
import { EvidencePane } from '../components/EvidencePane';
import { ExcerptInspector } from '../components/ExcerptInspector';
import { QueryPane } from '../components/QueryPane';
import { TopNav } from '../components/TopNav';
import { useDocumentsPolling } from '../hooks/useDocumentsPolling';

interface CaseWorkspaceProps {
  caseId: string;
  onBackToCases: () => void;
  onOpenEval?: () => void;
}

export function CaseWorkspace({ caseId, onBackToCases, onOpenEval }: CaseWorkspaceProps) {
  const [caseInfo, setCaseInfo] = useState<CaseRecord | null>(null);
  const [caseLoading, setCaseLoading] = useState(true);
  const [caseNotFound, setCaseNotFound] = useState<string | null>(null);

  const [turns, setTurns] = useState<SessionTurn[]>([]);
  const [asking, setAsking] = useState(false);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [selectedCitationNumber, setSelectedCitationNumber] = useState<number | null>(null);

  // Responsive controls: tablet drawer & mobile tabs
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'evidence' | 'ask' | 'excerpts'>('ask');

  const docs = useDocumentsPolling(caseId);
  const activeCaseRef = useRef(caseId);

  // Reset case-scoped UI state immediately on caseId switch (strict isolation in UI)
  useEffect(() => {
    activeCaseRef.current = caseId;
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

  const selectedTurn = turns.find((t) => t.id === selectedTurnId) ?? null;

  if (!caseLoading && caseNotFound) {
    return (
      <div className="flex min-h-screen flex-col bg-navy-900">
        <TopNav onBackToCases={onBackToCases} />
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-md rounded-2xl border border-slate-800 bg-navy-850 p-8 text-center">
            <AlertCircle className="mx-auto h-10 w-10 text-rose-400" aria-hidden="true" />
            <h1 className="mt-3 text-lg font-bold text-white">Case Not Found</h1>
            <p className="mt-2 text-sm text-slate-400">{caseNotFound}</p>
            <button
              type="button"
              onClick={onBackToCases}
              className="mt-5 rounded-lg bg-teal-500 px-4 py-2 text-sm font-bold text-navy-950 hover:bg-teal-400"
            >
              Return to Cases Dashboard
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-navy-900">
      <TopNav
        activeCaseTitle={caseInfo?.title ?? (caseLoading ? 'Loading case...' : 'Case Workspace')}
        indexedCount={docs.indexedCount}
        totalCount={docs.documents.length}
        activeRoute="case"
        onBackToCases={onBackToCases}
        onOpenEval={onOpenEval}
      />

      {/* Tablet Evidence Drawer Toggle (md..xl) */}
      <div className="hidden md:flex xl:hidden items-center justify-between border-b border-slate-800 bg-navy-950 px-4 py-1.5">
        <button
          type="button"
          onClick={() => setTabletDrawerOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-navy-800 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:border-teal-500/50"
        >
          <PanelLeft className="h-3.5 w-3.5 text-teal-400" aria-hidden="true" />
          {tabletDrawerOpen ? 'Hide Evidence Explorer' : `Show Evidence Explorer (${docs.documents.length})`}
        </button>
      </div>

      {/* Mobile Tab Bar (< md) */}
      <div className="flex md:hidden border-b border-slate-800 bg-navy-950">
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
            className={`flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              mobileTab === id
                ? 'border-teal-400 text-teal-300 bg-navy-900'
                : 'border-transparent text-slate-400'
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {/* Main 3-Pane Investigative Workbench */}
      <main className="relative flex flex-1 overflow-hidden">
        {/* LEFT PANE: Case & Evidence Explorer */}
        <div
          className={`${
            mobileTab === 'evidence' ? 'block w-full' : 'hidden'
          } ${
            tabletDrawerOpen
              ? 'md:block md:absolute md:inset-y-0 md:left-0 md:z-30 md:w-80 md:shadow-2xl'
              : 'md:hidden'
          } xl:static xl:block xl:w-[27%] xl:min-w-[300px] xl:max-w-[380px] h-full`}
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
          } md:flex md:flex-1 h-full min-w-0`}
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
          } md:block md:w-[36%] xl:w-[31%] xl:min-w-[320px] xl:max-w-[440px] h-full`}
        >
          <ExcerptInspector
            selectedTurn={selectedTurn}
            selectedCitationNumber={selectedCitationNumber}
            onSelectCitation={(num) => setSelectedCitationNumber(num)}
          />
        </div>
      </main>
    </div>
  );
}
