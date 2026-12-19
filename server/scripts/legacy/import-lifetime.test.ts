import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withImportSourceLifetime } from './import.js';

test('private import source cleanup waits for the asynchronous operation', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'persianpages-import-lifetime-'));
  const source = path.join(root, 'source.webp');
  await writeFile(source, 'synthetic-source');

  const content = await withImportSourceLifetime(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return readFile(source, 'utf8');
  }, () => rm(root, { recursive: true, force: true }));

  assert.equal(content, 'synthetic-source');
  await assert.rejects(access(source), /ENOENT/);
});
