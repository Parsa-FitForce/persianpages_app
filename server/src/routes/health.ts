import { Router } from 'express';

export type DatabaseProbe = () => Promise<unknown>;

export const READINESS_TIMEOUT_MS = 2_000;
export const LIVENESS_BODY = { status: 'ok' } as const;

export type ReadinessResult = {
  statusCode: 200 | 503;
  body: {
    status: 'ready' | 'unavailable';
    checks: { database: 'ok' | 'unavailable' };
  };
};

export async function databaseIsReady(
  probe: DatabaseProbe,
  timeoutMs: number = READINESS_TIMEOUT_MS,
): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      probe(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('readiness timeout')), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function getReadinessResult(
  probe: DatabaseProbe,
  timeoutMs: number = READINESS_TIMEOUT_MS,
): Promise<ReadinessResult> {
  if (await databaseIsReady(probe, timeoutMs)) {
    return {
      statusCode: 200,
      body: { status: 'ready', checks: { database: 'ok' } },
    };
  }

  return {
    statusCode: 503,
    body: { status: 'unavailable', checks: { database: 'unavailable' } },
  };
}

export function createHealthRouter(
  probe: DatabaseProbe,
  timeoutMs: number = READINESS_TIMEOUT_MS,
): Router {
  const router = Router();

  const sendLiveness = (_req: unknown, res: { set: (name: string, value: string) => void; json: (body: unknown) => void }) => {
    res.set('Cache-Control', 'no-store');
    res.json(LIVENESS_BODY);
  };

  // Keep /health as a compatibility liveness alias for existing tooling.
  router.get('/health', sendLiveness);
  router.get('/live', sendLiveness);

  router.get('/ready', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const result = await getReadinessResult(probe, timeoutMs);
    if (result.statusCode === 503) {
      console.error('Readiness check failed');
    }
    return res.status(result.statusCode).json(result.body);
  });

  return router;
}
