import { clearAuthToken, getAuthToken } from '../auth/tokenStorage';
import type {
  ApiErrorPayload,
  AskResponse,
  AuthMeResponse,
  AuthResponse,
  CaseRecord,
  DocumentRecord,
  EvalRunDetail,
  EvalRunListItem,
  HealthResponse,
  LoadSampleResponse,
  LogoutResponse,
  UploadFileResult,
} from './types';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorId: string,
    message: string,
    public readonly results?: UploadFileResult[],
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '/api';

type UnauthorizedListener = (message: string) => void;
let unauthorizedListener: UnauthorizedListener | null = null;

export function setUnauthorizedHandler(listener: UnauthorizedListener | null): void {
  unauthorizedListener = listener;
}

interface RequestOptions extends RequestInit {
  /** Whether to attach the Bearer token when present. Defaults to true for operational endpoints. */
  auth?: boolean;
  /** Whether a 401 should trigger the global session-expired handler. Defaults to true when auth=true. */
  notifyUnauthorized?: boolean;
}

async function requestJson<T>(path: string, options?: RequestOptions): Promise<T> {
  const { auth = true, notifyUnauthorized = auth, ...init } = options ?? {};

  const headers = new Headers(init.headers);
  if (auth) {
    const token = getAuthToken();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiClientError(
      0,
      'ERR-NETWORK',
      'Cannot reach the VeriCase server. Ensure the backend is running and try again.',
    );
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const payload = data as Partial<ApiErrorPayload> | null;
    const message = payload?.message ?? `Request failed (${res.status}). Please try again.`;
    if (res.status === 401 && notifyUnauthorized) {
      clearAuthToken();
      unauthorizedListener?.(message);
    }
    throw new ApiClientError(
      res.status,
      payload?.error_id ?? 'ERR-HTTP',
      message,
      payload?.results,
    );
  }

  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/health', { auth: false, notifyUnauthorized: false });
  },

  register(displayName: string, email: string, password: string): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/auth/register', {
      method: 'POST',
      auth: false,
      notifyUnauthorized: false,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name: displayName,
        email,
        password,
      }),
    });
  },

  login(email: string, password: string): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/auth/login', {
      method: 'POST',
      auth: false,
      notifyUnauthorized: false,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  },

  logout(): Promise<LogoutResponse> {
    return requestJson<LogoutResponse>('/auth/logout', {
      method: 'POST',
      auth: true,
      notifyUnauthorized: false,
    });
  },

  getMe(): Promise<AuthMeResponse> {
    return requestJson<AuthMeResponse>('/auth/me', {
      auth: true,
      notifyUnauthorized: false,
    });
  },

  async listCases(): Promise<CaseRecord[]> {
    const data = await requestJson<{ cases: CaseRecord[] }>('/cases');
    return data.cases;
  },

  createCase(title: string, description = ''): Promise<CaseRecord> {
    return requestJson<CaseRecord>('/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, description }),
    });
  },

  getCase(caseId: string): Promise<CaseRecord> {
    return requestJson<CaseRecord>(`/cases/${encodeURIComponent(caseId)}`);
  },

  updateCase(
    caseId: string,
    patch: { title?: string; description?: string },
  ): Promise<CaseRecord> {
    return requestJson<CaseRecord>(`/cases/${encodeURIComponent(caseId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  deleteCase(caseId: string): Promise<{ deleted: true; case_id: string }> {
    return requestJson<{ deleted: true; case_id: string }>(`/cases/${encodeURIComponent(caseId)}`, {
      method: 'DELETE',
    });
  },

  async listDocuments(caseId: string): Promise<DocumentRecord[]> {
    const data = await requestJson<{ documents: DocumentRecord[] }>(
      `/cases/${encodeURIComponent(caseId)}/documents`,
    );
    return data.documents;
  },

  async uploadDocuments(caseId: string, files: File[]): Promise<UploadFileResult[]> {
    const form = new FormData();
    for (const file of files) {
      form.append('files', file);
    }
    const data = await requestJson<{ results: UploadFileResult[] }>(
      `/cases/${encodeURIComponent(caseId)}/documents`,
      {
        method: 'POST',
        body: form,
      },
    );
    return data.results;
  },

  retryDocument(caseId: string, docId: string): Promise<{ document_id: string; status: 'QUEUED' }> {
    return requestJson<{ document_id: string; status: 'QUEUED' }>(
      `/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(docId)}/retry`,
      { method: 'POST' },
    );
  },

  deleteDocument(caseId: string, docId: string): Promise<{ deleted: true; document_id: string }> {
    return requestJson<{ deleted: true; document_id: string }>(
      `/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(docId)}`,
      { method: 'DELETE' },
    );
  },

  askQuestion(caseId: string, question: string): Promise<AskResponse> {
    return requestJson<AskResponse>(`/cases/${encodeURIComponent(caseId)}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
  },

  loadSampleCase(): Promise<LoadSampleResponse> {
    return requestJson<LoadSampleResponse>('/cases/load-sample', {
      method: 'POST',
    });
  },

  runEvaluation(caseId?: string): Promise<EvalRunDetail> {
    return requestJson<EvalRunDetail>('/eval/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(caseId ? { case_id: caseId } : {}),
    });
  },

  async listEvalRuns(): Promise<EvalRunListItem[]> {
    const data = await requestJson<{ runs: EvalRunListItem[] }>('/eval/runs');
    return data.runs;
  },

  getEvalRun(runId: string): Promise<EvalRunDetail> {
    return requestJson<EvalRunDetail>(`/eval/runs/${encodeURIComponent(runId)}`);
  },
};
