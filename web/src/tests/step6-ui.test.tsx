import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvalQuestionOutcome, EvalRunDetail, EvalRunListItem } from '../api/types';
import { App } from '../App';
import { clearAuthToken, setAuthToken } from '../auth/tokenStorage';
import { CasesDashboard } from '../pages/CasesDashboard';
import { EvalScoreboard } from '../pages/EvalScoreboard';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeTwelveResults(overrides: Partial<Record<string, Partial<EvalQuestionOutcome>>> = {}): EvalQuestionOutcome[] {
  const ids = Array.from({ length: 12 }, (_, i) => `EVAL-${String(i + 1).padStart(2, '0')}`);
  return ids.map((eval_id, idx) => {
    const isAbstain = eval_id === 'EVAL-07' || eval_id === 'EVAL-08';
    const base: EvalQuestionOutcome = {
      eval_id,
      category: isAbstain ? 'abstention_missing_fact' : 'exact_id',
      question: `Benchmark question for ${eval_id}`,
      expected_status: isAbstain ? 'ABSTAINED' : 'ANSWERED',
      actual_status: isAbstain ? 'ABSTAINED' : 'ANSWERED',
      passed: true,
      status_matched: true,
      expected_docs_matched: true,
      substrings_matched: true,
      citations_valid: true,
      expected_docs: isAbstain ? [] : ['badge_access.log'],
      cited_docs: isAbstain ? [] : ['badge_access.log'],
      retrieved_docs: isAbstain ? [] : ['badge_access.log'],
      expected_substrings: isAbstain ? [] : ['21:12'],
      missing_docs: [],
      missing_substrings: [],
      citation_count: isAbstain ? 0 : 1,
      recall_at_k: isAbstain ? null : 1,
      latency_ms: 100 + idx * 10,
      answer_text: isAbstain ? 'Insufficient evidence.' : 'Verified answer [1].',
      uncertainty_notes: null,
      error_id: null,
      error_message: null,
    };
    return { ...base, ...(overrides[eval_id] ?? {}) };
  });
}

function makeRunDetail(
  runId: string,
  overrides: Partial<EvalRunDetail['summary']> = {},
  resultsOverride?: EvalQuestionOutcome[],
): EvalRunDetail {
  const results = resultsOverride ?? makeTwelveResults();
  return {
    run_id: runId,
    created_at: '2026-10-15T10:00:00.000Z',
    summary: {
      run_id: runId,
      case_id: 'case-042-id',
      case_title: 'Case 042 — Meridian Lab After-Hours Access',
      status: 'COMPLETED',
      started_at: '2026-10-15T09:59:40.000Z',
      completed_at: '2026-10-15T10:00:00.000Z',
      duration_ms: 20000,
      pacing_ms: 1500,
      total_questions: results.length,
      passed_count: results.filter((r) => r.passed).length,
      failed_count: results.filter((r) => !r.passed).length,
      error_count: results.filter((r) => r.actual_status === 'ERROR').length,
      metrics: {
        abstention_accuracy: 1,
        false_abstention_rate: 0,
        citation_validity: 1,
        recall_at_k: 0.95,
        median_latency_ms: 155,
      },
      models: {
        embedding_model: 'gemini-embedding-001',
        llm_model: 'gemini-2.5-flash',
      },
      ...overrides,
    },
    results,
  };
}

describe('Step 6.4 — Dashboard Sample Case 042 Loader', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('calls POST /cases/load-sample, prevents duplicate clicks while loading, shows already-loaded READY state, and navigates into Case 042', async () => {
    const user = userEvent.setup();
    const onOpenCase = vi.fn();
    let resolveLoad!: (res: Response) => void;
    let loadCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ cases: [] });
      }
      if (url.endsWith('/cases/load-sample') && init?.method === 'POST') {
        loadCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveLoad = resolve;
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={onOpenCase} onOpenEval={() => undefined} />);

    const loadButtons = await screen.findAllByRole('button', { name: /Load Demo Case 042/i });
    await user.click(loadButtons[0]);

    // Button enters loading/disabled state and blocks duplicate clicks
    const busyBtn = await screen.findByRole('button', { name: /Loading Case 042/i });
    expect(busyBtn).toBeDisabled();
    expect(busyBtn).toHaveAttribute('aria-busy', 'true');
    await user.click(busyBtn);
    expect(loadCalls).toBe(1);

    resolveLoad(
      mockJsonResponse(
        {
          status: 'READY',
          already_loaded: true,
          case: {
            case_id: 'case-042-id',
            title: 'Case 042 — Meridian Lab After-Hours Access',
            description: 'Demo',
            created_at: '2026-10-15T10:00:00Z',
            updated_at: '2026-10-15T10:00:00Z',
            document_count: 6,
            indexed_count: 6,
          },
          documents: [
            {
              document_id: 'd1',
              case_id: 'case-042-id',
              filename: 'incident_report.pdf',
              stored_name: 'u1.pdf',
              mime_type: 'application/pdf',
              size_bytes: 5756,
              status: 'INDEXED',
              error_message: null,
              page_count: 3,
              segment_count: 3,
              uploaded_at: '2026-10-15T10:00:00Z',
              indexed_at: '2026-10-15T10:00:05Z',
            },
          ],
          results: [],
          retried_document_ids: [],
        },
        200,
      ),
    );

    expect(
      await screen.findByText(/Demo Case 042 Already Loaded & Ready/i),
    ).toBeInTheDocument();
    expect(screen.getByText('incident_report.pdf')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Open Case 042/i }));
    expect(onOpenCase).toHaveBeenCalledWith('case-042-id');
  });

  it('displays PARTIAL sample load state with rejected file details and handles 500 ERR-SAMPLE-MISSING failures', async () => {
    const user = userEvent.setup();
    let attempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ cases: [] });
      }
      if (url.endsWith('/cases/load-sample') && init?.method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return mockJsonResponse(
            {
              error_id: 'ERR-SAMPLE-MISSING',
              message: 'Sample Case 042 files are missing.',
            },
            500,
          );
        }
        return mockJsonResponse(
          {
            status: 'PARTIAL',
            already_loaded: false,
            case: {
              case_id: 'case-042-id',
              title: 'Case 042 — Meridian Lab After-Hours Access',
              description: '',
              created_at: '2026-10-15T10:00:00Z',
              updated_at: '2026-10-15T10:00:00Z',
              document_count: 5,
              indexed_count: 5,
            },
            documents: [],
            results: [
              {
                filename: 'team_chat.txt',
                status: 'REJECTED',
                error_id: 'ERR-SAMPLE-CONFLICT',
                message: 'Existing document "team_chat.txt" has different content and was preserved.',
              },
            ],
            retried_document_ids: [],
          },
          200,
        );
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={() => undefined} />);
    const loadBtns = await screen.findAllByRole('button', { name: /Load Demo Case 042/i });
    await user.click(loadBtns[0]);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/ERR-SAMPLE-MISSING/);

    // Retry -> PARTIAL with ERR-SAMPLE-CONFLICT details
    await user.click(within(alert).getByRole('button', { name: /Retry/i }));
    expect(
      await screen.findByText(/Demo Case 042 Partially Loaded — Review Issues/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/ERR-SAMPLE-CONFLICT/)).toBeInTheDocument();
  });
});

describe('Step 6.4 — /eval Evaluation Scoreboard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('loads cases and history on mount, renders KPI cards + all 12 benchmark rows, and switches to a historical run via GET /eval/runs/:runId', async () => {
    const user = userEvent.setup();
    const latestRun = makeRunDetail('11111111-1111-4111-8111-111111111111');
    const olderResults = makeTwelveResults({
      'EVAL-09': {
        actual_status: 'ANSWERED',
        passed: false,
        status_matched: false,
        missing_docs: ['badge_access.log'],
      },
    });
    const olderRun = makeRunDetail(
      '22222222-2222-4222-8222-222222222222',
      {
        status: 'COMPLETED_WITH_ERRORS',
        passed_count: 11,
        failed_count: 1,
        error_count: 0,
        metrics: {
          abstention_accuracy: 1,
          false_abstention_rate: 0,
          citation_validity: 1,
          recall_at_k: null,
          median_latency_ms: 210,
        },
      },
      olderResults,
    );

    const historyList: EvalRunListItem[] = [
      { run_id: latestRun.run_id, created_at: latestRun.created_at, summary: latestRun.summary },
      { run_id: olderRun.run_id, created_at: '2026-10-14T10:00:00.000Z', summary: olderRun.summary },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/cases')) {
        return mockJsonResponse({
          cases: [
            {
              case_id: 'case-042-id',
              title: 'Case 042 — Meridian Lab After-Hours Access',
              description: '',
              created_at: '2026-10-15T10:00:00Z',
              updated_at: '2026-10-15T10:00:00Z',
              document_count: 6,
              indexed_count: 6,
            },
          ],
        });
      }
      if (url.endsWith('/eval/runs')) {
        return mockJsonResponse({ runs: historyList });
      }
      if (url.endsWith(`/eval/runs/${latestRun.run_id}`)) {
        return mockJsonResponse(latestRun);
      }
      if (url.endsWith(`/eval/runs/${olderRun.run_id}`)) {
        return mockJsonResponse(olderRun);
      }
      return mockJsonResponse({}, 404);
    });

    render(<EvalScoreboard onBackToCases={() => undefined} onOpenCase={() => undefined} />);

    // KPI cards for latest run
    expect(await screen.findByText('12 / 12')).toBeInTheDocument();
    expect(screen.getByText('95.0%')).toBeInTheDocument();
    expect(screen.getByText('155 ms')).toBeInTheDocument();
    expect(screen.getByText('Viewing Latest Run')).toBeInTheDocument();

    // All 12 benchmark question rows present in desktop table
    const table = screen.getByRole('table');
    for (let i = 1; i <= 12; i += 1) {
      const id = `EVAL-${String(i).padStart(2, '0')}`;
      expect(within(table).getByText(id)).toBeInTheDocument();
    }

    // Select historical run -> loads via GET /eval/runs/:runId, shows N/A for null Recall@K, and FAIL badge
    const historyPanel = screen.getByLabelText('Evaluation Run History');
    await user.click(within(historyPanel).getByRole('button', { name: /22222222/i }));

    expect(await screen.findByText('Viewing Historical Run')).toBeInTheDocument();
    expect(screen.getByText('11 / 12')).toBeInTheDocument();
    const kpiSection = screen.getByLabelText('Evaluation Summary Metrics');
    expect(within(kpiSection).getByText('N/A')).toBeInTheDocument();
    expect(within(table).getByText('FAIL')).toBeInTheDocument();
  });

  it('runs POST /eval/run with loading state, handles 409 busy feedback, and displays FAILED run with N/A metrics honestly', async () => {
    const user = userEvent.setup();
    let runAttempt = 0;
    let resolveRun!: (res: Response) => void;

    const failedResults = makeTwelveResults({
      'EVAL-01': {
        actual_status: 'ERROR',
        passed: false,
        status_matched: false,
        citations_valid: false,
        recall_at_k: null,
        error_id: 'ERR-07',
        error_message: 'AI response service is temporarily unavailable.',
      },
    });
    const failedRun = makeRunDetail(
      '33333333-3333-4333-8333-333333333333',
      {
        status: 'FAILED',
        passed_count: 0,
        failed_count: 12,
        error_count: 12,
        metrics: {
          abstention_accuracy: 0,
          false_abstention_rate: 0,
          citation_validity: 0,
          recall_at_k: null,
          median_latency_ms: 42,
        },
      },
      failedResults,
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases')) {
        return mockJsonResponse({
          cases: [
            {
              case_id: 'case-042-id',
              title: 'Case 042 — Meridian Lab After-Hours Access',
              description: '',
              created_at: '2026-10-15T10:00:00Z',
              updated_at: '2026-10-15T10:00:00Z',
              document_count: 6,
              indexed_count: 6,
            },
          ],
        });
      }
      if (url.endsWith('/eval/runs')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url.endsWith('/eval/run') && init?.method === 'POST') {
        runAttempt += 1;
        if (runAttempt === 1) {
          return mockJsonResponse(
            {
              error_id: 'ERR-EVAL-BUSY',
              message: 'An evaluation run is already in progress for this case.',
            },
            409,
          );
        }
        return new Promise<Response>((resolve) => {
          resolveRun = resolve;
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<EvalScoreboard onBackToCases={() => undefined} onOpenCase={() => undefined} />);

    // Initially no run -> KPI cards show N/A (never invented 0% or 100%)
    await waitFor(() => {
      expect(screen.getByText(/No persisted evaluation runs yet/i)).toBeInTheDocument();
    });
    const kpiSection = screen.getByLabelText('Evaluation Summary Metrics');
    expect(within(kpiSection).getAllByText('N/A').length).toBeGreaterThanOrEqual(5);

    // Attempt 1 -> 409 ERR-EVAL-BUSY feedback
    await user.click(screen.getByRole('button', { name: /Run Evaluation/i }));
    const busyAlert = await screen.findByRole('alert');
    expect(busyAlert).toHaveTextContent(/Evaluation Already Running \(ERR-EVAL-BUSY\)/i);

    // Attempt 2 -> Loading/disabled state, then FAILED run persisted
    await user.click(screen.getByRole('button', { name: /Run Evaluation/i }));
    const runningBtn = await screen.findByRole('button', { name: /Running Evaluation/i });
    expect(runningBtn).toBeDisabled();
    expect(runningBtn).toHaveAttribute('aria-busy', 'true');

    resolveRun(mockJsonResponse(failedRun, 200));

    expect(await screen.findByText('0 / 12')).toBeInTheDocument();
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('ERROR').length).toBeGreaterThanOrEqual(2);
    expect(within(table).getByText(/\[ERR-07\]/)).toBeInTheDocument();
  });

  it('routes directly to /eval in App.tsx when authenticated', async () => {
    setAuthToken('tok_eval_route_test');
    window.history.pushState({}, '', '/eval');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return mockJsonResponse({
          user: {
            user_id: '00000000-0000-4000-8000-000000000001',
            display_name: 'Test Investigator',
            email: 'test@vericase.local',
            status: 'ACTIVE',
            created_at: '2026-12-24T00:00:00.000Z',
            updated_at: '2026-12-24T00:00:00.000Z',
          },
        });
      }
      if (url.endsWith('/cases')) return mockJsonResponse({ cases: [] });
      if (url.endsWith('/eval/runs')) return mockJsonResponse({ runs: [] });
      return mockJsonResponse({}, 404);
    });

    try {
      render(<App />);
      expect(await screen.findByText('Case 042 Forensic Evaluation')).toBeInTheDocument();
    } finally {
      clearAuthToken();
    }
  });
});

describe('Step 6.6 — M-01 Sample Loader Polling Resilience', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function makeQueuedSampleResponse() {
    return {
      status: 'QUEUED',
      already_loaded: false,
      case: {
        case_id: 'case-042-poll',
        title: 'Case 042 — Meridian Lab After-Hours Access',
        description: '',
        created_at: '2026-10-15T10:00:00Z',
        updated_at: '2026-10-15T10:00:00Z',
        document_count: 1,
        indexed_count: 0,
      },
      documents: [
        {
          document_id: 'd1',
          case_id: 'case-042-poll',
          filename: 'badge_access.log',
          stored_name: 'u1.log',
          mime_type: 'text/plain',
          size_bytes: 490,
          status: 'QUEUED',
          error_message: null,
          page_count: null,
          segment_count: 0,
          uploaded_at: '2026-10-15T10:00:00Z',
          indexed_at: null,
        },
      ],
      results: [{ document_id: 'd1', filename: 'badge_access.log', status: 'QUEUED' }],
      retried_document_ids: [],
    };
  }

  it('resets failure count after a successful poll and refreshes cases on normal completion', async () => {
    vi.useFakeTimers();
    let pollCalls = 0;
    let listCasesCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        listCasesCalls += 1;
        return mockJsonResponse({ cases: [] });
      }
      if (url.endsWith('/cases/load-sample') && init?.method === 'POST') {
        return mockJsonResponse(makeQueuedSampleResponse(), 201);
      }
      if (url.endsWith('/cases/case-042-poll/documents')) {
        pollCalls += 1;
        // Calls 1-3 fail, call 4 succeeds (resets counter), calls 5-7 fail, call 8 completes INDEXED
        if (pollCalls <= 3 || (pollCalls >= 5 && pollCalls <= 7)) {
          return mockJsonResponse({ error_id: 'ERR-503', message: 'Transient error' }, 503);
        }
        if (pollCalls === 4) {
          return mockJsonResponse({
            documents: [{ ...makeQueuedSampleResponse().documents[0], status: 'EXTRACTING' }],
          });
        }
        return mockJsonResponse({
          documents: [{ ...makeQueuedSampleResponse().documents[0], status: 'INDEXED' }],
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={() => undefined} />);
    await act(async () => {
      await Promise.resolve();
    });

    const loadBtn = screen.getAllByRole('button', { name: /Load Demo Case 042/i })[0];
    await act(async () => {
      fireEvent.click(loadBtn);
    });
    expect(screen.getByText(/Demo Case 042 Indexing In Progress/i)).toBeInTheDocument();

    const casesBeforeComplete = listCasesCalls;

    // 8 ticks: 3 failures -> 1 success (resets count!) -> 3 failures -> 1 completion
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    }

    expect(pollCalls).toBe(8);
    expect(screen.getByText(/Demo Case 042 Loaded & Ready/i)).toBeInTheDocument();
    expect(listCasesCalls).toBeGreaterThan(casesBeforeComplete);

    // Polling stopped after completion: advancing timers triggers no more document fetches
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(pollCalls).toBe(8);
  });

  it('stops polling after 5 consecutive failures and shows a visible retryable error alert', async () => {
    vi.useFakeTimers();
    let pollCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ cases: [] });
      }
      if (url.endsWith('/cases/load-sample') && init?.method === 'POST') {
        return mockJsonResponse(makeQueuedSampleResponse(), 201);
      }
      if (url.endsWith('/cases/case-042-poll/documents')) {
        pollCalls += 1;
        return mockJsonResponse({ error_id: 'ERR-503', message: 'Backend temporarily unreachable.' }, 503);
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={() => undefined} />);
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /Load Demo Case 042/i })[0]);
    });

    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    }

    expect(pollCalls).toBe(5);
    expect(screen.queryByText(/Demo Case 042 Indexing In Progress/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Demo Case 042 Status Check Interrupted/i)).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Backend temporarily unreachable/i);
    expect(within(alert).getByRole('button', { name: /Retry Status Check/i })).toBeInTheDocument();

    // Verify interval is cleared (no more calls after 5th failure)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(pollCalls).toBe(5);
  });

  it('stops polling immediately on HTTP 404 and clears polling on component unmount', async () => {
    vi.useFakeTimers();
    let pollCalls = 0;
    let return404 = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases') && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ cases: [] });
      }
      if (url.endsWith('/cases/load-sample') && init?.method === 'POST') {
        return mockJsonResponse(makeQueuedSampleResponse(), 201);
      }
      if (url.endsWith('/cases/case-042-poll/documents')) {
        pollCalls += 1;
        if (return404) {
          return mockJsonResponse({ error_id: 'ERR-13', message: 'Case not found.' }, 404);
        }
        return mockJsonResponse({ documents: makeQueuedSampleResponse().documents });
      }
      return mockJsonResponse({}, 404);
    });

    const { unmount } = render(<CasesDashboard onOpenCase={() => undefined} />);
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /Load Demo Case 042/i })[0]);
    });

    // Single tick hits 404 -> stops immediately without waiting for 5 failures
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(pollCalls).toBe(1);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/404/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(pollCalls).toBe(1);

    // Restart polling via Retry Status Check, then unmount -> interval must be cleared
    return404 = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: /Retry Status Check/i }));
    });
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(pollCalls).toBe(1);
  });
});
