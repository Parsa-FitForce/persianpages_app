import assert from 'node:assert/strict';
import test from 'node:test';
import type { Response } from 'express';
import { sendMetaUnavailable } from '../../src/routes/meta.js';

test('metadata failures are retryable, noindex, non-cacheable, and generic', async () => {
  const capture: {
    statusCode: number;
    headers: Record<string, string>;
    body?: Record<string, unknown>;
  } = { statusCode: 200, headers: {} };
  const response = {
    set(name: string, value: string) {
      capture.headers[name.toLowerCase()] = value;
      return response;
    },
    status(statusCode: number) {
      capture.statusCode = statusCode;
      return response;
    },
    json(body: Record<string, unknown>) {
      capture.body = body;
      return response;
    },
  } as unknown as Response;

  sendMetaUnavailable(response, 'synthetic-database-failure');
  assert.equal(capture.statusCode, 503);
  assert.equal(capture.headers['cache-control'], 'no-store');
  assert.equal(capture.body?.noindex, true);
  const serialized = JSON.stringify(capture.body);
  assert.doesNotMatch(serialized, /database|postgres|prisma|credential|password/i);
});
