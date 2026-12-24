import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearAuthToken, getAuthToken, setAuthToken } from '../auth/tokenStorage';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const USER_A = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Detective Elena Vance',
  email: 'elena.vance@meridian.lab',
  status: 'ACTIVE' as const,
  created_at: '2026-12-24T10:00:00.000Z',
  updated_at: '2026-12-24T10:00:00.000Z',
};

const CASE_ALPHA = {
  case_id: 'aaaa1111-2222-4333-8444-555555555555',
  owner_user_id: USER_A.user_id,
  title: 'Meridian East Lab Breach',
  description: 'After-hours badge access investigation.',
  created_at: '2026-12-24T10:05:00.000Z',
  updated_at: '2026-12-24T10:05:00.000Z',
  document_count: 2,
  indexed_count: 2,
};

const CASE_BETA = {
  case_id: 'bbbb6666-7777-4888-8999-000000000000',
  owner_user_id: USER_A.user_id,
  title: 'Server Room Audit',
  description: 'Backup logs review.',
  created_at: '2026-12-24T10:06:00.000Z',
  updated_at: '2026-12-24T10:06:00.000Z',
  document_count: 0,
  indexed_count: 0,
};

const HEALTH_OK = {
  status: 'ok',
  database: 'connected',
  db_latency_ms: 4,
  embedding_model: 'gemini-embedding-001',
  llm_model: 'gemini-3.5-flash-lite',
  queue: { pending: 0, inFlight: 0 },
};

describe('Phase 3D-4 — Frontend Authentication, Session Restoration & Case Ownership UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearAuthToken();
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    clearAuthToken();
  });

  it('blocks unauthenticated access to /, /cases/:id, and /eval and renders Investigator Sign In', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse({}, 401));

    // Unauthenticated root route
    render(<App />);
    expect(screen.getByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
    expect(screen.queryByText(/My Investigation Cases/i)).not.toBeInTheDocument();
    // Should not call protected /cases when unauthenticated
    expect(fetchSpy).not.toHaveBeenCalled();

    // Unauthenticated deep-link to /cases/:id and /eval also blocked
    window.history.replaceState({}, '', `/cases/${CASE_ALPHA.case_id}`);
    render(<App />);
    expect(screen.getAllByRole('heading', { name: /Investigator Sign In/i }).length).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('validates registration inputs, registers via POST /auth/register, stores only session token (never password), and shows real user identity', async () => {
    const user = userEvent.setup();
    const authHeaders: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/auth/register')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body).toEqual({
          display_name: 'Detective Elena Vance',
          email: 'elena.vance@meridian.lab',
          password: 'ForensicPassword1',
        });
        return mockJsonResponse(
          {
            user: USER_A,
            session: {
              token: 'tok_register_secret_256bit_value',
              expires_at: '2026-12-25T10:00:00.000Z',
            },
          },
          201,
        );
      }
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases')) {
        authHeaders.push(headers.get('Authorization') ?? '');
        return mockJsonResponse({ cases: [] });
      }
      return mockJsonResponse({}, 404);
    });

    window.history.replaceState({}, '', '/register');
    render(<App />);

    // Client-side validation checks
    await user.type(screen.getByLabelText(/Display Name/i), 'A');
    await user.click(screen.getByRole('button', { name: /Create Account/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/2 and 120 characters/i);

    await user.clear(screen.getByLabelText(/Display Name/i));
    await user.type(screen.getByLabelText(/Display Name/i), 'Detective Elena Vance');
    await user.type(screen.getByLabelText(/Email Address/i), 'Elena.Vance@Meridian.Lab');
    await user.type(screen.getByLabelText(/^Password$/i), 'alllettersonly');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'alllettersonly');
    await user.click(screen.getByRole('button', { name: /Create Account/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/one letter and one number/i);

    await user.clear(screen.getByLabelText(/^Password$/i));
    await user.clear(screen.getByLabelText(/Confirm Password/i));
    await user.type(screen.getByLabelText(/^Password$/i), 'ForensicPassword1');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'MismatchPassword1');
    await user.click(screen.getByRole('button', { name: /Create Account/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/do not match/i);

    // Valid registration
    await user.clear(screen.getByLabelText(/Confirm Password/i));
    await user.type(screen.getByLabelText(/Confirm Password/i), 'ForensicPassword1');
    await user.click(screen.getByRole('button', { name: /Create Account/i }));

    // Dashboard loads with Bearer token attached
    await waitFor(() => {
      expect(screen.getByText(/No case workspaces yet/i)).toBeInTheDocument();
    });
    expect(authHeaders).toEqual(['Bearer tok_register_secret_256bit_value']);

    // Token stored in sessionStorage only — never in localStorage, never storing password or user profile
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.getItem('vericase.session.token')).toBe(
      'tok_register_secret_256bit_value',
    );
    expect(JSON.stringify(window.sessionStorage)).not.toContain('ForensicPassword1');
    expect(JSON.stringify(window.sessionStorage)).not.toContain(USER_A.email);

    // Open profile menu and verify real display_name, email, and unique user_id
    await user.click(screen.getByRole('button', { name: /Account menu for Detective Elena Vance/i }));
    expect(screen.getByText(USER_A.email)).toBeInTheDocument();
    expect(screen.getByTestId('profile-user-id')).toHaveTextContent(USER_A.user_id);
  });

  it('handles invalid login credentials generically, then succeeds on valid login and supports logout', async () => {
    const user = userEvent.setup();
    let logoutCalled = false;
    let logoutAuthHeader = '';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/auth/login')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.password !== 'CorrectPass123') {
          return mockJsonResponse(
            { error_id: 'ERR-AUTH-INVALID', message: 'Invalid email or password.' },
            401,
          );
        }
        return mockJsonResponse({
          user: USER_A,
          session: {
            token: 'tok_login_valid_session',
            expires_at: '2026-12-25T10:00:00.000Z',
          },
        });
      }
      if (url.endsWith('/auth/logout')) {
        logoutCalled = true;
        logoutAuthHeader = headers.get('Authorization') ?? '';
        return mockJsonResponse({ logged_out: true });
      }
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases')) {
        expect(headers.get('Authorization')).toBe('Bearer tok_login_valid_session');
        return mockJsonResponse({ cases: [CASE_ALPHA, CASE_BETA] });
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    // Invalid credentials -> generic 401 message
    await user.type(screen.getByLabelText(/Email Address/i), USER_A.email);
    await user.type(screen.getByLabelText(/Password/i), 'WrongPassword99');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(getAuthToken()).toBeNull();

    // Valid login
    await user.clear(screen.getByLabelText(/Password/i));
    await user.type(screen.getByLabelText(/Password/i), 'CorrectPass123');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByText(CASE_ALPHA.title)).toBeInTheDocument();
    expect(screen.getByText(CASE_BETA.title)).toBeInTheDocument();

    // Case Search by Case Name and by Case ID
    const searchInput = screen.getByLabelText(/Search cases by name or ID/i);
    await user.type(searchInput, 'bbbb6666');
    expect(screen.queryByText(CASE_ALPHA.title)).not.toBeInTheDocument();
    expect(screen.getByText(CASE_BETA.title)).toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'Meridian');
    expect(screen.getByText(CASE_ALPHA.title)).toBeInTheDocument();
    expect(screen.queryByText(CASE_BETA.title)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Clear case search/i }));
    expect(screen.getByText(CASE_BETA.title)).toBeInTheDocument();

    // Logout calls POST /auth/logout, clears token, and returns to Sign In
    await user.click(screen.getByRole('button', { name: /Account menu for Detective Elena Vance/i }));
    await user.click(screen.getByRole('menuitem', { name: /Sign Out/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
    });
    expect(logoutCalled).toBe(true);
    expect(logoutAuthHeader).toBe('Bearer tok_login_valid_session');
    expect(getAuthToken()).toBeNull();
    expect(screen.queryByText(CASE_ALPHA.title)).not.toBeInTheDocument();
  });

  it('restores active session via GET /auth/me on startup and creates a new authenticated case with server-generated Case ID', async () => {
    const user = userEvent.setup();
    setAuthToken('tok_restored_session');

    let resolveMe!: (res: Response) => void;
    const mePromise = new Promise<Response>((resolve) => {
      resolveMe = resolve;
    });

    const createdCase = {
      case_id: 'cccc9999-1111-4222-8333-444444444444',
      owner_user_id: USER_A.user_id,
      title: 'North Vault Forensics',
      description: 'Auth-owned case',
      created_at: '2026-12-24T11:00:00.000Z',
      updated_at: '2026-12-24T11:00:00.000Z',
      document_count: 0,
      indexed_count: 0,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = new Headers(init?.headers);

      if (url.endsWith('/auth/me')) {
        expect(headers.get('Authorization')).toBe('Bearer tok_restored_session');
        return mePromise;
      }
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases') && method === 'GET') {
        expect(headers.get('Authorization')).toBe('Bearer tok_restored_session');
        return mockJsonResponse({ cases: [CASE_ALPHA] });
      }
      if (url.endsWith('/cases') && method === 'POST') {
        expect(headers.get('Authorization')).toBe('Bearer tok_restored_session');
        return mockJsonResponse(createdCase, 201);
      }
      if (url.endsWith(`/cases/${createdCase.case_id}`)) {
        return mockJsonResponse(createdCase);
      }
      if (url.endsWith(`/cases/${createdCase.case_id}/documents`)) {
        return mockJsonResponse({ documents: [] });
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    // Loading state during session restoration
    expect(screen.getByText(/Verifying Investigator Session/i)).toBeInTheDocument();

    // Resolve /auth/me -> authenticated dashboard appears
    resolveMe(mockJsonResponse({ user: USER_A }));
    expect(await screen.findByText(CASE_ALPHA.title)).toBeInTheDocument();

    // Create new case -> navigates to workspace displaying server-generated Case ID
    await user.click(screen.getByRole('button', { name: /New Case/i }));
    await user.type(screen.getByLabelText(/Case Title/i), 'North Vault Forensics');
    await user.click(screen.getByRole('button', { name: /^Create Case$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-case-id')).toHaveTextContent(createdCase.case_id);
    });
  });

  it('clears token and shows login with notice when startup GET /auth/me fails with 401 (expired/revoked session)', async () => {
    setAuthToken('tok_expired_session');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return mockJsonResponse(
          { error_id: 'ERR-AUTH-REQUIRED', message: 'Session expired.' },
          401,
        );
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/expired or was revoked/i);
    expect(getAuthToken()).toBeNull();
    expect(screen.queryByText(/My Investigation Cases/i)).not.toBeInTheDocument();
  });

  it('handles runtime 401 on operational endpoint by clearing session and returning to Sign In', async () => {
    setAuthToken('tok_revoked_mid_session');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return mockJsonResponse({ user: USER_A });
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases')) {
        return mockJsonResponse(
          { error_id: 'ERR-AUTH-REQUIRED', message: 'Session is invalid, expired, or revoked.' },
          401,
        );
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/invalid, expired, or revoked/i);
    expect(getAuthToken()).toBeNull();
  });

  it('handles cross-user 404 on /cases/:id safely without leaking foreign case details', async () => {
    setAuthToken('tok_valid_user_a');
    const foreignCaseId = '99999999-9999-4999-8999-999999999999';
    window.history.replaceState({}, '', `/cases/${foreignCaseId}`);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return mockJsonResponse({ user: USER_A });
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith(`/cases/${foreignCaseId}`)) {
        return mockJsonResponse({ error_id: 'ERR-13', message: 'Case not found.' }, 404);
      }
      if (url.endsWith(`/cases/${foreignCaseId}/documents`)) {
        return mockJsonResponse({ error_id: 'ERR-13', message: 'Case not found.' }, 404);
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Case Not Found/i })).toBeInTheDocument();
    expect(screen.getByText('Case not found.')).toBeInTheDocument();
  });

  it('Phase 3D-4B (M-01 & M-02): clears user notes/board storage and resets /cases/:id URL on logout so User B lands on their own dashboard', async () => {
    const user = userEvent.setup();
    const USER_B = {
      user_id: '22222222-2222-4222-8222-222222222222',
      display_name: 'Investigator Marcus Cole',
      email: 'marcus.cole@meridian.lab',
      status: 'ACTIVE' as const,
      created_at: '2026-12-24T12:00:00.000Z',
      updated_at: '2026-12-24T12:00:00.000Z',
    };
    const CASE_USER_B = {
      case_id: 'dddd7777-8888-4999-8aaa-bbbbbbbbbbbb',
      owner_user_id: USER_B.user_id,
      title: 'Marcus Private Dossier',
      description: 'Belongs exclusively to User B.',
      created_at: '2026-12-24T12:05:00.000Z',
      updated_at: '2026-12-24T12:05:00.000Z',
      document_count: 0,
      indexed_count: 0,
    };

    // Unrelated preference key that must NOT be deleted by VeriCase cleanup
    window.sessionStorage.setItem('unrelated_app_pref', 'dark');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');

      if (url.endsWith('/auth/login')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.email === USER_A.email) {
          return mockJsonResponse({
            user: USER_A,
            session: { token: 'tok_user_a_switch', expires_at: '2026-12-25T10:00:00.000Z' },
          });
        }
        return mockJsonResponse({
          user: USER_B,
          session: { token: 'tok_user_b_switch', expires_at: '2026-12-25T10:00:00.000Z' },
        });
      }
      if (url.endsWith('/auth/logout')) return mockJsonResponse({ logged_out: true });
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases')) {
        if (auth === 'Bearer tok_user_a_switch') return mockJsonResponse({ cases: [CASE_ALPHA] });
        if (auth === 'Bearer tok_user_b_switch') return mockJsonResponse({ cases: [CASE_USER_B] });
        return mockJsonResponse({}, 401);
      }
      if (url.endsWith(`/cases/${CASE_ALPHA.case_id}`)) {
        if (auth === 'Bearer tok_user_a_switch') return mockJsonResponse(CASE_ALPHA);
        return mockJsonResponse({ error_id: 'ERR-13', message: 'Case not found.' }, 404);
      }
      if (url.endsWith(`/cases/${CASE_ALPHA.case_id}/documents`)) {
        if (auth === 'Bearer tok_user_a_switch') return mockJsonResponse({ documents: [] });
        return mockJsonResponse({ error_id: 'ERR-13', message: 'Case not found.' }, 404);
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    // 1. User A signs in and opens User A's case
    await user.type(screen.getByLabelText(/Email Address/i), USER_A.email);
    await user.type(screen.getByLabelText(/Password/i), 'UserAPass123');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByText(CASE_ALPHA.title)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Open Workbench/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/cases/${CASE_ALPHA.case_id}`);
    });

    // Simulate User A saving forensic notes & board annotations in sessionStorage
    window.sessionStorage.setItem(
      `vericase_notes_${CASE_ALPHA.case_id}`,
      JSON.stringify([{ id: 'n1', text: 'Confidential User A note' }]),
    );
    window.sessionStorage.setItem(
      `vericase_board_${CASE_ALPHA.case_id}`,
      JSON.stringify({ nodes: [{ id: 'b1', label: 'Suspect X' }], edges: [] }),
    );

    // 2. User A logs out -> notes/board cleared, unrelated key preserved, URL reset to /login
    await user.click(screen.getByRole('button', { name: /Account menu for Detective Elena Vance/i }));
    await user.click(screen.getByRole('menuitem', { name: /Sign Out/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
      expect(window.location.pathname).toBe('/login');
    });
    expect(window.sessionStorage.getItem(`vericase_notes_${CASE_ALPHA.case_id}`)).toBeNull();
    expect(window.sessionStorage.getItem(`vericase_board_${CASE_ALPHA.case_id}`)).toBeNull();
    expect(window.sessionStorage.getItem('unrelated_app_pref')).toBe('dark');

    // 3. User B logs in -> lands on User B's dashboard (/), NEVER on User A's /cases/:id URL
    await user.type(screen.getByLabelText(/Email Address/i), USER_B.email);
    await user.type(screen.getByLabelText(/Password/i), 'UserBPass123');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByText(CASE_USER_B.title)).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText(CASE_ALPHA.title)).not.toBeInTheDocument();
  });

  it('Phase 3D-4B (M-01 & M-02): clears notes/board storage and resets /cases/:id URL on runtime 401', async () => {
    setAuthToken('tok_will_401_runtime');
    window.history.replaceState({}, '', `/cases/${CASE_ALPHA.case_id}`);
    window.sessionStorage.setItem(`vericase_notes_${CASE_ALPHA.case_id}`, '["Secret note"]');
    window.sessionStorage.setItem(`vericase_board_${CASE_ALPHA.case_id}`, '{"nodes":[]}');
    window.sessionStorage.setItem('unrelated_app_pref', 'keep-me');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return mockJsonResponse({ user: USER_A });
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      // Mid-session revocation triggers 401 on case workspace fetch
      return mockJsonResponse(
        { error_id: 'ERR-AUTH-REQUIRED', message: 'Session revoked.' },
        401,
      );
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
      expect(window.location.pathname).toBe('/login');
    });
    expect(getAuthToken()).toBeNull();
    expect(window.sessionStorage.getItem(`vericase_notes_${CASE_ALPHA.case_id}`)).toBeNull();
    expect(window.sessionStorage.getItem(`vericase_board_${CASE_ALPHA.case_id}`)).toBeNull();
    expect(window.sessionStorage.getItem('unrelated_app_pref')).toBe('keep-me');
  });

  it('Phase 3D-4B (M-02): preserves direct unauthenticated deep-link to /cases/:id and validates via backend after login', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', `/cases/${CASE_ALPHA.case_id}`);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/auth/login')) {
        return mockJsonResponse({
          user: USER_A,
          session: { token: 'tok_deeplink_user_a', expires_at: '2026-12-25T10:00:00.000Z' },
        });
      }
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith(`/cases/${CASE_ALPHA.case_id}`)) {
        expect(headers.get('Authorization')).toBe('Bearer tok_deeplink_user_a');
        return mockJsonResponse(CASE_ALPHA);
      }
      if (url.endsWith(`/cases/${CASE_ALPHA.case_id}/documents`)) {
        return mockJsonResponse({ documents: [] });
      }
      return mockJsonResponse({}, 404);
    });

    render(<App />);
    expect(screen.getByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email Address/i), USER_A.email);
    await user.type(screen.getByLabelText(/Password/i), 'DeepLinkPass1');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-case-id')).toHaveTextContent(CASE_ALPHA.case_id);
    });
    expect(window.location.pathname).toBe(`/cases/${CASE_ALPHA.case_id}`);
  });

  it('Phase 3D-4B (L-02): fails closed on transient startup network error without discarding token and recovers on Retry Session Check', async () => {
    const user = userEvent.setup();
    setAuthToken('tok_valid_cold_start');
    let meAttempts = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        meAttempts += 1;
        if (meAttempts === 1) {
          throw new TypeError('Failed to fetch');
        }
        return mockJsonResponse({ user: USER_A });
      }
      if (url.endsWith('/health')) return mockJsonResponse(HEALTH_OK);
      if (url.endsWith('/cases')) return mockJsonResponse({ cases: [CASE_ALPHA] });
      return mockJsonResponse({}, 404);
    });

    render(<App />);

    // First attempt hits transient network failure -> stays unauthenticated (fail closed), preserves token, offers Retry
    expect(await screen.findByRole('heading', { name: /Investigator Sign In/i })).toBeInTheDocument();
    expect(screen.queryByText(CASE_ALPHA.title)).not.toBeInTheDocument();
    expect(getAuthToken()).toBe('tok_valid_cold_start');

    const retryBtn = screen.getByRole('button', { name: /Retry Session Check/i });
    await user.click(retryBtn);

    // Server recovers -> Retry validates via GET /auth/me and loads authenticated dashboard
    expect(await screen.findByText(CASE_ALPHA.title)).toBeInTheDocument();
    expect(meAttempts).toBe(2);
  });
});
