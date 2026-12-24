import crypto from 'node:crypto';
import type { DbExecutor } from '../db/pool.js';
import type { AuthUser, SessionRow, UserRow, UserStatus } from './types.js';

export interface ActiveSessionLookup {
  sessionId: string;
  user: AuthUser;
}

function toSafeUser(row: {
  user_id: string;
  display_name: string;
  email: string;
  status: string;
  created_at: string;
  updated_at: string;
}): AuthUser {
  return {
    user_id: row.user_id,
    display_name: row.display_name,
    email: row.email,
    status: row.status as UserStatus,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class AuthRepository {
  constructor(private readonly db: DbExecutor) {}

  async createUser(input: {
    displayName: string;
    email: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    const userId = crypto.randomUUID();
    const res = await this.db.query<AuthUser>(
      `INSERT INTO users (user_id, display_name, email, password_hash, status)
       VALUES ($1, $2, $3, $4, 'ACTIVE')
       RETURNING user_id, display_name, email, status, created_at, updated_at`,
      [userId, input.displayName, input.email, input.passwordHash],
    );
    return toSafeUser(res.rows[0]);
  }

  async findUserByEmail(normalizedEmail: string): Promise<UserRow | null> {
    const res = await this.db.query<UserRow>(
      `SELECT user_id, display_name, email, password_hash, status, created_at, updated_at
       FROM users
       WHERE email = $1`,
      [normalizedEmail],
    );
    return res.rows[0] ?? null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SessionRow> {
    const sessionId = crypto.randomUUID();
    const res = await this.db.query<SessionRow>(
      `INSERT INTO sessions (session_id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING session_id, user_id, token_hash, created_at, expires_at, revoked_at, last_used_at`,
      [sessionId, input.userId, input.tokenHash, input.expiresAt.toISOString()],
    );
    return res.rows[0];
  }

  async findActiveSessionWithUser(
    tokenHash: string,
    now: Date = new Date(),
  ): Promise<ActiveSessionLookup | null> {
    const res = await this.db.query<{
      session_id: string;
      user_id: string;
      display_name: string;
      email: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT s.session_id,
              u.user_id,
              u.display_name,
              u.email,
              u.status,
              u.created_at,
              u.updated_at
       FROM sessions s
       INNER JOIN users u ON u.user_id = s.user_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > $2
         AND u.status = 'ACTIVE'`,
      [tokenHash, now.toISOString()],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      sessionId: row.session_id,
      user: toSafeUser(row),
    };
  }

  async touchSession(sessionId: string): Promise<void> {
    await this.db.query(
      `UPDATE sessions
       SET last_used_at = NOW()
       WHERE session_id = $1`,
      [sessionId],
    );
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE sessions
       SET revoked_at = NOW()
       WHERE token_hash = $1
         AND revoked_at IS NULL`,
      [tokenHash],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
