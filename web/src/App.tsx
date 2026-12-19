import { useEffect, useState } from 'react';
import { CasesDashboard } from './pages/CasesDashboard';
import { CaseWorkspace } from './pages/CaseWorkspace';

function parseCaseIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/cases\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const [activeCaseId, setActiveCaseId] = useState<string | null>(() =>
    parseCaseIdFromPath(window.location.pathname),
  );

  useEffect(() => {
    const onPopState = () => {
      setActiveCaseId(parseCaseIdFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateToCase(caseId: string) {
    window.history.pushState({}, '', `/cases/${encodeURIComponent(caseId)}`);
    setActiveCaseId(caseId);
  }

  function navigateToDashboard() {
    window.history.pushState({}, '', '/');
    setActiveCaseId(null);
  }

  if (activeCaseId) {
    return <CaseWorkspace caseId={activeCaseId} onBackToCases={navigateToDashboard} />;
  }

  return <CasesDashboard onOpenCase={navigateToCase} />;
}

export default App;
