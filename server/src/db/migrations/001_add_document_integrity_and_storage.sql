-- Upgrade 3 Phase 2: Additive integrity & storage provider columns for documents.
-- Idempotent and backward-compatible with all existing indexed cases and documents.
-- Do not run against live databases without explicit deployment approval.

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS content_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS storage_provider VARCHAR(16) NOT NULL DEFAULT 'local';
