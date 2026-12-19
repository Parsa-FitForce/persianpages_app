import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const MAX_SITEMAP_BYTES = 5 * 1024 * 1024;

async function readZipEntry(archivePath: string, entry: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('unzip', ['-p', archivePath, entry], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_SITEMAP_BYTES) {
        child.kill('SIGTERM');
        reject(new Error('Archived sitemap exceeds the size limit'));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', () => reject(new Error('Unable to execute unzip for the sitemap archive')));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Unable to read sitemap archive entry (${code}): ${stderr.trim()}`));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
  });
}

export interface ReadLegacySitemapOptions {
  sitemapPath?: string;
  archivePath?: string;
  archiveEntry?: string;
}

export async function readLegacySitemap(options: ReadLegacySitemapOptions): Promise<{
  ids: number[];
  sha256: string;
}> {
  if (Boolean(options.sitemapPath) === Boolean(options.archivePath)) {
    throw new Error('Provide exactly one of sitemapPath or archivePath');
  }
  const bytes = options.sitemapPath
    ? await readFile(options.sitemapPath)
    : await readZipEntry(options.archivePath!, options.archiveEntry || 'public_html/sitemap.xml');
  if (bytes.length === 0 || bytes.length > MAX_SITEMAP_BYTES) {
    throw new Error('Legacy sitemap size is outside the accepted range');
  }

  const xml = bytes.toString('utf8').replace(/&amp;/g, '&');
  const ids: number[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)) {
    let url: URL;
    try {
      url = new URL(match[1]);
    } catch {
      throw new Error('Legacy sitemap contains an invalid URL');
    }
    const host = url.hostname.toLocaleLowerCase('en-US').replace(/^www\./, '');
    if (host !== 'persianpages.com' || !url.pathname.endsWith('/listings.php')) continue;
    const id = url.searchParams.get('listing_id');
    if (!id || !/^\d+$/.test(id)) throw new Error('Legacy listing sitemap URL has an invalid listing ID');
    ids.push(Number.parseInt(id, 10));
  }
  const uniqueIds = [...new Set(ids)].sort((a, b) => a - b);
  if (ids.length !== uniqueIds.length) throw new Error('Legacy sitemap contains duplicate listing IDs');
  if (uniqueIds.length === 0) throw new Error('Legacy sitemap contains no listing IDs');
  return {
    ids: uniqueIds,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
