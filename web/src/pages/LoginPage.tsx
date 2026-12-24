import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Crosshair,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { ApiClientError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { NoirAtmosphere } from '../components/NoirAtmosphere';

interface LoginPageProps {
  onSuccess: () => void;
  onNavigateRegister: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage({ onSuccess, onNavigateRegister }: LoginPageProps) {
  const { login, sessionNotice, canRetryRestore, retrySessionRestore, clearSessionNotice } =
    useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    setError(null);
    clearSessionNotice();
    try {
      await login(trimmedEmail, password);
      setPassword('');
      onSuccess();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center px-4 py-10 forensic-backdrop">
      <NoirAtmosphere />

      <main className="relative z-10 w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="cyber-cut-sm flex h-12 w-12 items-center justify-center border border-crimson-500/70 bg-crimson-950/80 text-crimson-500 shadow-crimson-glow">
            <Crosshair className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.26em] text-crimson-400">
            FOR06 // Authenticated Investigation Access
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold uppercase tracking-[0.16em] text-ivory">
            VeriCase
          </h1>
          <p className="mt-1.5 text-xs text-muted">
            Sign in to access your private forensic case workspaces and evidence.
          </p>
        </div>

        <section
          aria-label="Sign in"
          className="cyber-cut border border-ash-700/90 bg-obsidian-900/90 p-6 shadow-dossier backdrop-blur-xl sm:p-7"
        >
          <h2 className="font-display text-lg font-bold uppercase tracking-wider text-ivory">
            Investigator Sign In
          </h2>

          {sessionNotice && (
            <div
              role="status"
              className="mt-4 flex flex-col gap-2 rounded-lg border border-clue-400/50 bg-clue-400/10 px-3 py-2.5 text-xs text-clue-300"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-clue-400" aria-hidden="true" />
                <span>{sessionNotice}</span>
              </div>
              {canRetryRestore && (
                <div>
                  <button
                    type="button"
                    onClick={() => void retrySessionRestore()}
                    className="inline-flex items-center gap-1.5 rounded border border-clue-400/60 bg-clue-400/15 px-2.5 py-1 text-[11px] font-semibold text-ivory hover:bg-clue-400/25 focus:outline-none focus:ring-2 focus:ring-clue-400"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Retry Session Check
                  </button>
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-lg border border-crimson-500/60 bg-crimson-950/60 px-3 py-2.5 text-xs text-ivory"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-400" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  placeholder="investigator@meridian.lab"
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting}
              className="razor-btn cyber-cut-sm flex w-full items-center justify-center gap-2 border border-crimson-500 bg-crimson-600 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.15em] text-ivory shadow-crimson-glow hover:bg-crimson-500 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-crimson-400"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Signing In...
                </>
              ) : (
                <>
                  Sign In
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-ash-700/80 pt-4 text-xs text-muted">
            <span>New investigator?</span>
            <button
              type="button"
              onClick={onNavigateRegister}
              className="font-semibold text-crimson-400 hover:text-crimson-300 focus:outline-none focus:underline"
            >
              Create an account
            </button>
          </div>
        </section>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center font-mono text-[11px] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-verified" aria-hidden="true" />
          Strict per-user case isolation enforced server-side
        </p>
      </main>
    </div>
  );
}
