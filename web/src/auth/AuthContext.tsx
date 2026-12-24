import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiClientError, setUnauthorizedHandler } from '../api/client';
import type { AuthUser } from '../api/types';
import {
  clearAuthToken,
  clearUserInvestigationStorage,
  getAuthToken,
  setAuthToken,
} from './tokenStorage';

export type AuthStatus = 'restoring' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  sessionNotice: string | null;
  canRetryRestore: boolean;
  register: (displayName: string, email: string, password: string) => Promise<AuthUser>;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  retrySessionRestore: () => Promise<void>;
  clearSessionNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() =>
    getAuthToken() ? 'restoring' : 'unauthenticated',
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [canRetryRestore, setCanRetryRestore] = useState(false);
  const mountedRef = useRef(true);
  const restoreReqIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Register global 401 handler so expired/revoked sessions immediately clear token, user state,
  // and user-specific investigative notes/board storage (M-01)
  useEffect(() => {
    setUnauthorizedHandler((message) => {
      if (!mountedRef.current) return;
      clearAuthToken();
      clearUserInvestigationStorage();
      setUser(null);
      setStatus('unauthenticated');
      setCanRetryRestore(false);
      setSessionNotice(
        message || 'Your session has expired or been revoked. Please sign in again.',
      );
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  const restoreSession = useCallback(async (): Promise<void> => {
    const token = getAuthToken();
    if (!token) {
      if (mountedRef.current) {
        setUser(null);
        setStatus('unauthenticated');
        setCanRetryRestore(false);
      }
      return;
    }

    const reqId = ++restoreReqIdRef.current;
    if (mountedRef.current) {
      setStatus('restoring');
    }

    try {
      const res = await api.getMe();
      if (!mountedRef.current || restoreReqIdRef.current !== reqId) return;
      setUser(res.user);
      setStatus('authenticated');
      setSessionNotice(null);
      setCanRetryRestore(false);
    } catch (err) {
      if (!mountedRef.current || restoreReqIdRef.current !== reqId) return;
      setUser(null);
      setStatus('unauthenticated');

      const isDefinitiveAuthFailure =
        err instanceof ApiClientError && (err.status === 401 || err.status === 403);
      if (isDefinitiveAuthFailure) {
        clearAuthToken();
        clearUserInvestigationStorage();
        setCanRetryRestore(false);
        setSessionNotice('Your previous session expired or was revoked. Please sign in again.');
      } else {
        // Fail closed without discarding a potentially valid token on transient network/5xx outage (L-02)
        setCanRetryRestore(true);
        setSessionNotice(
          'Unable to reach VeriCase to verify your session. Retry when the server is available, or sign in below.',
        );
      }
    }
  }, []);

  // Restore session on startup using server-verified GET /auth/me (never trust local profile)
  useEffect(() => {
    void restoreSession();
    return () => {
      restoreReqIdRef.current += 1;
    };
  }, [restoreSession]);

  const register = useCallback(
    async (displayName: string, email: string, password: string): Promise<AuthUser> => {
      const res = await api.register(displayName, email, password);
      setAuthToken(res.session.token);
      if (mountedRef.current) {
        setUser(res.user);
        setStatus('authenticated');
        setSessionNotice(null);
        setCanRetryRestore(false);
      }
      return res.user;
    },
    [],
  );

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const res = await api.login(email, password);
    setAuthToken(res.session.token);
    if (mountedRef.current) {
      setUser(res.user);
      setStatus('authenticated');
      setSessionNotice(null);
      setCanRetryRestore(false);
    }
    return res.user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      if (getAuthToken()) {
        await api.logout();
      }
    } catch {
      // Always clear local session even if server revocation fails or session already expired
    } finally {
      clearAuthToken();
      clearUserInvestigationStorage();
      if (mountedRef.current) {
        setUser(null);
        setStatus('unauthenticated');
        setSessionNotice(null);
        setCanRetryRestore(false);
      }
    }
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
    setCanRetryRestore(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      sessionNotice,
      canRetryRestore,
      register,
      login,
      logout,
      retrySessionRestore: restoreSession,
      clearSessionNotice,
    }),
    [
      status,
      user,
      sessionNotice,
      canRetryRestore,
      register,
      login,
      logout,
      restoreSession,
      clearSessionNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
