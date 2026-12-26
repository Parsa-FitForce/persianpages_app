import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { createCorsMiddleware } from '../src/middleware/cors.js';
import { createHealthRouter } from '../src/routes/health.js';

test('CORS denies untrusted callers without disguising real API failures', async (t) => {
  const apex = 'https://persianpages.com';
  const www = 'https://www.persianpages.com';
  const app = express();
  let databaseReady = true;
  let readinessCalls = 0;

  app.use(createCorsMiddleware(apex));
  app.use('/api', createHealthRouter(async () => {
    readinessCalls++;
    if (!databaseReady) throw new Error('private database failure');
  }));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const ready = `http://127.0.0.1:${address.port}/api/ready`;

  for (const origin of [apex, www]) {
    const response = await fetch(ready, { headers: { Origin: origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  }

  const noOrigin = await fetch(ready);
  assert.equal(noOrigin.status, 200);
  assert.equal(noOrigin.headers.get('access-control-allow-origin'), null);

  const preflightHeaders = {
    'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'authorization',
  };
  const preflight = await fetch(ready, {
    method: 'OPTIONS',
    headers: { ...preflightHeaders, Origin: apex },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), apex);
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'authorization');
  assert.equal(readinessCalls, 3);

  for (const [method, origin] of [
    ['GET', 'https://untrusted.example'],
    ['GET', 'https://persianpages.com.untrusted.example'],
    ['GET', 'http://persianpages.com'],
    ['GET', 'null'],
    ['OPTIONS', 'https://untrusted.example'],
  ]) {
    const response = await fetch(ready, {
      method,
      headers: { ...(method === 'OPTIONS' ? preflightHeaders : {}), Origin: origin },
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    assert.equal(response.headers.get('vary'), 'Origin');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'Origin not allowed' });
  }
  assert.equal(readinessCalls, 3);

  databaseReady = false;
  const failedReadiness = await fetch(ready, { headers: { Origin: apex } });
  assert.equal(failedReadiness.status, 503);
  assert.equal(failedReadiness.headers.get('access-control-allow-origin'), apex);
  assert.doesNotMatch(await failedReadiness.text(), /private database failure/);
  assert.equal(readinessCalls, 4);
});
