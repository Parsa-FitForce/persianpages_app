import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  MODERN_CATEGORY_SLUGS,
  type LegacyListingManifestRecord,
  type LegacyManifest,
  type ModernCategorySlug,
} from './types.js';
import { validateManifest } from './validate.js';
import { MIN_INDEXABLE_LISTING_DESCRIPTION_LENGTH } from '../../src/utils/seo.js';

export const REVIEW_DISPOSITIONS = [
  'READY_FOR_QA',
  'HOLD',
  'DUPLICATE',
  'RETIRE',
] as const;

export type ReviewDisposition = (typeof REVIEW_DISPOSITIONS)[number];

const REVIEW_SOURCE_TYPES = [
  'official',
  'government',
  'regulator',
  'directory',
  'archive',
] as const;

const REVIEW_EVIDENCE_FIELDS = [
  'identity',
  'status',
  'address',
  'phone',
  'website',
  'services',
  'language',
  'license',
  'duplicate',
  'relocation',
] as const;

type ReviewSourceType = (typeof REVIEW_SOURCE_TYPES)[number];
type ReviewEvidenceField = (typeof REVIEW_EVIDENCE_FIELDS)[number];

export interface ReviewEvidence {
  url: string;
  checkedAt: string;
  sourceType: ReviewSourceType;
  supports: ReviewEvidenceField[];
  note?: string;
}

export interface ProposedListingContent {
  title: string;
  titleEn: string;
  description: string;
  phone: string | null;
  website: string | null;
  address: string;
  cityNameEn: string;
  cityNameFa: string;
  countryCode: string;
  categorySlug: ModernCategorySlug;
  approvedImageSha256: string[];
  contentVerifiedAt: string;
}

export interface LegacyReviewRecord {
  legacyRecordId: number;
  disposition: ReviewDisposition;
  reason: string;
  evidence: ReviewEvidence[];
  proposed?: ProposedListingContent;
  duplicateOfLegacyRecordId?: number;
}

export interface LegacyReviewPacket {
  schemaVersion: 1;
  batchId: string;
  manifestSha256: string;
  reviewedAt: string;
  records: LegacyReviewRecord[];
}

export interface ReviewSummary {
  schemaVersion: 1;
  batchId: string;
  manifestSha256: string;
  records: number;
  dispositions: Record<ReviewDisposition, number>;
  databaseWritesEnabled: false;
  productionStateChanged: false;
}

type ValidateReviewOptions = {
  expectedRecordCount?: number;
  now?: Date;
  maxEvidenceAgeDays?: number;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string, maxLength = 2_000): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > maxLength) {
    throw new Error(`${label} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return value.trim();
}

function parseTimestamp(value: unknown, label: string): Date {
  const text = requiredString(value, label, 40);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== text) {
    throw new Error(`${label} must be a canonical ISO timestamp`);
  }
  return parsed;
}

function containsPersianText(value: string): boolean {
  return /[\u0600-\u06ff]/u.test(value);
}

function validateEvidence(
  raw: unknown,
  label: string,
  reviewedAt: Date,
  oldestEvidenceAt: Date,
): ReviewEvidence {
  if (!isObject(raw)) throw new Error(`${label} must be an object`);
  const urlText = requiredString(raw.url, `${label}.url`, 2_000);
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    throw new Error(`${label}.url must be an absolute HTTP(S) URL`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol)
    || url.username
    || url.password
  ) {
    throw new Error(`${label}.url must be a credential-free HTTP(S) URL`);
  }
  const checkedAt = parseTimestamp(raw.checkedAt, `${label}.checkedAt`);
  if (checkedAt > reviewedAt || checkedAt < oldestEvidenceAt) {
    throw new Error(`${label}.checkedAt is outside the allowed review window`);
  }
  if (!REVIEW_SOURCE_TYPES.includes(raw.sourceType as ReviewSourceType)) {
    throw new Error(`${label}.sourceType is invalid`);
  }
  const sourceType = raw.sourceType as ReviewSourceType;
  if (!Array.isArray(raw.supports) || raw.supports.length === 0) {
    throw new Error(`${label}.supports must contain at least one field`);
  }
  const supports = raw.supports.map((field, index) => {
    if (!REVIEW_EVIDENCE_FIELDS.includes(field as ReviewEvidenceField)) {
      throw new Error(`${label}.supports[${index}] is invalid`);
    }
    return field as ReviewEvidenceField;
  });
  if (new Set(supports).size !== supports.length) {
    throw new Error(`${label}.supports contains duplicates`);
  }
  const note = raw.note === undefined
    ? undefined
    : requiredString(raw.note, `${label}.note`, 500);
  return {
    url: url.href,
    checkedAt: checkedAt.toISOString(),
    sourceType,
    supports,
    ...(note === undefined ? {} : { note }),
  };
}

function validateProposedContent(
  raw: unknown,
  source: LegacyListingManifestRecord,
  label: string,
  reviewedAt: Date,
  oldestEvidenceAt: Date,
): ProposedListingContent {
  if (!isObject(raw)) throw new Error(`${label} must be an object`);
  const title = requiredString(raw.title, `${label}.title`, 120);
  const titleEn = requiredString(raw.titleEn, `${label}.titleEn`, 120);
  const description = requiredString(raw.description, `${label}.description`, 1_200);
  if (description.length < MIN_INDEXABLE_LISTING_DESCRIPTION_LENGTH) {
    throw new Error(
      `${label}.description must contain at least ${MIN_INDEXABLE_LISTING_DESCRIPTION_LENGTH} characters`,
    );
  }
  const address = requiredString(raw.address, `${label}.address`, 300);
  const cityNameEn = requiredString(raw.cityNameEn, `${label}.cityNameEn`, 100);
  const cityNameFa = requiredString(raw.cityNameFa, `${label}.cityNameFa`, 100);
  if (![title, description, cityNameFa].every(containsPersianText)) {
    throw new Error(`${label} must include Persian title, description, and city text`);
  }
  const phone = requiredString(raw.phone, `${label}.phone`, 20);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error(`${label}.phone must be E.164`);
  let websiteText: string | null = null;
  if (raw.website !== null) {
    let website: URL;
    try {
      website = new URL(String(raw.website));
    } catch {
      throw new Error(`${label}.website must be null or an absolute HTTPS URL`);
    }
    if (website.protocol !== 'https:' || website.username || website.password) {
      throw new Error(`${label}.website must be null or a credential-free HTTPS URL`);
    }
    websiteText = website.href;
  }
  const countryCode = requiredString(raw.countryCode, `${label}.countryCode`, 2).toUpperCase();
  if (countryCode === 'IR' || countryCode !== source.country.code) {
    throw new Error(`${label}.countryCode must remain the non-Iran source country`);
  }
  if (!MODERN_CATEGORY_SLUGS.includes(raw.categorySlug as ModernCategorySlug)) {
    throw new Error(`${label}.categorySlug is invalid`);
  }
  const categorySlug = raw.categorySlug as ModernCategorySlug;
  if (!Array.isArray(raw.approvedImageSha256)) {
    throw new Error(`${label}.approvedImageSha256 must be an array`);
  }
  const sourceImageHashes = new Set(source.images.map(({ sha256 }) => sha256));
  const approvedHashes = raw.approvedImageSha256.map((hash, index) => {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !sourceImageHashes.has(hash)) {
      throw new Error(`${label}.approvedImageSha256[${index}] is not a source image`);
    }
    return hash;
  });
  if (new Set(approvedHashes).size !== approvedHashes.length) {
    throw new Error(`${label}.approvedImageSha256 contains duplicates`);
  }
  const contentVerifiedAt = parseTimestamp(raw.contentVerifiedAt, `${label}.contentVerifiedAt`);
  if (contentVerifiedAt > reviewedAt || contentVerifiedAt < oldestEvidenceAt) {
    throw new Error(`${label}.contentVerifiedAt is outside the allowed review window`);
  }
  return {
    title,
    titleEn,
    description,
    phone,
    website: websiteText,
    address,
    cityNameEn,
    cityNameFa,
    countryCode,
    categorySlug,
    approvedImageSha256: approvedHashes,
    contentVerifiedAt: contentVerifiedAt.toISOString(),
  };
}

export function validateReviewPacket(
  rawPacket: unknown,
  manifest: LegacyManifest,
  manifestSha256: string,
  options: ValidateReviewOptions = {},
): { packet: LegacyReviewPacket; summary: ReviewSummary } {
  if (!isObject(rawPacket)) throw new Error('Review packet must be an object');
  if (rawPacket.schemaVersion !== 1) throw new Error('Unsupported review packet schema version');
  if (rawPacket.batchId !== manifest.batchId) throw new Error('Review packet batch does not match manifest');
  if (rawPacket.manifestSha256 !== manifestSha256) {
    throw new Error('Review packet hash does not match manifest');
  }
  const now = options.now || new Date();
  if (Number.isNaN(now.getTime())) throw new Error('Current review time is invalid');
  const reviewedAt = parseTimestamp(rawPacket.reviewedAt, 'reviewedAt');
  if (reviewedAt > now) throw new Error('reviewedAt may not be in the future');
  const maxEvidenceAgeDays = options.maxEvidenceAgeDays ?? 90;
  if (!Number.isSafeInteger(maxEvidenceAgeDays) || maxEvidenceAgeDays < 1 || maxEvidenceAgeDays > 365) {
    throw new Error('maxEvidenceAgeDays must be an integer from 1 to 365');
  }
  const oldestEvidenceAt = new Date(now.getTime() - maxEvidenceAgeDays * 86_400_000);
  if (reviewedAt < oldestEvidenceAt) {
    throw new Error('reviewedAt is outside the allowed review window');
  }
  if (!Array.isArray(rawPacket.records)) throw new Error('records must be an array');
  const expectedRecordCount = options.expectedRecordCount ?? 10;
  if (rawPacket.records.length !== expectedRecordCount) {
    throw new Error(`Review packet must contain exactly ${expectedRecordCount} records`);
  }

  const sourceById = new Map(manifest.listings.map((listing) => [listing.legacyRecordId, listing]));
  const reviewedIds = new Set<number>();
  const records: LegacyReviewRecord[] = rawPacket.records.map((rawRecord, index) => {
    const label = `records[${index}]`;
    if (!isObject(rawRecord)) throw new Error(`${label} must be an object`);
    const legacyRecordId = rawRecord.legacyRecordId;
    if (!Number.isSafeInteger(legacyRecordId) || Number(legacyRecordId) <= 0) {
      throw new Error(`${label}.legacyRecordId is invalid`);
    }
    if (reviewedIds.has(Number(legacyRecordId))) throw new Error('Review packet contains duplicate record IDs');
    reviewedIds.add(Number(legacyRecordId));
    const source = sourceById.get(Number(legacyRecordId));
    if (!source) throw new Error(`${label}.legacyRecordId is not in the source manifest`);
    if (!REVIEW_DISPOSITIONS.includes(rawRecord.disposition as ReviewDisposition)) {
      throw new Error(`${label}.disposition is invalid`);
    }
    const disposition = rawRecord.disposition as ReviewDisposition;
    const reason = requiredString(rawRecord.reason, `${label}.reason`, 1_000);
    if (reason.length < 20) throw new Error(`${label}.reason must contain at least 20 characters`);
    if (!Array.isArray(rawRecord.evidence) || rawRecord.evidence.length === 0) {
      throw new Error(`${label}.evidence must contain at least one source`);
    }
    const evidence = rawRecord.evidence.map((entry, evidenceIndex) => validateEvidence(
      entry,
      `${label}.evidence[${evidenceIndex}]`,
      reviewedAt,
      oldestEvidenceAt,
    ));
    if (new Set(evidence.map(({ url }) => url)).size !== evidence.length) {
      throw new Error(`${label}.evidence contains duplicate URLs`);
    }

    let proposed: ProposedListingContent | undefined;
    if (disposition === 'READY_FOR_QA') {
      if (evidence.length < 2) throw new Error(`${label} needs at least two independent sources`);
      if (!evidence.some(({ sourceType }) => ['official', 'government', 'regulator'].includes(sourceType))) {
        throw new Error(`${label} needs an authoritative source`);
      }
      proposed = validateProposedContent(
        rawRecord.proposed,
        source,
        `${label}.proposed`,
        reviewedAt,
        oldestEvidenceAt,
      );
      const supported = new Set(evidence.flatMap(({ supports }) => supports));
      const requiredEvidence: ReviewEvidenceField[] = [
        'identity', 'status', 'address', 'phone', 'services', 'language',
      ];
      if (proposed.website) requiredEvidence.push('website');
      const missing = requiredEvidence.filter((field) => !supported.has(field));
      if (missing.length > 0) throw new Error(`${label} lacks evidence for: ${missing.join(', ')}`);
      if (rawRecord.duplicateOfLegacyRecordId !== undefined) {
        throw new Error(`${label} READY_FOR_QA may not declare a duplicate target`);
      }
    } else if (rawRecord.proposed !== undefined) {
      throw new Error(`${label} may only propose public content when READY_FOR_QA`);
    }

    if (disposition === 'DUPLICATE') {
      if (!Number.isSafeInteger(rawRecord.duplicateOfLegacyRecordId)) {
        throw new Error(`${label}.duplicateOfLegacyRecordId is required`);
      }
      if (rawRecord.duplicateOfLegacyRecordId === legacyRecordId) {
        throw new Error(`${label} may not duplicate itself`);
      }
      if (!evidence.some(({ supports }) => supports.includes('duplicate'))) {
        throw new Error(`${label} needs duplicate evidence`);
      }
    } else if (rawRecord.duplicateOfLegacyRecordId !== undefined) {
      throw new Error(`${label} may only declare a duplicate target when DUPLICATE`);
    }
    if (disposition === 'RETIRE' && evidence.length < 2) {
      throw new Error(`${label} RETIRE needs at least two independent sources`);
    }

    return {
      legacyRecordId: Number(legacyRecordId),
      disposition,
      reason,
      evidence,
      proposed,
      duplicateOfLegacyRecordId: rawRecord.duplicateOfLegacyRecordId as number | undefined,
    };
  });

  const reviewedById = new Map(records.map((record) => [record.legacyRecordId, record]));
  for (const record of records) {
    if (record.disposition !== 'DUPLICATE') continue;
    const target = reviewedById.get(record.duplicateOfLegacyRecordId!);
    if (!target) {
      throw new Error('Duplicate target must be included in the same review packet');
    }
    if (['DUPLICATE', 'RETIRE'].includes(target.disposition)) {
      throw new Error('Duplicate target must be a direct, non-retired canonical record');
    }
  }

  const dispositions: ReviewSummary['dispositions'] = {
    READY_FOR_QA: 0,
    HOLD: 0,
    DUPLICATE: 0,
    RETIRE: 0,
  };
  records.forEach(({ disposition }) => { dispositions[disposition] += 1; });
  const packet: LegacyReviewPacket = {
    schemaVersion: 1,
    batchId: manifest.batchId,
    manifestSha256,
    reviewedAt: reviewedAt.toISOString(),
    records,
  };
  return {
    packet,
    summary: {
      schemaVersion: 1,
      batchId: manifest.batchId,
      manifestSha256,
      records: records.length,
      dispositions,
      databaseWritesEnabled: false,
      productionStateChanged: false,
    },
  };
}

function parseArguments(argv: string[]): {
  manifestPath: string;
  reviewPath: string;
  pilotSize: number;
} {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!['--manifest', '--review', '--pilot-size'].includes(flag) || !value || values.has(flag)) {
      throw new Error('Usage: npm run legacy:review -- --manifest <manifest.json> --review <review.json> [--pilot-size 10]');
    }
    values.set(flag, value);
  }
  const manifestPath = values.get('--manifest');
  const reviewPath = values.get('--review');
  const pilotSize = Number(values.get('--pilot-size') || '10');
  if (!manifestPath || !reviewPath || !Number.isSafeInteger(pilotSize) || pilotSize < 1 || pilotSize > 51) {
    throw new Error('Usage: npm run legacy:review -- --manifest <manifest.json> --review <review.json> [--pilot-size 10]');
  }
  return { manifestPath, reviewPath, pilotSize };
}

async function main(): Promise<void> {
  const { manifestPath, reviewPath, pilotSize } = parseArguments(process.argv.slice(2));
  const manifestBytes = await readFile(manifestPath);
  const reviewBytes = await readFile(reviewPath);
  if (manifestBytes.length === 0 || manifestBytes.length > 5 * 1024 * 1024) {
    throw new Error('Manifest size is outside the accepted range');
  }
  if (reviewBytes.length === 0 || reviewBytes.length > 1 * 1024 * 1024) {
    throw new Error('Review packet size is outside the accepted range');
  }
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as LegacyManifest;
  const validation = validateManifest(manifest);
  const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
  if (validation.manifestSha256 !== manifestSha256) {
    throw new Error('Manifest bytes are not in canonical validated form');
  }
  const review = JSON.parse(reviewBytes.toString('utf8')) as unknown;
  const { summary } = validateReviewPacket(review, manifest, manifestSha256, {
    expectedRecordCount: pilotSize,
  });
  console.log(JSON.stringify(summary, null, 2));
}

if (/[/\\]review\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy review failed');
    process.exitCode = 1;
  });
}
