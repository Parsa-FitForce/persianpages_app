import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

export function buildImportPreview(manifest: LegacyManifest): {
  batchId: string;
  listings: number;
  routes: number;
  images: number;
  verificationStatus: 'UNVERIFIED';
  databaseWritesEnabled: false;
} {
  return {
    batchId: manifest.batchId,
    listings: manifest.listings.length,
    routes: manifest.sitemapLegacyIds.length,
    images: manifest.listings.reduce((total, listing) => total + listing.images.length, 0),
    verificationStatus: 'UNVERIFIED',
    databaseWritesEnabled: false,
  };
}

async function main(): Promise<void> {
  const manifestPath = process.argv[2];
  if (!manifestPath) throw new Error('Usage: npm run legacy:import-preview -- <private-manifest.json>');
  if (process.argv.includes('--apply')) {
    throw new Error('Database writes are intentionally disabled until the Milestone 5 importer is reviewed');
  }
  const bytes = await readFile(manifestPath);
  const manifest = JSON.parse(bytes.toString('utf8')) as LegacyManifest;
  validateManifest(manifest);
  console.log(JSON.stringify({
    manifestSha256: createHash('sha256').update(bytes).digest('hex'),
    ...buildImportPreview(manifest),
  }, null, 2));
}

if (/[/\\]import\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy import preview failed');
    process.exitCode = 1;
  });
}
