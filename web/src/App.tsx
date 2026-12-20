import { useEffect, useState } from 'react';
import { PageSlashTransition } from './components/PageSlashTransition';
import { CasesDashboard } from './pages/CasesDashboard';
import { CaseWorkspace } from './pages/CaseWorkspace';
import { EvalScoreboard } from './pages/EvalScoreboard';

type ActiveRoute =
  | { kind: 'dashboard' }
  | { kind: 'case'; caseId: string }
  | { kind: 'eval' };

function parseRoute(pathname: string): ActiveRoute {
  if (/^\/eval\/?$/.test(pathname)) {
    return { kind: 'eval' };
  }
  const match = pathname.match(/^\/cases\/([^/]+)\/?$/);
  if (match) {
    return { kind: 'case', caseId: decodeURIComponent(match[1]) };
  }
  return { kind: 'dashboard' };
}

export function App() {
  const [route, setRoute] = useState<ActiveRoute>(() => parseRoute(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateToCase(caseId: string) {
    window.history.pushState({}, '', `/cases/${encodeURIComponent(caseId)}`);
    setRoute({ kind: 'case', caseId });
  }

  function navigateToDashboard() {
    window.history.pushState({}, '', '/');
    setRoute({ kind: 'dashboard' });
  }

  function navigateToEval() {
    window.history.pushState({}, '', '/eval');
    setRoute({ kind: 'eval' });
  }

  const transitionKey =
    route.kind === 'case' ? `case-${route.caseId}` : route.kind;

  return (
    <>
      <PageSlashTransition transitionKey={transitionKey} />
      {route.kind === 'eval' ? (
        <EvalScoreboard
          onBackToCases={navigateToDashboard}
          onOpenCase={navigateToCase}
        />
      ) : route.kind === 'case' ? (
        <CaseWorkspace
          caseId={route.caseId}
          onBackToCases={navigateToDashboard}
          onOpenEval={navigateToEval}
        />
      ) : (
        <CasesDashboard
          onOpenCase={navigateToCase}
          onOpenEval={navigateToEval}
        />
      )}
    </>
  );
}

export default App;
