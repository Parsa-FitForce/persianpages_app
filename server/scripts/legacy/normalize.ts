const PERSIAN_VARIANTS: Record<string, string> = {
  '\u064a': '\u06cc',
  '\u0649': '\u06cc',
  '\u0643': '\u06a9',
  '\u06c0': '\u0647',
  '\u0629': '\u0647',
  '\u0640': '',
};

const TRANSLITERATION: Record<string, string> = {
  'آ': 'a', 'ا': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's',
  'ج': 'j', 'چ': 'ch', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z',
  'ر': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's',
  'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'gh', 'ک': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'و': 'v', 'ه': 'h', 'ی': 'y', 'ئ': 'y', 'ؤ': 'v', 'إ': 'e',
  'أ': 'a', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '‌': '-',
};

function replacePersianVariants(value: string): string {
  let result = '';
  for (const character of value.normalize('NFC')) {
    result += PERSIAN_VARIANTS[character] ?? character;
  }
  return result;
}

export function normalizeLegacyText(
  value: string | null | undefined,
  options: { multiline?: boolean } = {},
): string | null {
  if (value == null) return null;

  const normalized = replacePersianVariants(value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\u00a0/g, ' ');

  if (!options.multiline) {
    const compact = normalized.replace(/\s+/g, ' ').trim();
    return compact || null;
  }

  const compact = normalized
    .split('\n')
    .map((line) => line.replace(/[\t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return compact || null;
}

export function normalizeLookupKey(value: string): string {
  return (normalizeLegacyText(value) || '')
    .toLocaleLowerCase('en-US')
    .replace(/[._'’`-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function latinSlug(value: string): string {
  let transliterated = '';
  for (const character of replacePersianVariants(value)) {
    transliterated += TRANSLITERATION[character] ?? character;
  }

  return transliterated
    .toLocaleLowerCase('en-US')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

export function buildSlugCandidate(title: string, city: string, legacyId: number): string {
  return latinSlug(`${title} ${city}`) || `listing-${legacyId}`;
}

export function assignDeterministicSlugs<T extends { legacyRecordId: number; title: string; city: { nameEn: string } }>(
  records: T[],
): Map<number, string> {
  const assigned = new Map<number, string>();
  const used = new Set<string>();

  for (const record of [...records].sort((a, b) => a.legacyRecordId - b.legacyRecordId)) {
    const base = buildSlugCandidate(record.title, record.city.nameEn, record.legacyRecordId);
    let candidate = base;
    if (used.has(candidate)) candidate = `${base}-${record.legacyRecordId}`;
    while (used.has(candidate)) candidate = `${candidate}-${record.legacyRecordId}`;
    used.add(candidate);
    assigned.set(record.legacyRecordId, candidate);
  }

  return assigned;
}

export function parseRequiredInteger(value: string | null, field: string): number {
  if (value == null || !/^-?\d+$/.test(value.trim())) {
    throw new Error(`Invalid required integer in ${field}`);
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed)) throw new Error(`Out-of-range integer in ${field}`);
  return parsed;
}

export function parseOptionalNumber(value: string | null, field: string): number | null {
  if (value == null || value.trim() === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid number in ${field}`);
  return parsed;
}

export function normalizeLegacyDate(value: string | null): string | null {
  if (value == null || value === '0000-00-00') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid legacy date');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid legacy date');
  }
  return date.toISOString();
}
