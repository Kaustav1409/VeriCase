import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CasesDashboard } from '../pages/CasesDashboard';
import { CaseWorkspace } from '../pages/CaseWorkspace';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Cinematic Forensic Investigation Workbench', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('renders Command Room hero and opens primary case via ENTER INVESTIGATION', async () => {
    const user = userEvent.setup();
    const onOpenCase = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return mockJsonResponse({
          status: 'ok',
          embedding_model: 'gemini-embedding-001',
          llm_model: 'gemini-3.5-flash-lite',
          queue: { pending: 0, inFlight: 0 },
        });
      }
      if (url.endsWith('/cases')) {
        return mockJsonResponse({
          cases: [
            {
              case_id: 'case-042',
              title: 'Case 042 — Meridian Lab After-Hours Access',
              description: 'Fictional lab access anomaly.',
              created_at: '2026-10-15T10:00:00Z',
              updated_at: '2026-10-15T10:05:00Z',
              document_count: 6,
              indexed_count: 6,
            },
          ],
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CasesDashboard onOpenCase={onOpenCase} onOpenEval={() => undefined} />);

    expect(await screen.findByText('EVERY CLUE HAS A STORY.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Case 042 — Meridian Lab After-Hours Access')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Enter Investigation/i }));
    expect(onOpenCase).toHaveBeenCalledWith('case-042');
  });

  it('navigates across Briefing, Evidence, Investigation Board, Timeline, and Findings with honest session-local notes and connections', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/cases/case-1')) {
        return mockJsonResponse({
          case_id: 'case-1',
          title: 'Case 042 — Meridian Lab',
          description: 'Unauthorized after-hours entry inquiry.',
          created_at: '2026-10-15T09:00:00Z',
          updated_at: '2026-10-15T10:00:00Z',
          document_count: 2,
          indexed_count: 2,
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
              uploaded_at: '2026-10-15T09:05:00Z',
              indexed_at: '2026-10-15T09:06:00Z',
            },
            {
              document_id: 'doc-2',
              case_id: 'case-1',
              filename: 'incident_report.pdf',
              stored_name: 'u2.pdf',
              mime_type: 'application/pdf',
              size_bytes: 4096,
              status: 'INDEXED',
              error_message: null,
              page_count: 3,
              segment_count: 3,
              uploaded_at: '2026-10-15T09:10:00Z',
              indexed_at: '2026-10-15T09:11:00Z',
            },
          ],
        });
      }
      return mockJsonResponse({}, 404);
    });

    render(<CaseWorkspace caseId="case-1" onBackToCases={() => undefined} />);
    await waitFor(() => {
      expect(screen.getByText('Case 042 — Meridian Lab')).toBeInTheDocument();
    });

    const viewNav = screen.getByLabelText('Case Investigation Views');

    // Briefing tab
    await user.click(within(viewNav).getByRole('button', { name: /^Briefing$/i }));
    expect(screen.getByText('Case Dossier Briefing')).toBeInTheDocument();
    expect(screen.getByText('Unauthorized after-hours entry inquiry.')).toBeInTheDocument();

    // Evidence Explorer tab + preview drawer
    await user.click(within(viewNav).getByRole('button', { name: /Evidence/i }));
    expect(screen.getByText('Forensic Artifact Archive')).toBeInTheDocument();
    await user.click(screen.getByText('badge_access.log'));
    expect(screen.getByLabelText('Document Preview Inspector')).toBeInTheDocument();

    // Investigation Board tab + explicit user-created connection
    await user.click(within(viewNav).getByRole('button', { name: /Investigation Board/i }));
    expect(screen.getByText(/Session Local · User-Created Layout/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Link Evidence/i }));
    await user.click(screen.getByText('badge_access.log'));
    await user.click(screen.getByText('incident_report.pdf'));
    expect(screen.getByText(/badge_access\.log → incident_report\.pdf/i)).toBeInTheDocument();

    // Timeline tab
    await user.click(within(viewNav).getByRole('button', { name: /^Timeline$/i }));
    expect(screen.getByText('Evidence Uploaded: badge_access.log')).toBeInTheDocument();
    expect(screen.getByText('Indexed for Hybrid Search: incident_report.pdf')).toBeInTheDocument();

    // Findings tab + local investigator note
    await user.click(within(viewNav).getByRole('button', { name: /^Findings$/i }));
    const noteBox = screen.getByLabelText('Add investigator note');
    await user.type(noteBox, 'Cross-check Badge #4418 against CCTV gap.');
    await user.click(screen.getByRole('button', { name: /Save Note/i }));
    expect(screen.getByText('Cross-check Badge #4418 against CCTV gap.')).toBeInTheDocument();
  });
});
