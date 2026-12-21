import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { config } from '../config.js';

export interface DbExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

const DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;

export function createPool(connectionString: string = config.databaseUrl): Pool {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: DEFAULT_CONNECTION_TIMEOUT_MS,
  });
  pool.on('error', (err: unknown) => {
    const rawCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? (err as { code?: unknown }).code
        : null;
    const code = typeof rawCode === 'string' && rawCode.length <= 16 ? rawCode : null;
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'pg_pool_idle_client_error',
        code,
      }),
    );
  });
  return pool;
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export function toPgVector(values: number[]): string {
  return `[${values.map((v) => (Number.isFinite(v) ? v : 0)).join(',')}]`;
}
