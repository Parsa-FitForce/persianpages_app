import { latinSlug, normalizeLegacyText, normalizeLookupKey } from './normalize.js';
import type { LegacyCity, LegacyCountry, MysqlDumpRow } from './types.js';
import { rowToObject, stringValue } from './mysql-dump-reader.js';

const COUNTRY_MAP: Record<string, LegacyCountry> = {
  IR: { code: 'IR', slug: 'ir', nameEn: 'Iran', nameFa: 'ایران' },
  US: { code: 'US', slug: 'us', nameEn: 'United States', nameFa: 'آمریکا' },
  CA: { code: 'CA', slug: 'ca', nameEn: 'Canada', nameFa: 'کانادا' },
  AE: { code: 'AE', slug: 'ae', nameEn: 'United Arab Emirates', nameFa: 'امارات متحده عربی' },
  DE: { code: 'DE', slug: 'de', nameEn: 'Germany', nameFa: 'آلمان' },
  GB: { code: 'GB', slug: 'gb', nameEn: 'United Kingdom', nameFa: 'انگلستان' },
  SE: { code: 'SE', slug: 'se', nameEn: 'Sweden', nameFa: 'سوئد' },
  FR: { code: 'FR', slug: 'fr', nameEn: 'France', nameFa: 'فرانسه' },
  UN: { code: 'UN', slug: 'world', nameEn: 'Worldwide', nameFa: 'جهان' },
};

interface CityOverride {
  nameEn: string;
  nameFa: string;
  slug: string;
}

const CITY_OVERRIDES: Record<string, CityOverride> = {
  'IR:bandar abass': {
    nameEn: 'Bandar Abbas',
    nameFa: 'بندرعباس',
    slug: 'bandar-abbas',
  },
  'US:los angeles': {
    nameEn: 'Los Angeles',
    nameFa: 'لس‌آنجلس',
    slug: 'los-angeles',
  },
  'US:new york': {
    nameEn: 'New York',
    nameFa: 'نیویورک',
    slug: 'new-york',
  },
  'CA:vancouver': {
    nameEn: 'Vancouver',
    nameFa: 'ونکوور',
    slug: 'vancouver',
  },
  'CA:richmond hill': {
    nameEn: 'Richmond Hill',
    nameFa: 'ریچموند‌هیل',
    slug: 'richmond-hill',
  },
  'CA:vaughan': {
    nameEn: 'Vaughan',
    nameFa: 'وان',
    slug: 'vaughan',
  },
};

const CITY_ALIASES: Record<string, string> = {
  'IR:bandar abass': 'IR:bandar abbas',
};

function cityKey(countryCode: string, name: string): string {
  return `${countryCode.toUpperCase()}:${normalizeLookupKey(name)}`;
}

export function resolveCountry(countryCode: string | null): LegacyCountry {
  const code = (countryCode || '').trim().toUpperCase();
  const country = COUNTRY_MAP[code];
  if (!country) throw new Error(`Unmapped legacy country code ${code || '(blank)'}`);
  return country;
}

export function cityFromDumpRow(row: MysqlDumpRow): LegacyCity {
  if (row.table !== 'CITIES') throw new Error('City mapper received a non-city row');
  const record = rowToObject(row);
  const countryCode = (stringValue(record.country_code) || '').trim().toUpperCase();
  resolveCountry(countryCode);
  const rawNameEn = normalizeLegacyText(stringValue(record.city_name));
  const rawNameFa = normalizeLegacyText(stringValue(record.city_name_fa));
  if (!rawNameEn || !rawNameFa) throw new Error('Legacy city is missing a required label');

  const override = CITY_OVERRIDES[cityKey(countryCode, rawNameEn)];
  const nameEn = override?.nameEn ?? rawNameEn;
  const nameFa = override?.nameFa ?? rawNameFa;
  const slug = override?.slug ?? latinSlug(nameEn);
  if (!slug) throw new Error(`Legacy city ${countryCode}:${rawNameEn} has no stable slug`);

  return {
    countryCode,
    nameEn,
    nameFa,
    parentNameEn: normalizeLegacyText(stringValue(record.parent_city_name)),
    parentNameFa: normalizeLegacyText(stringValue(record.parent_city_name_fa)),
    slug,
  };
}

export function buildCityMap(cities: LegacyCity[]): Map<string, LegacyCity> {
  const result = new Map<string, LegacyCity>();
  for (const city of cities) {
    const key = cityKey(city.countryCode, city.nameEn);
    if (result.has(key)) throw new Error(`Duplicate legacy city ${key}`);
    result.set(key, city);
  }

  for (const [alias, target] of Object.entries(CITY_ALIASES)) {
    const canonical = result.get(target);
    if (canonical) result.set(alias, canonical);
  }
  return result;
}

export function resolveCity(
  countryCode: string,
  rawCityName: string | null,
  cities: ReadonlyMap<string, LegacyCity>,
): LegacyCity {
  const name = normalizeLegacyText(rawCityName);
  if (!name) throw new Error('Listing has no city');
  const directKey = cityKey(countryCode, name);
  const city = cities.get(directKey);
  if (!city) throw new Error(`Unmapped legacy city ${directKey}`);
  return city;
}

export function knownCountryCodes(): string[] {
  return Object.keys(COUNTRY_MAP).sort();
}
