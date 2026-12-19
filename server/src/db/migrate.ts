import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { createPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations(
  databaseUrl: string = config.databaseUrl,
  embeddingDim: number = config.embeddingDim,
): Promise<void> {
  if (!Number.isInteger(embeddingDim) || embeddingDim < 64 || embeddingDim > 2000) {
    throw new Error(`Invalid EMBEDDING_DIM=${embeddingDim}; must be integer 64..2000`);
  }
  const sqlPath = path.resolve(__dirname, 'schema.sql');
  const rawSql = await fs.readFile(sqlPath, 'utf8');
  const sql = rawSql.replace(/__EMBEDDING_DIM__/g, String(embeddingDim));

  const pool = createPool(databaseUrl);
  try {
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

// Allow direct CLI execution via `npm run migrate`
const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirect) {
  runMigrations()
    .then(() => {
      console.log('Migrations applied successfully.');
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Unknown migration error';
      console.error(`Migration failed: ${message}`);
      process.exit(1);
    });
}
