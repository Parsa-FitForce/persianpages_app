import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { LegacyImageAsset, LegacyImageRole } from './types.js';

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export type SupportedImageSignature = 'jpeg' | 'png' | 'gif' | 'webp';

export function detectImageSignature(input: Buffer): SupportedImageSignature | null {
  if (input.length >= 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return 'jpeg';
  if (input.length >= 8 && input.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (input.length >= 6) {
    const header = input.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') return 'gif';
  }
  if (
    input.length >= 12
    && input.subarray(0, 4).toString('ascii') === 'RIFF'
    && input.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'webp';
  return null;
}

export function normalizeImageRole(value: string | null): LegacyImageRole {
  return (value || '').toLocaleLowerCase('en-US').includes('logo') ? 'logo' : 'photo';
}

export interface SanitizeLegacyImageOptions {
  input: Buffer;
  legacyListingId: number;
  role: LegacyImageRole;
  sequence: number;
  outputDirectory: string;
}

export async function sanitizeLegacyImage(
  options: SanitizeLegacyImageOptions,
): Promise<LegacyImageAsset> {
  if (options.input.length === 0 || options.input.length > MAX_INPUT_BYTES) {
    throw new Error('Image input size is outside the accepted range');
  }
  const signature = detectImageSignature(options.input);
  if (!signature) throw new Error('Unsupported or invalid image signature');

  const sourceSha256 = createHash('sha256').update(options.input).digest('hex');
  const source = sharp(options.input, {
    animated: false,
    failOn: 'error',
    limitInputPixels: 40_000_000,
  });
  const metadata = await source.metadata();
  if (!metadata.width || !metadata.height || !metadata.format) {
    throw new Error('Image decoder did not return valid dimensions');
  }
  if (metadata.format !== signature) {
    throw new Error('Image signature and decoded format do not agree');
  }

  let output = await sharp(options.input, { animated: false, failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();
  if (output.length > MAX_OUTPUT_BYTES) {
    output = await sharp(options.input, { animated: false, failOn: 'error', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 72, effort: 4 })
      .toBuffer();
  }
  if (output.length > MAX_OUTPUT_BYTES) throw new Error('Sanitized image exceeds the output size limit');

  const outputMetadata = await sharp(output).metadata();
  if (!outputMetadata.width || !outputMetadata.height || outputMetadata.format !== 'webp') {
    throw new Error('Sanitized image failed output validation');
  }
  const sha256 = createHash('sha256').update(output).digest('hex');
  const storageKey = `uploads/legacy/${options.legacyListingId}/${sha256}.webp`;
  const outputPath = path.join(options.outputDirectory, String(options.legacyListingId), `${sha256}.webp`);
  await mkdir(path.dirname(outputPath), { recursive: true });
  try {
    const existing = await readFile(outputPath);
    if (!existing.equals(output)) throw new Error('Deterministic image path contains different bytes');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await writeFile(outputPath, output, { mode: 0o600 });
  }

  return {
    role: options.role,
    sequence: options.sequence,
    sourceSha256,
    sha256,
    storageKey,
    width: outputMetadata.width,
    height: outputMetadata.height,
    bytes: output.length,
    format: 'webp',
  };
}
