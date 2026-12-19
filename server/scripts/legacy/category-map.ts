import { normalizeLegacyText, parseRequiredInteger } from './normalize.js';
import type { LegacyCategory, MysqlDumpRow } from './types.js';
import { rowToObject, stringValue } from './mysql-dump-reader.js';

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
