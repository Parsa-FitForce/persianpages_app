import assert from 'node:assert/strict';
import test from 'node:test';
import {
  databaseIsReady,
  getReadinessResult,
  LIVENESS_BODY,
} from '../../src/routes/health.js';

test('database readiness succeeds, rejects failures, and bounds hung probes', async () => {
  assert.equal(await databaseIsReady(async () => 1, 25), true);
  assert.equal(await databaseIsReady(async () => { throw new Error('secret database detail'); }, 25), false);
  assert.equal(await databaseIsReady(() => new Promise(() => {}), 5), false);
});

test('liveness stays independent while readiness fails closed without leaking details', async () => {
  assert.deepEqual(LIVENESS_BODY, { status: 'ok' });
  const result = await getReadinessResult(
    async () => { throw new Error('postgresql://private-user:private-password@private-host'); },
    25,
  );
  assert.equal(result.statusCode, 503);
  const body = JSON.stringify(result.body);
  assert.match(body, /database.*unavailable/);
  assert.doesNotMatch(body, /private-user|private-password|private-host|postgresql/);
});

test('readiness reports a successful bounded database probe', async () => {
  const result = await getReadinessResult(async () => [{ '?column?': 1 }]);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, {
    status: 'ready',
    checks: { database: 'ok' },
  });
});
