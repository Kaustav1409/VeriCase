import type { Request } from 'express';

export type UserStatus = 'ACTIVE' | 'DISABLED';

/**
 * Public-safe user identity. Never includes password_hash.
 */
export interface AuthUser {
  user_id: string;
  display_name: string;
  email: string;
  status: UserStatus;
  created_at: string;
  updated_at: string;
}

/**
 * Internal database user row (used only during credential verification).
 */
export interface UserRow extends AuthUser {
  password_hash: string;
}

export interface SessionRow {
  session_id: string;
  user_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authSessionId?: string;
}
