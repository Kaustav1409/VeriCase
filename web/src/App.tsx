import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth, type AuthStatus } from './auth/AuthContext';
import { PageSlashTransition } from './components/PageSlashTransition';
import { ProtectedRoute } from './components/ProtectedRoute';
import { CasesDashboard } from './pages/CasesDashboard';
import { CaseWorkspace } from './pages/CaseWorkspace';
import { EvalScoreboard } from './pages/EvalScoreboard';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';

type ActiveRoute =
  | { kind: 'login' }
  | { kind: 'register' }
  | { kind: 'dashboard' }
  | { kind: 'case'; caseId: string }
  | { kind: 'eval' };

function parseRoute(pathname: string): ActiveRoute {
  if (/^\/login\/?$/.test(pathname)) {
    return { kind: 'login' };
  }
  if (/^\/register\/?$/.test(pathname)) {
    return { kind: 'register' };
  }
  if (/^\/eval\/?$/.test(pathname)) {
    return { kind: 'eval' };
  }
  const match = pathname.match(/^\/cases\/([^/]+)\/?$/);
  if (match) {
    return { kind: 'case', caseId: decodeURIComponent(match[1]) };
  }
  return { kind: 'dashboard' };
}

function routeToPath(route: ActiveRoute): string {
  switch (route.kind) {
    case 'login':
      return '/login';
    case 'register':
      return '/register';
    case 'eval':
      return '/eval';
    case 'case':
      return `/cases/${encodeURIComponent(route.caseId)}`;
    default:
      return '/';
  }
}

function AppRoutes() {
  const { status } = useAuth();
  const [route, setRoute] = useState<ActiveRoute>(() => parseRoute(window.location.pathname));
  const prevStatusRef = useRef<AuthStatus>(status);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: ActiveRoute, replace = false) => {
    const targetPath = routeToPath(next);
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState({}, '', targetPath);
      } else {
        window.history.pushState({}, '', targetPath);
      }
    }
    setRoute(next);
  }, []);

  // Redirect already-authenticated users away from /login or /register to their dashboard,
  // and reset route/URL to /login when an authenticated session ends (logout or runtime 401) (M-02).
  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = status;

    if (prevStatus === 'authenticated' && status === 'unauthenticated') {
      navigate({ kind: 'login' }, true);
      return;
    }

    if (status === 'authenticated' && (route.kind === 'login' || route.kind === 'register')) {
      navigate({ kind: 'dashboard' }, true);
    }
  }, [status, route.kind, navigate]);

  const navigateToCase = useCallback(
    (caseId: string) => navigate({ kind: 'case', caseId }),
    [navigate],
  );
  const navigateToDashboard = useCallback(() => navigate({ kind: 'dashboard' }), [navigate]);
  const navigateToEval = useCallback(() => navigate({ kind: 'eval' }), [navigate]);
  const navigateToLogin = useCallback(() => navigate({ kind: 'login' }), [navigate]);
  const navigateToRegister = useCallback(() => navigate({ kind: 'register' }), [navigate]);

  const handleAuthSuccess = useCallback(() => {
    if (route.kind === 'login' || route.kind === 'register') {
      navigate({ kind: 'dashboard' }, true);
    }
  }, [route.kind, navigate]);

  const transitionKey =
    route.kind === 'case' ? `case-${route.caseId}` : route.kind;

  if (route.kind === 'register') {
    return (
      <>
        <PageSlashTransition transitionKey="register" />
        <RegisterPage onSuccess={handleAuthSuccess} onNavigateLogin={navigateToLogin} />
      </>
    );
  }

  if (route.kind === 'login' || status === 'unauthenticated') {
    return (
      <>
        <PageSlashTransition transitionKey="login" />
        <LoginPage onSuccess={handleAuthSuccess} onNavigateRegister={navigateToRegister} />
      </>
    );
  }

  return (
    <ProtectedRoute
      fallback={
        <LoginPage onSuccess={handleAuthSuccess} onNavigateRegister={navigateToRegister} />
      }
    >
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
    </ProtectedRoute>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

export default App;
