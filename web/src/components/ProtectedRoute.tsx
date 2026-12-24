import type { ReactNode } from 'react';
import { Loader2, Shield } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { NoirAtmosphere } from './NoirAtmosphere';

interface ProtectedRouteProps {
  children: ReactNode;
  fallback: ReactNode;
}

export function ProtectedRoute({ children, fallback }: ProtectedRouteProps) {
  const { status, user } = useAuth();

  if (status === 'restoring') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="relative flex min-h-screen flex-col items-center justify-center px-4 forensic-backdrop"
      >
        <NoirAtmosphere />
        <div className="relative z-10 flex flex-col items-center gap-3 rounded-xl border border-ash-700/80 bg-obsidian-900/90 px-8 py-6 text-center shadow-dossier backdrop-blur-md">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-crimson-500/50 bg-crimson-950/70 text-crimson-400">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          </span>
          <p className="font-display text-sm font-bold uppercase tracking-[0.16em] text-ivory">
            Verifying Investigator Session
          </p>
          <p className="flex items-center gap-1.5 font-mono text-xs text-muted">
            <Shield className="h-3.5 w-3.5 text-verified" aria-hidden="true" />
            Validating credentials with VeriCase server...
          </p>
        </div>
      </div>
    );
  }

  if (status !== 'authenticated' || !user) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
