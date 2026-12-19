import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { extractLegacyData } from './extract.js';
import { detectImageSignature } from './image-extractor.js';
import {
  bufferValue,
  columnValue,
  parseInsertRows,
  streamMysqlDump,
  stringValue,
} from './mysql-dump-reader.js';
import { normalizeLegacyText } from './normalize.js';
import { assertSafeReport } from './report.js';
import type { LegacySafeReport, MysqlDumpRow } from './types.js';
import { validateManifest } from './validate.js';

const fixtureDirectory = path.resolve(process.cwd(), 'scripts/legacy/fixtures');
const fixtureDump = path.join(fixtureDirectory, 'synthetic.sql.fixture');
const fixtureSitemap = path.join(fixtureDirectory, 'synthetic-sitemap.xml');

test('streaming reader parses allowlisted rows and never emits excluded tables', async () => {
  const emitted: MysqlDumpRow[] = [];
  const summary = await streamMysqlDump({
    filePath: fixtureDump,
    onRow: (row) => {
      emitted.push(row);
    },
  });

  assert.equal(summary.rowsByTable.LISTINGS, 4);
  assert.equal(summary.rowsByTable.IMAGES, 3);
  assert.equal(emitted.some((row) => String(row.table).startsWith('AD_')), false);
  const firstListing = emitted.find((row) => row.table === 'LISTINGS');
  assert.ok(firstListing);
  assert.equal(stringValue(columnValue(firstListing, 'business_name')), "Darya's Cafe");
  assert.equal(stringValue(columnValue(firstListing, 'description')), 'Line one\nLine two');
  assert.equal(columnValue(firstListing, 'phone_number_2'), null);
  const firstImage = emitted.find((row) => row.table === 'IMAGES');
  assert.ok(firstImage);
  assert.equal(detectImageSignature(bufferValue(columnValue(firstImage, 'image'))), 'png');
});

test('tuple parser covers escaped quotes, NULL, multiline escapes, and malformed rows', () => {
  const rows = parseInsertRows("('it\\'s',NULL,'line one\\nline two',0x89504e47)", 4);
  assert.equal(rows[0][0], "it's");
  assert.equal(rows[0][1], null);
  assert.equal(rows[0][2], 'line one\nline two');
  assert.ok(Buffer.isBuffer(rows[0][3]));
  assert.throws(() => parseInsertRows("('missing')", 2), /expected 2/);
  assert.throws(() => parseInsertRows("('unterminated)", 1), /Unterminated/);
  assert.throws(() => parseInsertRows('(0xabc)', 1), /odd number of digits/);
});

test('Persian normalization changes character variants without semantic rewriting', () => {
  assert.equal(normalizeLegacyText('  كافه   دريا  '), 'کافه دریا');
  assert.equal(normalizeLegacyText('خط اول\\nخط دوم', { multiline: true }), 'خط اول\\nخط دوم');
});

test('extractor is deterministic, rejects bad images, and emits an aggregate-only report', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'persianpages-legacy-test-'));
  try {
    const run = async (name: string) => {
      const root = path.join(temp, name);
      const manifestPath = path.join(root, 'manifest.json');
      const reportPath = path.join(root, 'report.json');
      const result = await extractLegacyData({
        dumpPath: fixtureDump,
        sitemapPath: fixtureSitemap,
        manifestPath,
        reportPath,
        imageDirectory: path.join(root, 'images'),
        batchId: 'synthetic-test',
        strictExpectedCounts: false,
      });
      return {
        ...result,
        manifestText: await readFile(manifestPath, 'utf8'),
        report: JSON.parse(await readFile(reportPath, 'utf8')) as LegacySafeReport,
      };
    };

    const first = await run('first');
    const second = await run('second');
    assert.equal(first.manifestSha256, second.manifestSha256);
    assert.equal(first.manifestText, second.manifestText);
    assert.equal(first.manifest.counts.listingRows, 4);
    assert.equal(first.manifest.counts.sourceApprovedListings, 3);
    assert.equal(first.manifest.counts.excludedListings, 1);
    assert.equal(first.manifest.counts.selectedListings, 2);
    assert.equal(first.manifest.counts.acceptedImages, 1);
    assert.equal(first.manifest.counts.rejectedImages, 1);
    assert.equal(first.manifest.listings[0].title, 'کافه دریا');
    assert.equal(first.manifest.listings[0].city.nameEn, 'Toronto');
    assert.equal(first.manifest.listings[0].primaryCategory.modernCategorySlug, 'restaurant');
    assert.deepEqual(first.manifest.selection.excludedCountryCodes, ['IR']);
    assert.equal(first.manifest.listings.some((listing) => listing.country.code === 'IR'), false);
    assert.deepEqual(first.manifest.sitemapLegacyIds, [101, 103]);
    assert.notEqual(first.manifest.listings[0].slugCandidate, first.manifest.listings[1].slugCandidate);
    assertSafeReport(first.report);
    const reportText = JSON.stringify(first.report);
    assert.equal(reportText.includes('excluded-'), false);
    const tampered = structuredClone(first.manifest) as typeof first.manifest & { email?: string };
    tampered.email = 'unexpected-field';
    assert.throws(
      () => validateManifest(tampered, { strictExpectedCounts: false }),
      /allowlisted shape/,
    );
    const leakedIran = structuredClone(first.manifest);
    leakedIran.listings[0].country.code = 'IR';
    assert.throws(
      () => validateManifest(leakedIran, { strictExpectedCounts: false }),
      /excluded country/,
    );
    const wrongSource = structuredClone(first.manifest);
    wrongSource.source.site = 'iranlist.com' as typeof wrongSource.source.site;
    assert.throws(
      () => validateManifest(wrongSource, { strictExpectedCounts: false }),
      /Unexpected legacy source site/,
    );
    const unsafeImageKey = structuredClone(first.manifest);
    unsafeImageKey.listings[0].images[0].storageKey = `uploads/legacy/101/../${unsafeImageKey.listings[0].images[0].sha256}.webp`;
    assert.throws(
      () => validateManifest(unsafeImageKey, { strictExpectedCounts: false }),
      /invalid deterministic image key/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('duplicate listing IDs fail closed', async () => {
  await assert.rejects(
    streamMysqlDump({
      filePath: path.join(fixtureDirectory, 'duplicate-id.sql.fixture'),
      tables: ['LISTINGS'],
      onRow: (() => {
        const ids = new Set<number>();
        return (row: MysqlDumpRow) => {
          const id = Number(stringValue(columnValue(row, 'listing_id')));
          if (ids.has(id)) throw new Error(`Duplicate legacy listing ID ${id}`);
          ids.add(id);
        };
      })(),
    }),
    /Duplicate legacy listing ID 7/,
  );
});

test('extractor refuses stale files in the private image output', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'persianpages-legacy-stale-'));
  try {
    const imageDirectory = path.join(temp, 'images');
    await mkdir(imageDirectory, { recursive: true });
    await writeFile(path.join(imageDirectory, 'stale.webp'), 'not-an-output-image');
    await assert.rejects(
      extractLegacyData({
        dumpPath: fixtureDump,
        sitemapPath: fixtureSitemap,
        manifestPath: path.join(temp, 'manifest.json'),
        reportPath: path.join(temp, 'report.json'),
        imageDirectory,
        batchId: 'synthetic-test',
        strictExpectedCounts: false,
      }),
      /missing or stale files/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
