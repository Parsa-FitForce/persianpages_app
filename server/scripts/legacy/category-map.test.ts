import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DIASPORA_PRIMARY_CATEGORY_MAP,
  resolvePrimaryCategory,
} from './category-map.js';
import type { LegacyCategory } from './types.js';

const EXPECTED_DIASPORA_PRIMARY_CATEGORY_IDS = [
  5, 6, 7, 8, 10, 11, 12, 14, 15, 16, 20, 27, 29, 30, 39, 44,
  47, 51, 53, 54, 55, 59, 62, 67, 73, 76, 80, 82, 84, 89, 90, 97,
];

test('diaspora primary taxonomy mapping has exact 32-category coverage', () => {
  assert.deepEqual(
    Object.keys(DIASPORA_PRIMARY_CATEGORY_MAP).map(Number).sort((a, b) => a - b),
    EXPECTED_DIASPORA_PRIMARY_CATEGORY_IDS,
  );
});

test('diaspora primary taxonomy mapping fails closed on an unknown ID', () => {
  const categories = new Map<number, LegacyCategory>([
    [999, { legacyId: 999, nameEn: 'Unknown', nameFa: 'نامشخص' }],
  ]);
  assert.throws(
    () => resolvePrimaryCategory(999, categories),
    /Unmapped diaspora primary category ID 999/,
  );
});
