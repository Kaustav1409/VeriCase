CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  user_id UUID PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  email VARCHAR(320) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS cases (
  case_id UUID PRIMARY KEY,
  owner_user_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cases_owner_user_id ON cases(owner_user_id);

CREATE TABLE IF NOT EXISTS documents (
  document_id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  content_sha256 CHAR(64),
  storage_provider VARCHAR(16) NOT NULL DEFAULT 'local',
  status VARCHAR(24) NOT NULL DEFAULT 'QUEUED',
  error_message TEXT,
  page_count INTEGER,
  segment_count INTEGER NOT NULL DEFAULT 0,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  indexed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_documents_case_id ON documents(case_id);

CREATE TABLE IF NOT EXISTS segments (
  segment_id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(document_id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  page_number INTEGER,
  line_start INTEGER,
  line_end INTEGER,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  embedding vector(__EMBEDDING_DIM__) NOT NULL,
  embedding_model_id TEXT NOT NULL,
  tsv tsvector NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_segments_case_id ON segments(case_id);
CREATE INDEX IF NOT EXISTS idx_segments_document_id ON segments(document_id);
CREATE INDEX IF NOT EXISTS idx_segments_tsv_gin ON segments USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_segments_embedding_hnsw
  ON segments USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS eval_runs (
  run_id UUID PRIMARY KEY,
  owner_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  summary_json JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eval_runs_owner_user_id ON eval_runs(owner_user_id);

CREATE TABLE IF NOT EXISTS eval_results (
  run_id UUID NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  eval_id VARCHAR(32) NOT NULL,
  expected_status VARCHAR(24) NOT NULL,
  actual_status VARCHAR(24) NOT NULL,
  passed BOOLEAN NOT NULL,
  details_json JSONB NOT NULL,
  PRIMARY KEY (run_id, eval_id)
);
