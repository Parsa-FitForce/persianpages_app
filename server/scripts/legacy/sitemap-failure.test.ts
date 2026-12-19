import assert from 'node:assert/strict';
import test from 'node:test';
import type { Response } from 'express';
import { sendGeneratedSitemap } from '../../src/routes/sitemap.js';

test('database-backed sitemaps return generic retryable failures instead of partial success', async () => {
  const privateError = new Error('postgresql://private-user:private-password@private-host');
  const capture: {
    statusCode: number;
    headers: Record<string, string>;
    contentType?: string;
    body?: string;
  } = { statusCode: 200, headers: {} };
  const response = {
    set(name: string, value: string) {
      capture.headers[name.toLowerCase()] = value;
      return response;
    },
    type(contentType: string) {
      capture.contentType = contentType;
      return response;
    },
    status(statusCode: number) {
      capture.statusCode = statusCode;
      return response;
    },
    send(body: string) {
      capture.body = body;
      return response;
    },
  } as unknown as Response;

  await sendGeneratedSitemap(response, 'Synthetic', async () => { throw privateError; });
  assert.equal(capture.statusCode, 503);
  assert.equal(capture.headers['cache-control'], 'no-store');
  assert.equal(capture.contentType, 'text/plain');
  assert.equal(capture.body, 'Sitemap temporarily unavailable');
  assert.doesNotMatch(capture.body || '', /private-user|private-password|private-host|postgresql/);
  assert.doesNotMatch(capture.body || '', /<urlset|persianpages\.com/);
});
