import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import {
  LocalLegacyImageStore,
  S3LegacyImageStore,
  applyImportPlan,
  buildImportPlan,
  disableImportBatch,
  reportImportBatch,
  summarizeImportPlan,
  type ImportMode,
  type LegacyImageStore,
} from './importer.js';
import type { LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

type CommandMode = ImportMode | 'report' | 'disable-batch';

interface ImportArguments {
  mode: CommandMode;
  manifestPath?: string;
  imageDirectory?: string;
  batchId?: string;
  confirmedSha256?: string;
  localUploadRoot?: string;
  sourceBucket?: string;
  sourcePrefix?: string;
}

const MODE_FLAGS: Record<string, CommandMode> = {
  '--dry-run': 'dry-run',
  '--apply': 'apply',
  '--resume': 'resume',
  '--report': 'report',
  '--disable-batch': 'disable-batch',
};

const VALUE_FLAGS = new Set([
  '--manifest',
  '--images',
  '--batch',
  '--confirm-sha',
  '--local-upload-root',
  '--source-bucket',
  '--source-prefix',
]);

const USAGE = [
  'Usage:',
  '  npm run legacy:import -- --dry-run --manifest <manifest.json> --images <directory> [--local-upload-root <directory>]',
  '  npm run legacy:import -- --apply|--resume --manifest <manifest.json> --images <directory> --batch <id> --confirm-sha <sha256> [--local-upload-root <directory>]',
  '  node scripts/legacy/import.js --dry-run|--apply|--resume --source-bucket <private-bucket> --source-prefix <prefix> [write confirmations]',
  '  npm run legacy:import -- --report --batch <id>',
  '  npm run legacy:import -- --disable-batch --batch <id>',
].join('\n');

export function buildImportPreview(manifest: LegacyManifest): {
  batchId: string;
  listings: number;
  routes: number;
  images: number;
  verificationStatus: 'UNVERIFIED';
  databaseWritesEnabled: false;
} {
  const aliases = manifest.listings.filter((listing) => Boolean(listing.legacyAlias)).length;
  const countries = new Set(manifest.listings.map((listing) => listing.country.code)).size;
  return {
    batchId: manifest.batchId,
    listings: manifest.listings.length,
    routes: manifest.listings.length + aliases + countries,
    images: manifest.listings.reduce((total, listing) => total + listing.images.length, 0),
    verificationStatus: 'UNVERIFIED',
    databaseWritesEnabled: false,
  };
}

function parseArguments(argv: string[]): ImportArguments {
  const modes: CommandMode[] = [];
  const values = new Map<string, string>();
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const mode = MODE_FLAGS[argument];
    if (mode) {
      modes.push(mode);
      continue;
    }
    if (VALUE_FLAGS.has(argument)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--') || values.has(argument)) {
        throw new Error(USAGE);
      }
      values.set(argument, value);
      index += 1;
      continue;
    }
    if (argument.startsWith('--')) throw new Error(USAGE);
    positional.push(argument);
  }
  if (modes.length !== 1 || positional.length > 1) throw new Error(USAGE);
  if (positional.length === 1 && values.has('--manifest')) throw new Error(USAGE);
  return {
    mode: modes[0],
    manifestPath: values.get('--manifest') || positional[0],
    imageDirectory: values.get('--images'),
    batchId: values.get('--batch'),
    confirmedSha256: values.get('--confirm-sha'),
    localUploadRoot: values.get('--local-upload-root'),
    sourceBucket: values.get('--source-bucket'),
    sourcePrefix: values.get('--source-prefix'),
  };
}

function assertBatchId(batchId: string | undefined): asserts batchId is string {
  if (!batchId || !/^[a-z0-9][a-z0-9._-]{2,100}$/.test(batchId)) {
    throw new Error('A valid explicit --batch value is required');
  }
}

function assertWriteEnabled(): void {
  if (process.env.LEGACY_IMPORT_WRITE_ENABLED !== 'I_UNDERSTAND') {
    throw new Error('Database writes require LEGACY_IMPORT_WRITE_ENABLED=I_UNDERSTAND');
  }
  if (
    process.env.NODE_ENV === 'production'
    && process.env.LEGACY_IMPORT_PRODUCTION_ENABLED !== 'I_UNDERSTAND_PRODUCTION'
  ) {
    throw new Error(
      'Production writes require LEGACY_IMPORT_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION',
    );
  }
}

function createImageStore(arguments_: ImportArguments): LegacyImageStore {
  const bucket = process.env.S3_UPLOADS_BUCKET;
  if (bucket) {
    if (arguments_.localUploadRoot) {
      throw new Error('Do not combine S3_UPLOADS_BUCKET with --local-upload-root');
    }
    return new S3LegacyImageStore(
      bucket,
      process.env.S3_UPLOADS_REGION || process.env.AWS_REGION || 'us-east-1',
    );
  }
  if (!arguments_.localUploadRoot) {
    throw new Error('S3_UPLOADS_BUCKET or --local-upload-root is required');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Production imports may not use local image storage');
  }
  return new LocalLegacyImageStore(arguments_.localUploadRoot);
}

function parseValidatedManifest(bytes: Buffer): {
  manifest: LegacyManifest;
  manifestSha256: string;
} {
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
    throw new Error('Private source manifest size is outside the accepted range');
  }
  const manifest = JSON.parse(bytes.toString('utf8')) as LegacyManifest;
  const validation = validateManifest(manifest);
  const manifestSha256 = createHash('sha256').update(bytes).digest('hex');
  if (manifestSha256 !== validation.manifestSha256) {
    throw new Error('Manifest bytes are not in the canonical validated format');
  }
  return { manifest, manifestSha256 };
}

async function readValidatedManifest(manifestPath: string): Promise<{
  manifest: LegacyManifest;
  manifestSha256: string;
}> {
  return parseValidatedManifest(await readFile(manifestPath));
}

interface LoadedImportSource {
  manifest: LegacyManifest;
  manifestSha256: string;
  imageDirectory: string;
  cleanup: () => Promise<void>;
}

export async function withImportSourceLifetime<T>(
  operation: () => Promise<T>,
  cleanup: () => Promise<void>,
): Promise<T> {
  try {
    return await operation();
  } finally {
    await cleanup();
  }
}

async function loadImportSource(arguments_: ImportArguments): Promise<LoadedImportSource> {
  const usesS3 = Boolean(arguments_.sourceBucket || arguments_.sourcePrefix);
  if (!usesS3) {
    if (!arguments_.manifestPath || !arguments_.imageDirectory) throw new Error(USAGE);
    const validated = await readValidatedManifest(arguments_.manifestPath);
    return {
      ...validated,
      imageDirectory: arguments_.imageDirectory,
      cleanup: async () => undefined,
    };
  }
  if (
    !arguments_.sourceBucket
    || !arguments_.sourcePrefix
    || arguments_.manifestPath
    || arguments_.imageDirectory
  ) {
    throw new Error('Use either local manifest/images or private S3 source arguments, never both');
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(arguments_.sourceBucket)) {
    throw new Error('Invalid private source bucket name');
  }
  const sourcePrefix = arguments_.sourcePrefix.replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9][a-z0-9/_-]{0,200}$/.test(sourcePrefix)) {
    throw new Error('Invalid private source prefix');
  }
  if (arguments_.sourceBucket === process.env.S3_UPLOADS_BUCKET) {
    throw new Error('The private import source may not use the public uploads bucket');
  }

  const client = new S3Client({
    region: process.env.AWS_REGION || process.env.S3_UPLOADS_REGION || 'us-east-1',
  });
  const manifestResponse = await client.send(new GetObjectCommand({
    Bucket: arguments_.sourceBucket,
    Key: `${sourcePrefix}/manifest.json`,
  }));
  if (
    !manifestResponse.Body
    || !manifestResponse.ContentLength
    || manifestResponse.ContentLength > 5 * 1024 * 1024
  ) {
    throw new Error('Private source manifest size is outside the accepted range');
  }
  const validated = parseValidatedManifest(
    Buffer.from(await manifestResponse.Body.transformToByteArray()),
  );
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'persianpages-legacy-source-'));
  const imageDirectory = path.join(temporaryRoot, 'images');
  try {
    for (const listing of validated.manifest.listings) {
      for (const asset of listing.images) {
        const response = await client.send(new GetObjectCommand({
          Bucket: arguments_.sourceBucket,
          Key: `${sourcePrefix}/images/${listing.legacyRecordId}/${asset.sha256}.webp`,
        }));
        if (!response.Body || response.ContentLength !== asset.bytes) {
          throw new Error('Private source image is missing or has an unexpected size');
        }
        const bytes = Buffer.from(await response.Body.transformToByteArray());
        const destination = path.join(
          imageDirectory,
          String(listing.legacyRecordId),
          `${asset.sha256}.webp`,
        );
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, bytes, { mode: 0o600 });
      }
    }
    return {
      ...validated,
      imageDirectory,
      cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

async function runManifestCommand(
  prisma: PrismaClient,
  arguments_: ImportArguments,
): Promise<unknown> {
  const source = await loadImportSource(arguments_);
  return withImportSourceLifetime(async () => {
    const { manifest, manifestSha256, imageDirectory } = source;
    if (arguments_.batchId && arguments_.batchId !== manifest.batchId) {
      throw new Error('The explicit batch does not match the manifest batch');
    }
    if (arguments_.confirmedSha256 && arguments_.confirmedSha256 !== manifestSha256) {
      throw new Error('The confirmed SHA-256 does not match the manifest');
    }
    const imageStore = createImageStore(arguments_);
    const plan = await buildImportPlan({
      prisma,
      manifest,
      manifestSha256,
      imageDirectory,
      imageStore,
    });
    if (arguments_.mode === 'dry-run') {
      return {
        summary: summarizeImportPlan(plan, 'dry-run', false),
        listingOutcomes: plan.listings.map(({ record, action }) => ({
          legacyRecordId: record.legacyRecordId,
          outcome: action,
        })),
      };
    }
    if (arguments_.mode !== 'apply' && arguments_.mode !== 'resume') throw new Error(USAGE);
    assertBatchId(arguments_.batchId);
    if (arguments_.batchId !== manifest.batchId) {
      throw new Error('The explicit batch does not match the manifest batch');
    }
    if (!arguments_.confirmedSha256 || arguments_.confirmedSha256 !== manifestSha256) {
      throw new Error('Apply and resume require the exact --confirm-sha value');
    }
    assertWriteEnabled();
    return applyImportPlan({
      prisma,
      plan,
      manifest,
      imageDirectory,
      imageStore,
      mode: arguments_.mode,
    });
  }, source.cleanup);
}

async function main(): Promise<void> {
  const arguments_ = parseArguments(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const prisma = new PrismaClient();
  try {
    let output: unknown;
    if (arguments_.mode === 'report') {
      assertBatchId(arguments_.batchId);
      output = await reportImportBatch(prisma, arguments_.batchId);
    } else if (arguments_.mode === 'disable-batch') {
      assertBatchId(arguments_.batchId);
      assertWriteEnabled();
      output = await disableImportBatch(prisma, arguments_.batchId);
    } else {
      output = await runManifestCommand(prisma, arguments_);
    }
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (/[/\\]import\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy import failed');
    process.exitCode = 1;
  });
}
