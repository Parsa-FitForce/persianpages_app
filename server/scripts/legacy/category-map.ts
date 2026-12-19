import { normalizeLegacyText, parseRequiredInteger } from './normalize.js';
import type {
  LegacyCategory,
  LegacyPrimaryCategory,
  ModernCategorySlug,
  MysqlDumpRow,
} from './types.js';
import { rowToObject, stringValue } from './mysql-dump-reader.js';

// Only primary categories used by the 51 approved listings outside Iran are
// eligible for recovery. Keeping this map explicit makes taxonomy drift and
// accidental expansion of the import scope fail closed.
export const DIASPORA_PRIMARY_CATEGORY_MAP: Readonly<Record<number, ModernCategorySlug>> = {
  5: 'services',
  6: 'beauty',
  7: 'education',
  8: 'education',
  10: 'education',
  11: 'education',
  12: 'education',
  14: 'services',
  15: 'services',
  16: 'financial',
  20: 'medical',
  27: 'medical',
  29: 'services',
  30: 'services',
  39: 'restaurant',
  44: 'services',
  47: 'services',
  51: 'services',
  53: 'services',
  54: 'services',
  55: 'services',
  59: 'grocery',
  62: 'services',
  67: 'services',
  73: 'services',
  76: 'services',
  80: 'financial',
  82: 'legal',
  84: 'real-estate',
  89: 'services',
  90: 'services',
  97: 'services',
};

export function categoryFromDumpRow(row: MysqlDumpRow): LegacyCategory {
  if (row.table !== 'BUSINESS_CATEGORIES') {
    throw new Error('Category mapper received a non-category row');
  }
  const record = rowToObject(row);
  const legacyId = parseRequiredInteger(stringValue(record.bus_cat_id), 'BUSINESS_CATEGORIES.bus_cat_id');
  const nameEn = normalizeLegacyText(stringValue(record.bus_cat_name));
  const nameFa = normalizeLegacyText(stringValue(record.bus_cat_name_fa));
  if (!nameEn || !nameFa) throw new Error(`Category ${legacyId} is missing a required label`);
  return { legacyId, nameEn, nameFa };
}

export function buildCategoryMap(categories: LegacyCategory[]): Map<number, LegacyCategory> {
  const result = new Map<number, LegacyCategory>();
  for (const category of categories) {
    if (result.has(category.legacyId)) {
      throw new Error(`Duplicate legacy category ID ${category.legacyId}`);
    }
    result.set(category.legacyId, category);
  }
  return result;
}

export function resolveCategory(
  categoryId: number,
  categories: ReadonlyMap<number, LegacyCategory>,
): LegacyCategory {
  const category = categories.get(categoryId);
  if (!category) throw new Error(`Unmapped legacy category ID ${categoryId}`);
  return category;
}

export function resolvePrimaryCategory(
  categoryId: number,
  categories: ReadonlyMap<number, LegacyCategory>,
): LegacyPrimaryCategory {
  const category = resolveCategory(categoryId, categories);
  const modernCategorySlug = DIASPORA_PRIMARY_CATEGORY_MAP[categoryId];
  if (!modernCategorySlug) {
    throw new Error(`Unmapped diaspora primary category ID ${categoryId}`);
  }
  return { ...category, modernCategorySlug };
}
