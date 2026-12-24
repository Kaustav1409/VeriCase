export type UserStatus = 'ACTIVE' | 'DISABLED';

export interface AuthUser {
  user_id: string;
  display_name: string;
  email: string;
  status: UserStatus;
  created_at: string;
  updated_at: string;
}

export interface AuthSession {
  token: string;
  expires_at: string;
}

export interface AuthResponse {
  user: AuthUser;
  session: AuthSession;
}

export interface AuthMeResponse {
  user: AuthUser;
}

export interface LogoutResponse {
  logged_out: boolean;
}

export type DocumentStatus = 'QUEUED' | 'EXTRACTING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export type AnswerStatus = 'ANSWERED' | 'PARTIAL' | 'CONFLICTING' | 'ABSTAINED';

export interface CaseRecord {
  case_id: string;
  owner_user_id?: string | null;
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
  results?: UploadFileResult[];
}

export type LoadSampleStatus = 'READY' | 'QUEUED' | 'PROCESSING' | 'PARTIAL';

export interface LoadSampleResponse {
  status: LoadSampleStatus;
  already_loaded: boolean;
  case: CaseRecord;
  documents: DocumentRecord[];
  results: UploadFileResult[];
  retried_document_ids: string[];
}

export type EvalActualStatus = AnswerStatus | 'ERROR';

export type EvalRunStatus =
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED'
  | 'INCOMPLETE';

export interface EvalQuestionOutcome {
  eval_id: string;
  category: string;
  question: string;
  expected_status: AnswerStatus;
  actual_status: EvalActualStatus;
  passed: boolean;
  status_matched: boolean;
  expected_docs_matched: boolean;
  substrings_matched: boolean;
  citations_valid: boolean;
  expected_docs: string[];
  cited_docs: string[];
  retrieved_docs: string[];
  expected_substrings: string[];
  missing_docs: string[];
  missing_substrings: string[];
  citation_count: number;
  recall_at_k: number | null;
  latency_ms: number;
  answer_text: string | null;
  uncertainty_notes: string | null;
  error_id: string | null;
  error_message: string | null;
}

export interface EvalSummaryMetrics {
  abstention_accuracy: number | null;
  false_abstention_rate: number | null;
  citation_validity: number | null;
  recall_at_k: number | null;
  median_latency_ms: number | null;
}

export interface EvalRunSummary {
  run_id: string;
  case_id: string;
  case_title: string;
  status: EvalRunStatus;
  started_at: string;
  completed_at: string;
  duration_ms: number;
  pacing_ms: number;
  total_questions: number;
  passed_count: number;
  failed_count: number;
  error_count: number;
  metrics: EvalSummaryMetrics;
  models: {
    embedding_model: string;
    llm_model: string;
  };
}

export interface EvalRunListItem {
  run_id: string;
  created_at: string;
  summary: EvalRunSummary;
}

export interface EvalRunDetail extends EvalRunListItem {
  results: EvalQuestionOutcome[];
}

export interface HealthResponse {
  status: string;
  database?: 'connected' | 'disconnected';
  db_latency_ms?: number | null;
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
