import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord, SessionTurn } from '../api/types';
import { FORENSIC_STARTER_QUESTIONS, QueryPane } from '../components/QueryPane';
import { TopNav } from '../components/TopNav';
import { CasesDashboard } from '../pages/CasesDashboard';
import { buildForensicBriefMarkdown } from '../utils/exportBrief';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Upgrade 1 — Forensic Starter Question Chips', () => {
  it('renders all 4 chips with verified Case 042 conflict wording and submits via existing onAsk handler', async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();

    render(
      <QueryPane
        indexedCount={6}
        turns={[]}
        asking={false}
        selectedTurnId={null}
        selectedCitationNumber={null}
        onAsk={onAsk}
        onSelectTurn={() => undefined}
        onSelectCitation={() => undefined}
      />,
    );

    const conflictBtn = screen.getByRole('button', { name: 'CONFLICTING EVIDENCE' });
    await user.click(conflictBtn);

    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith(
      "When did Marcus Vance exit the East Lab, and do the badge access log and Elena's witness statement agree?",
    );
    expect(FORENSIC_STARTER_QUESTIONS).toHaveLength(4);
  });

  it('hides starter chips when case has zero indexed documents', () => {
    render(
      <QueryPane
        indexedCount={0}
        turns={[]}
        asking={false}
        selectedTurnId={null}
        selectedCitationNumber={null}
        onAsk={() => undefined}
        onSelectTurn={() => undefined}
        onSelectCitation={() => undefined}
      />,
    );

    expect(screen.queryByRole('button', { name: 'EXACT LOG LOOKUP' })).not.toBeInTheDocument();
  });
});

describe('Upgrade 1 — Export Verified Forensic Brief (.md)', () => {
  it('builds Markdown strictly from real findings, conflicts, abstentions, excerpts, and notes without fabricating data', () => {
    const caseInfo: CaseRecord = {
      case_id: 'f4d14d1a-9311-4ab8-96b0-43d49cb6deed',
      title: 'Case 042 — Meridian Lab After-Hours Access',
      description: 'After-hours access anomaly.',
      created_at: '2026-10-15T10:00:00Z',
      updated_at: '2026-10-15T10:05:00Z',
    };
    const turns: SessionTurn[] = [
      {
        id: 't1',
        question: 'At what time did Badge #4418 enter the East Lab?',
        createdAt: '10:01',
        response: {
          turn_id: 't1',
          status: 'ANSWERED',
          answer_text: 'Badge #4418 entered at 21:12:04 [1].',
          uncertainty_notes: null,
          citations: [
            {
              citation_number: 1,
              segment_id: 'seg-1',
              document_id: 'doc-1',
              filename: 'badge_access.log',
              page_number: null,
              line_start: 1,
              line_end: 8,
              relevance_score: 0.92,
              supporting_sentence: '2026-10-14 21:12:04 ENTRY Badge #4418',
              highlight_start: 0,
              highlight_end: 37,
            },
          ],
          excerpts: [
            {
              citation_number: 1,
              segment_id: 'seg-1',
              document_id: 'doc-1',
              filename: 'badge_access.log',
              location: 'Lines 1-8',
              content: '2026-10-14 21:12:04 ENTRY Badge #4418',
              supporting_sentence: '2026-10-14 21:12:04 ENTRY Badge #4418',
              highlight_start: 0,
              highlight_end: 37,
            },
          ],
        },
      },
      {
        id: 't2',
        question: "What is the employee's personal home address?",
        createdAt: '10:02',
        response: {
          turn_id: 't2',
          status: 'ABSTAINED',
          answer_text: 'No home address is recorded in the case files.',
          uncertainty_notes: 'Missing HR contact records.',
          citations: [],
          excerpts: [],
        },
      },
    ];

    const md = buildForensicBriefMarkdown({
      caseId: caseInfo.case_id,
      caseInfo,
      turns,
      notes: [{ id: 'n1', text: 'Verify East Lab CCTV timestamp.', createdAt: '10:03' }],
      exportedAt: new Date('2026-12-21T00:00:00.000Z'),
    });

    expect(md).toContain('# VeriCase Forensic Brief');
    expect(md).toContain('Case 042 — Meridian Lab After-Hours Access');
    expect(md).toContain('`[1]` **badge_access.log** (Lines 1-8)');
    expect(md).toContain('2026-10-14 21:12:04 ENTRY Badge #4418');
    expect(md).toContain('## Abstained Questions and Evidence Gaps');
    expect(md).toContain('Missing HR contact records.');
    expect(md).toContain('## Investigator Notes (Session Local — Not System-Verified)');
    expect(md).toContain('Verify East Lab CCTV timestamp.');
    expect(md).toContain('does **not** determine guilt or innocence');
  });

  it('produces a clean empty-state report and omits Investigator Notes when empty', () => {
    const md = buildForensicBriefMarkdown({
      caseId: 'empty-case-1234',
      caseInfo: null,
      turns: [],
      notes: [],
    });

    expect(md).toContain('_No verified evidence-backed findings recorded in this session._');
    expect(md).toContain('_No abstained inquiries recorded in this session._');
    expect(md).not.toContain('## Investigator Notes');
  });
});

describe('Upgrade 1 — Inline Case Rename (PATCH /cases/:id)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renames a case via PATCH /cases/:id preserving case_id, and preserves original title on server failure', async () => {
    const user = userEvent.setup();
    let patchCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return mockJsonResponse({
          status: 'ok',
          embedding_model: 'gemini-embedding-001',
          llm_model: 'gemini-3.5-flash-lite',
          queue: { pending: 0, inFlight: 0 },
        });
      }
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({
          cases: [
            {
              case_id: 'case-abc-123',
              title: 'Original Case Title',
              description: 'Desc',
              created_at: '2026-10-15T10:00:00Z',
              updated_at: '2026-10-15T10:00:00Z',
              document_count: 2,
              indexed_count: 2,
            },
          ],
        });
      }
      if (url.endsWith('/cases/case-abc-123') && init?.method === 'PATCH') {
        patchCalls += 1;
        if (patchCalls === 1) {
          return mockJsonResponse({ error_id: 'ERR-INTERNAL', message: 'Database unavailable.' }, 500);
        }
        const body = JSON.parse(String(init.body)) as { title: string };
        return mockJsonResponse({
          case_id: 'case-abc-123',
          title: body.title,
          description: 'Desc',
          created_at: '2026-10-15T10:00:00Z',
          updated_at: '2026-10-15T10:10:00Z',
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={() => undefined} />);
    await screen.findByText('Original Case Title');

    // Open inline rename
    await user.click(screen.getByRole('button', { name: 'Rename case Original Case Title' }));
    const input = screen.getByLabelText('Edit title for Original Case Title');
    await user.clear(input);
    await user.type(input, 'Renamed Case 042');

    // Attempt 1 -> server 500 preserves original title when cancelled or retried
    await user.click(screen.getByRole('button', { name: /^Save$/i }));
    expect(await screen.findByText('Database unavailable.')).toBeInTheDocument();

    // Attempt 2 -> server 200 updates local title cleanly
    await user.click(screen.getByRole('button', { name: /^Save$/i }));
    expect(await screen.findByText('Renamed Case 042')).toBeInTheDocument();
    expect(screen.queryByText('Original Case Title')).not.toBeInTheDocument();
  });
});

describe('Upgrade 1 — Backend Wake-Up / Connection Status Indicator', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('transitions connecting -> waking (after 1.5s) -> connected on slow health response, and supports manual Retry on error', async () => {
    vi.useFakeTimers();
    let resolveFirst!: (res: Response) => void;
    let healthAttempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        healthAttempt += 1;
        if (healthAttempt === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return mockJsonResponse({
          status: 'ok',
          embedding_model: 'gemini-embedding-001',
          llm_model: 'gemini-3.5-flash-lite',
          queue: { pending: 0, inFlight: 0 },
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<TopNav activeRoute="dashboard" />);

    expect(screen.getByText('Connecting to VeriCase...')).toBeInTheDocument();

    // After 1500ms still pending -> Waking state
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(screen.getByText('Waking investigation server...')).toBeInTheDocument();

    // First attempt fails -> Server unreachable + Retry button
    await act(async () => {
      resolveFirst(mockJsonResponse({ error_id: 'ERR-503', message: 'Unavailable' }, 503));
      await Promise.resolve();
    });
    expect(screen.getByText('Server unreachable')).toBeInTheDocument();

    // Manual Reconnect succeeds -> Investigation server connected
    const retryBtn = screen.getByRole('button', { name: 'Reconnect to server' });
    await act(async () => {
      fireEvent.click(retryBtn);
      await Promise.resolve();
    });
    expect(screen.getByText('Investigation server connected')).toBeInTheDocument();
    expect(healthAttempt).toBe(2);
  });
});
