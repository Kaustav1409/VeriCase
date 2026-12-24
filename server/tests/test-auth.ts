import type { AuthUser } from '../src/auth/index.js';

/**
 * Shared synthetic authenticated user for legacy single-user unit/integration tests
 * that exercise retrieval, storage, rate limiting, and ingestion mechanics.
 * Multi-user authentication & isolation tests (upgrade3-auth-core, ts14-user-isolation)
 * NEVER use this helper and always authenticate via real /auth/register + Bearer tokens.
 */
export const TEST_AUTH_USER: AuthUser = {
  user_id: '00000000-0000-4000-8000-000000000001',
  display_name: 'Synthetic Test Investigator',
  email: 'test-investigator@vericase.local',
  status: 'ACTIVE',
  created_at: '2026-12-23T00:00:00.000Z',
  updated_at: '2026-12-23T00:00:00.000Z',
};
