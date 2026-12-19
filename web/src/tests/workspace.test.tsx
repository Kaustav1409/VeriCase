import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseWorkspace } from '../pages/CaseWorkspace';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('CaseWorkspace 3-Pane Workbench', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('disables query composer when case has zero indexed documents', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/cases/case-1')) {
        return mockJsonResponse({
          case_id: 'case-1',
          title: 'Case 042 — Meridian Lab',
          description: '',
          created_at: '2026-12-19T10:00:00Z',
          updated_at: '2026-12-19T10:00:00Z',
          document_count: 0,
          indexed_count: 0,
        });
      }
      if (url.endsWith('/cases/case-1/documents')) {
        return mockJsonResponse({ documents: [] });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CaseWorkspace caseId="case-1" onBackToCases={() => undefined} />);

    await waitFor(() => {
      expect(screen.getByText('Case 042 — Meridian Lab')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Ask a question across case evidence')).toBeDisabled();
    expect(screen.getByText(/Upload and index at least one document/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('submits a question, renders clickable citation [1], highlights FR-21 sentence in Right Pane, and supports ABSTAINED + FAILED retry', async () => {
    const user = userEvent.setup();
    const excerptContent = '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab\n2026-10-14 22:14:09 EXIT Badge #4418 East Lab';
    const targetSentence = '2026-10-14 22:14:09 EXIT Badge #4418 East Lab';
    const hlStart = excerptContent.indexOf(targetSentence);
    const hlEnd = hlStart + targetSentence.length;

    let askCall = 0;
    const retrySpy = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/cases/case-1')) {
        return mockJsonResponse({
          case_id: 'case-1',
          title: 'Case 042 — Meridian Lab',
          description: '',
          created_at: '2026-12-19T10:00:00Z',
          updated_at: '2026-12-19T10:00:00Z',
          document_count: 2,
          indexed_count: 1,
        });
      }
      if (url.endsWith('/cases/case-1/documents')) {
        return mockJsonResponse({
          documents: [
            {
              document_id: 'doc-1',
              case_id: 'case-1',
              filename: 'badge_access.log',
              stored_name: 'u1.log',
              mime_type: 'text/plain',
              size_bytes: 512,
              status: 'INDEXED',
              error_message: null,
              page_count: null,
              segment_count: 2,
              uploaded_at: '2026-12-19T10:00:00Z',
              indexed_at: '2026-12-19T10:01:00Z',
            },
            {
              document_id: 'doc-2',
              case_id: 'case-1',
              filename: 'scan.pdf',
              stored_name: 'u2.pdf',
              mime_type: 'application/pdf',
              size_bytes: 2048,
              status: 'FAILED',
              error_message: 'No selectable text found.',
              page_count: null,
              segment_count: 0,
              uploaded_at: '2026-12-19T10:00:00Z',
              indexed_at: null,
            },
          ],
        });
      }
      if (url.endsWith('/cases/case-1/documents/doc-2/retry') && init?.method === 'POST') {
        retrySpy();
        return mockJsonResponse({ document_id: 'doc-2', status: 'QUEUED' }, 202);
      }
      if (url.endsWith('/cases/case-1/ask') && init?.method === 'POST') {
        askCall += 1;
        if (askCall === 1) {
          return mockJsonResponse({
            turn_id: 'turn-1',
            status: 'ANSWERED',
            answer_text: 'Badge #4418 exited East Lab at 22:14:09 [1].',
            uncertainty_notes: null,
            citations: [
              {
                citation_number: 1,
                segment_id: 'seg-1',
                document_id: 'doc-1',
                filename: 'badge_access.log',
                page_number: null,
                line_start: 1,
                line_end: 2,
                relevance_score: 0.91,
                supporting_sentence: targetSentence,
                highlight_start: hlStart,
                highlight_end: hlEnd,
              },
            ],
            excerpts: [
              {
                citation_number: 1,
                segment_id: 'seg-1',
                document_id: 'doc-1',
                filename: 'badge_access.log',
                location: 'Lines 1-2',
                content: excerptContent,
                supporting_sentence: targetSentence,
                highlight_start: hlStart,
                highlight_end: hlEnd,
              },
            ],
          });
        }
        return mockJsonResponse({
          turn_id: 'turn-2',
          status: 'ABSTAINED',
          answer_text: 'No vehicle license plate was found in the uploaded documents.',
          uncertainty_notes: 'Missing parking records.',
          citations: [],
          excerpts: [],
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CaseWorkspace caseId="case-1" onBackToCases={() => undefined} />);

    // Wait for documents to load; verify FAILED retry button works
    const retryBtn = await screen.findByRole('button', { name: /Retry/i });
    await user.click(retryBtn);
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // Ask a supported question
    const textarea = screen.getByLabelText('Ask a question across case evidence');
    await user.type(textarea, 'When did Badge #4418 exit East Lab?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));

    // Grounded answer + clickable citation pill + FR-21 <mark> highlight in Right Pane
    const citPill = await screen.findByRole('button', { name: 'Inspect citation 1' });
    await user.click(citPill);

    const mark = document.querySelector('mark');
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toBe(targetSentence);
    expect(screen.getByText('Lines 1-2')).toBeInTheDocument();

    // Ask an unanswerable question -> ABSTAINED state
    await user.type(textarea, 'What license plate left the parking lot?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));

    expect(await screen.findByText(/Insufficient Evidence \(Abstained\)/i)).toBeInTheDocument();
    expect(screen.getByText(/No supporting evidence excerpts/i)).toBeInTheDocument();
  });
});
