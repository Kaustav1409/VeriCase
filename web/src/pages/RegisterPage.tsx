import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Crosshair,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { ApiClientError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { NoirAtmosphere } from '../components/NoirAtmosphere';

interface RegisterPageProps {
  onSuccess: () => void;
  onNavigateLogin: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterPage({ onSuccess, onNavigateLogin }: RegisterPageProps) {
  const { register } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;

    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setError('Display name must be between 2 and 120 characters.');
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Please provide a valid email address.');
      return;
    }
    if (password.length < 10 || password.length > 128) {
      setError('Password must be between 10 and 128 characters long.');
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError('Password must include at least one letter and one number.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await register(trimmedName, trimmedEmail, password);
      setPassword('');
      setConfirmPassword('');
      onSuccess();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to create your account right now. Please try again.');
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
            FOR06 // Investigator Enrollment
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold uppercase tracking-[0.16em] text-ivory">
            VeriCase
          </h1>
          <p className="mt-1.5 text-xs text-muted">
            Create an account to receive your unique investigator ID and private case archive.
          </p>
        </div>

        <section
          aria-label="Create account"
          className="cyber-cut border border-ash-700/90 bg-obsidian-900/90 p-6 shadow-dossier backdrop-blur-xl sm:p-7"
        >
          <h2 className="font-display text-lg font-bold uppercase tracking-wider text-ivory">
            Create Investigator Account
          </h2>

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
                htmlFor="register-name"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink"
              >
                Display Name
              </label>
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  id="register-name"
                  name="display_name"
                  type="text"
                  autoComplete="name"
                  required
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={submitting}
                  placeholder="Detective Elena Vance"
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="register-email"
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
                  id="register-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  placeholder="elena.vance@meridian.lab"
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="register-password"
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
                  id="register-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  placeholder="Minimum 10 characters (letters + numbers)"
                  className="w-full rounded-lg border border-ash-500/80 bg-obsidian-850 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40 disabled:opacity-60"
                />
              </div>
              <p className="mt-1 text-[11px] text-muted">
                At least 10 characters with at least one letter and one number.
              </p>
            </div>

            <div>
              <label
                htmlFor="register-confirm-password"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink"
              >
                Confirm Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  id="register-confirm-password"
                  name="confirm_password"
                  type="password"
                  autoComplete="new-password"
                  required
                  maxLength={128}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={submitting}
                  placeholder="Re-enter your password"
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
                  Creating Account...
                </>
              ) : (
                <>
                  Create Account
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-ash-700/80 pt-4 text-xs text-muted">
            <span>Already have an account?</span>
            <button
              type="button"
              onClick={onNavigateLogin}
              className="font-semibold text-crimson-400 hover:text-crimson-300 focus:outline-none focus:underline"
            >
              Sign in
            </button>
          </div>
        </section>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center font-mono text-[11px] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-verified" aria-hidden="true" />
          Your cases and evidence remain strictly private to your account
        </p>
      </main>
    </div>
  );
}
