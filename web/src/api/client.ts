import type {
  ApiErrorPayload,
  AskResponse,
  CaseRecord,
  DocumentRecord,
  EvalRunDetail,
  EvalRunListItem,
  HealthResponse,
  LoadSampleResponse,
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

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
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
    throw new ApiClientError(
      res.status,
      payload?.error_id ?? 'ERR-HTTP',
      payload?.message ?? `Request failed (${res.status}). Please try again.`,
      payload?.results,
    );
  }

  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/health');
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
