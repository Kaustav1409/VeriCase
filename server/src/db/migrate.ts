import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { config } from '../config.js';
import { createPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface RunMigrationsOptions {
  pool?: Pick<Pool, 'query'>;
  migrationsDir?: string;
}

export async function runMigrations(
  databaseUrl: string = config.databaseUrl,
  embeddingDim: number = config.embeddingDim,
  options?: RunMigrationsOptions,
): Promise<void> {
  if (!Number.isInteger(embeddingDim) || embeddingDim < 64 || embeddingDim > 2000) {
    throw new Error(`Invalid EMBEDDING_DIM=${embeddingDim}; must be integer 64..2000`);
  }
  const sqlPath = path.resolve(__dirname, 'schema.sql');
  const rawSql = await fs.readFile(sqlPath, 'utf8');
  const sql = rawSql.replace(/__EMBEDDING_DIM__/g, String(embeddingDim));

  const ownedPool = options?.pool ? null : createPool(databaseUrl);
  const executor = options?.pool ?? ownedPool!;
  try {
    await executor.query(sql);

    const migrationsDir = options?.migrationsDir ?? path.resolve(__dirname, 'migrations');
    let migrationFiles: string[] = [];
    try {
      const entries = await fs.readdir(migrationsDir);
      migrationFiles = entries.filter((f) => f.endsWith('.sql')).sort();
    } catch {
      migrationFiles = [];
    }

    for (const file of migrationFiles) {
      const migrationSql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      await executor.query(migrationSql);
    }
  } finally {
    if (ownedPool) {
      await ownedPool.end();
    }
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
