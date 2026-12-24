-- Upgrade 3 Phase 3D-2: Additive authentication & ownership schema foundation.
-- Safe, idempotent, non-destructive. Existing cases, documents, segments, vectors,
-- and eval_runs remain completely intact with owner_user_id = NULL.
--
-- Rollback considerations:
--   Because this migration is strictly additive, existing code on commit 8295859
--   continues to run cleanly with these tables/columns present. No destructive rollback
--   is needed on code rollback. If tables/columns must ever be removed before any
--   production users exist:
--     ALTER TABLE eval_runs DROP COLUMN IF EXISTS owner_user_id;
--     ALTER TABLE cases DROP COLUMN IF EXISTS owner_user_id;
--     DROP TABLE IF EXISTS sessions;
--     DROP TABLE IF EXISTS users;
--   Never run destructive rollback once real user accounts or user-owned cases exist.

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

ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES users(user_id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_cases_owner_user_id ON cases(owner_user_id);

ALTER TABLE eval_runs
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_eval_runs_owner_user_id ON eval_runs(owner_user_id);
