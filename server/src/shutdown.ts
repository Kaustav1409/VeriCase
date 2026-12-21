export interface CloseableServer {
  close(callback?: (err?: Error) => void): void;
  closeIdleConnections?(): void;
}

export interface DrainableQueue {
  drainInFlight(): Promise<void>;
}

export interface ClosablePool {
  end(): Promise<void>;
}

export interface ShutdownLogger {
  info(entry: Record<string, unknown>): void;
  warn(entry: Record<string, unknown>): void;
  error(entry: Record<string, unknown>): void;
}

export interface GracefulShutdownOptions {
  server: CloseableServer;
  queue?: DrainableQueue;
  pool: ClosablePool;
  timeoutMs?: number;
  onExit?: (code: number) => void;
  logger?: ShutdownLogger;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15_000;

const defaultLogger: ShutdownLogger = {
  info(entry) {
    console.log(JSON.stringify({ level: 'info', ...entry }));
  },
  warn(entry) {
    console.warn(JSON.stringify({ level: 'warn', ...entry }));
  },
  error(entry) {
    console.error(JSON.stringify({ level: 'error', ...entry }));
  },
};

/**
 * Pure, idempotent, bounded graceful shutdown coordinator.
 * Process signal registration belongs exclusively in server/src/index.ts.
 */
export function createGracefulShutdown(
  options: GracefulShutdownOptions,
): (signal: string) => Promise<void> {
  const {
    server,
    queue,
    pool,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    onExit = (code) => process.exit(code),
    logger = defaultLogger,
  } = options;

  let activePromise: Promise<void> | null = null;
  let poolCloseStarted = false;
  let exited = false;

  function exitOnce(code: number): void {
    if (exited) return;
    exited = true;
    onExit(code);
  }

  function closePoolOnce(): Promise<void> {
    if (poolCloseStarted) {
      return Promise.resolve();
    }
    poolCloseStarted = true;
    return Promise.resolve()
      .then(() => pool.end())
      .catch(() => {
        logger.error({ event: 'graceful_shutdown_pool_error' });
      });
  }

  function closeHttpServer(): Promise<void> {
    return new Promise((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
        return;
      }
      try {
        server.closeIdleConnections?.();
      } catch {
        // Best-effort idle keep-alive cleanup; server.close() still governs completion
      }
    });
  }

  return function shutdown(signal: string): Promise<void> {
    if (activePromise) {
      return activePromise;
    }

    activePromise = (async () => {
      logger.info({ event: 'graceful_shutdown_started', signal });

      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const timeoutPromise = new Promise<'__TIMEOUT__'>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve('__TIMEOUT__');
        }, timeoutMs);
        timer.unref?.();
      });

      const normalWorkPromise = (async (): Promise<'__DONE__'> => {
        const httpClosed = closeHttpServer();
        const queueDrained = queue ? queue.drainInFlight() : Promise.resolve();

        await Promise.all([httpClosed, queueDrained]);
        if (timedOut) {
          return '__DONE__';
        }

        await closePoolOnce();
        return '__DONE__';
      })();

      // Absorb any late rejection if timeout wins the race
      void normalWorkPromise.then(
        () => undefined,
        () => undefined,
      );

      const winner = await Promise.race([normalWorkPromise, timeoutPromise]);

      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }

      if (winner === '__TIMEOUT__' || timedOut) {
        logger.warn({ event: 'graceful_shutdown_timeout', signal, timeout_ms: timeoutMs });
        // Best-effort pool cleanup without awaiting indefinitely
        void closePoolOnce();
        exitOnce(1);
        return;
      }

      logger.info({ event: 'graceful_shutdown_complete', signal });
      exitOnce(0);
    })();

    return activePromise;
  };
}
