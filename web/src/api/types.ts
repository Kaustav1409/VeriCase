export type DocumentStatus = 'QUEUED' | 'EXTRACTING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export type AnswerStatus = 'ANSWERED' | 'PARTIAL' | 'CONFLICTING' | 'ABSTAINED';

export interface CaseRecord {
  case_id: string;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
  document_count?: number;
  indexed_count?: number;
}

export interface DocumentRecord {
  document_id: string;
  case_id: string;
  filename: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  status: DocumentStatus;
  error_message: string | null;
  page_count: number | null;
  segment_count: number;
  uploaded_at: string;
  indexed_at: string | null;
}

export interface UploadFileResult {
  document_id?: string;
  filename: string;
  status: string;
  error_id?: string;
  message?: string;
}

export interface CitationItem {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  relevance_score: number;
  supporting_sentence: string | null;
  highlight_start: number | null;
  highlight_end: number | null;
}

export interface ExcerptItem {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  location: string;
  content: string;
  supporting_sentence: string | null;
  highlight_start: number | null;
  highlight_end: number | null;
}

export interface AskResponse {
  turn_id: string;
  status: AnswerStatus;
  answer_text: string;
  uncertainty_notes: string | null;
  citations: CitationItem[];
  excerpts: ExcerptItem[];
}

export interface ApiErrorPayload {
  error_id: string;
  message: string;
}

export interface HealthResponse {
  status: string;
  embedding_model: string;
  llm_model: string;
  queue: {
    pending: number;
    inFlight: number;
  };
}

export interface SessionTurn {
  id: string;
  question: string;
  createdAt: string;
  response?: AskResponse;
  error?: {
    error_id: string;
    message: string;
  };
}
