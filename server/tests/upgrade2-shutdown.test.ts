import { describe, expect, it, vi } from 'vitest';
import type { DocumentRepository } from '../src/documents/repository.js';
import { IngestionQueue } from '../src/ingestion/queue.js';
import type { IngestionService } from '../src/ingestion/service.js';
import { createGracefulShutdown, type ShutdownLogger } from '../src/shutdown.js';

function makeMockLogger() {
  const logs: Array<{ level: string; entry: Record<string, unknown> }> = [];
  const logger: ShutdownLogger = {
    info: (entry) => logs.push({ level: 'info', entry }),
    warn: (entry) => logs.push({ level: 'warn', entry }),
    error: (entry) => logs.push({ level: 'error', entry }),
  };
  return { logger, logs };
}

describe('Upgrade 2 Phase 4A — IngestionQueue.drainInFlight()', () => {
  it('resolves immediately when there are zero in-flight jobs and rejects subsequent enqueue calls', async () => {
    const ingestSpy = vi.fn(async () => undefined);
    const queue = new IngestionQueue(
      { ingestDocument: ingestSpy } as unknown as IngestionService,
      {} as unknown as DocumentRepository,
      '/tmp/uploads',
      1,
    );

    await queue.drainInFlight();

    const accepted = queue.enqueue({
      caseId: 'c1',
      documentId: 'd1',
      filePath: '/tmp/uploads/d1.txt',
      filename: 'd1.txt',
    });
    expect(accepted).toBe(false);
    expect(ingestSpy).not.toHaveBeenCalled();
  });

  it('waits for active in-flight job to complete while leaving pending jobs unstarted', async () => {
    let resolveFirst!: () => void;
    const startedIds: string[] = [];

    const ingestion = {
      ingestDocument: vi.fn((job: { documentId: string }) => {
        startedIds.push(job.documentId);
        if (job.documentId === 'd1') {
          return new Promise<void>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve();
      }),
    } as unknown as IngestionService;

    const queue = new IngestionQueue(
      ingestion,
      {} as unknown as DocumentRepository,
      '/tmp/uploads',
      1,
    );

    // d1 starts immediately; d2 stays pending
    expect(
      queue.enqueue({ caseId: 'c1', documentId: 'd1', filePath: '/tmp/d1.txt', filename: 'd1.txt' }),
    ).toBe(true);
    expect(
      queue.enqueue({ caseId: 'c1', documentId: 'd2', filePath: '/tmp/d2.txt', filename: 'd2.txt' }),
    ).toBe(true);

    expect(startedIds).toEqual(['d1']);
    expect(queue.getStats()).toEqual({ pending: 1, inFlight: 1 });

    // Start shutdown drain (also verify multiple callers resolve cleanly)
    let drained1 = false;
    let drained2 = false;
    const p1 = queue.drainInFlight().then(() => {
      drained1 = true;
    });
    const p2 = queue.drainInFlight().then(() => {
      drained2 = true;
    });

    // New enqueue rejected during shutdown
    expect(
      queue.enqueue({ caseId: 'c1', documentId: 'd3', filePath: '/tmp/d3.txt', filename: 'd3.txt' }),
    ).toBe(false);

    await Promise.resolve();
    expect(drained1).toBe(false);
    expect(drained2).toBe(false);

    // Complete d1 -> drain resolves, and pending d2 is NOT started (preserved for startup recovery)
    resolveFirst();
    await Promise.all([p1, p2]);

    expect(drained1).toBe(true);
    expect(drained2).toBe(true);
    expect(startedIds).toEqual(['d1']);
    expect(queue.getStats()).toEqual({ pending: 1, inFlight: 0 });
  });
});

describe('Upgrade 2 Phase 4B — Graceful Shutdown Coordinator', () => {
  it('executes ordered normal shutdown (server.close + queue.drain -> pool.end -> exit 0) and is idempotent across SIGTERM/SIGINT', async () => {
    const order: string[] = [];
    const { logger, logs } = makeMockLogger();
    const exitSpy = vi.fn();

    const server = {
      close: vi.fn((cb?: () => void) => {
        order.push('server.close');
        cb?.();
      }),
    };
    const queue = {
      drainInFlight: vi.fn(async () => {
        order.push('queue.drainInFlight');
      }),
    };
    const pool = {
      end: vi.fn(async () => {
        order.push('pool.end');
      }),
    };

    const shutdown = createGracefulShutdown({
      server,
      queue,
      pool,
      timeoutMs: 5000,
      onExit: exitSpy,
      logger,
    });

    const p1 = shutdown('SIGTERM');
    const p2 = shutdown('SIGINT');
    expect(p1).toBe(p2);

    await Promise.all([p1, p2]);

    expect(order).toEqual(['server.close', 'queue.drainInFlight', 'pool.end']);
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(queue.drainInFlight).toHaveBeenCalledTimes(1);
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);

    expect(logs.map((l) => l.entry.event)).toEqual([
      'graceful_shutdown_started',
      'graceful_shutdown_complete',
    ]);
  });

  it('calls closeIdleConnections when available without prematurely closing active requests', async () => {
    const order: string[] = [];
    const { logger } = makeMockLogger();
    const exitSpy = vi.fn();
    let finishActiveRequest!: () => void;

    const server = {
      close: vi.fn((cb?: () => void) => {
        order.push('server.close');
        finishActiveRequest = () => {
          order.push('active_request_finished');
          cb?.();
        };
      }),
      closeIdleConnections: vi.fn(() => {
        order.push('server.closeIdleConnections');
      }),
    };
    const pool = {
      end: vi.fn(async () => {
        order.push('pool.end');
      }),
    };

    const shutdown = createGracefulShutdown({
      server,
      pool,
      timeoutMs: 5000,
      onExit: exitSpy,
      logger,
    });

    const shutdownPromise = shutdown('SIGTERM');
    await Promise.resolve();

    // closeIdleConnections ran immediately after server.close, while active request is still settling
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(server.closeIdleConnections).toHaveBeenCalledTimes(1);
    expect(pool.end).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();

    finishActiveRequest();
    await shutdownPromise;

    expect(order).toEqual([
      'server.close',
      'server.closeIdleConnections',
      'active_request_finished',
      'pool.end',
    ]);
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('bounds hung HTTP server.close() with timeout, attempts pool cleanup once, and exits with code 1 exactly once', async () => {
    const { logger, logs } = makeMockLogger();
    const exitSpy = vi.fn();
    let lateCloseCb: (() => void) | undefined;

    const server = {
      close: vi.fn((cb?: () => void) => {
        lateCloseCb = cb; // never resolves before timeout
      }),
    };
    const queue = { drainInFlight: vi.fn(async () => undefined) };
    const pool = { end: vi.fn(async () => undefined) };

    const shutdown = createGracefulShutdown({
      server,
      queue,
      pool,
      timeoutMs: 30,
      onExit: exitSpy,
      logger,
    });

    await shutdown('SIGTERM');

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(logs.some((l) => l.entry.event === 'graceful_shutdown_timeout')).toBe(true);
    expect(logs.some((l) => l.entry.event === 'graceful_shutdown_complete')).toBe(false);

    // Late resolution of server.close after timeout must not trigger duplicate pool.end or exit
    lateCloseCb?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });

  it('bounds hung queue.drainInFlight() and hung pool.end() with timeout and sanitized error logging', async () => {
    const { logger: logger1, logs: logs1 } = makeMockLogger();
    const exit1 = vi.fn();
    const pool1 = {
      end: vi.fn(async () => {
        throw new Error('secret_db_host_error');
      }),
    };

    const shutdownHungQueue = createGracefulShutdown({
      server: { close: (cb) => cb?.() },
      queue: { drainInFlight: () => new Promise<void>(() => undefined) },
      pool: pool1,
      timeoutMs: 30,
      onExit: exit1,
      logger: logger1,
    });

    await shutdownHungQueue('SIGTERM');
    await new Promise((r) => setTimeout(r, 10));

    expect(exit1).toHaveBeenCalledTimes(1);
    expect(exit1).toHaveBeenCalledWith(1);
    expect(JSON.stringify(logs1)).not.toContain('secret_db_host_error');
    expect(logs1.some((l) => l.entry.event === 'graceful_shutdown_pool_error')).toBe(true);

    // Hung pool.end() also exits cleanly on timeout
    const { logger: logger2 } = makeMockLogger();
    const exit2 = vi.fn();
    const shutdownHungPool = createGracefulShutdown({
      server: { close: (cb) => cb?.() },
      queue: { drainInFlight: async () => undefined },
      pool: { end: () => new Promise<void>(() => undefined) },
      timeoutMs: 30,
      onExit: exit2,
      logger: logger2,
    });

    await shutdownHungPool('SIGINT');
    expect(exit2).toHaveBeenCalledTimes(1);
    expect(exit2).toHaveBeenCalledWith(1);
  });
});
