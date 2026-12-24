import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Fingerprint, LogOut, Mail, User } from 'lucide-react';
import { useOptionalAuth } from '../auth/AuthContext';

export function UserProfileMenu() {
  const auth = useOptionalAuth();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!auth || auth.status !== 'authenticated' || !auth.user) {
    return null;
  }

  const { user, logout } = auth;

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      setOpen(false);
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account menu for ${user.display_name}`}
        className="inline-flex items-center gap-2 rounded-full border border-ash-700 bg-obsidian-900/95 px-2.5 py-1 text-xs text-ivory transition-colors hover:border-crimson-500/70 focus:outline-none focus:ring-2 focus:ring-crimson-500"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full border border-crimson-500/50 bg-crimson-950/80 text-crimson-400">
          <User className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="max-w-[120px] truncate font-medium text-ivory">{user.display_name}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Investigator profile"
          className="absolute right-0 mt-2 w-72 rounded-xl border border-ash-700 bg-obsidian-900 p-4 shadow-dossier backdrop-blur-xl"
        >
          <div className="border-b border-ash-700/80 pb-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-crimson-400">
              Authenticated Investigator
            </p>
            <p className="mt-1 truncate text-sm font-bold text-ivory" title={user.display_name}>
              {user.display_name}
            </p>
            <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted" title={user.email}>
              <Mail className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">{user.email}</span>
            </p>
          </div>

          <div className="mt-3 rounded-lg border border-ash-700/80 bg-obsidian-950/90 p-2.5">
            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted">
              <Fingerprint className="h-3 w-3 text-crimson-400" aria-hidden="true" />
              Unique User ID
            </p>
            <p
              data-testid="profile-user-id"
              className="mt-1 break-all font-mono text-[11px] text-ink select-all"
            >
              {user.user_id}
            </p>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-crimson-500/60 bg-crimson-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-ivory transition-colors hover:bg-crimson-600 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-crimson-400"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {loggingOut ? 'Signing Out...' : 'Sign Out'}
          </button>
        </div>
      )}
    </div>
  );
}
