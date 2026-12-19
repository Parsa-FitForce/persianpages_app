export const LEGACY_ROUTE_SOURCE = 'persianpages.com';
export const MAX_LEGACY_LISTING_ID = 2_147_483_647;

const SITE_NAME = 'PersianPages';
const SITE_URL = 'https://persianpages.com';
const DEFAULT_IMAGE = `${SITE_URL}/og-default.png`;

export type LegacyRouteKind = 'listing' | 'alias' | 'country';
export type LegacyRouteDispositionValue = 'PENDING' | 'REDIRECT' | 'GONE';

export type LegacyRouteTarget = {
  id: string;
  slug: string | null;
  isActive: boolean;
};

export type LegacyRouteRecord = {
  source: string;
  kind: string;
  disposition: LegacyRouteDispositionValue;
  targetPath: string | null;
  targetListing: LegacyRouteTarget | null;
};

export type LegacyRouteMetadata = {
  title: string;
  description: string;
  image?: string;
  url: string;
  type: 'website';
  noindex: boolean;
  statusCode: 301 | 404 | 410;
  location?: string;
  bodyHtml?: string;
};

export function parseLegacyListingId(value: string): number | null {
  if (!/^[0-9]{1,10}$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LEGACY_LISTING_ID) return null;
  return parsed;
}

export function normalizeLegacyCountryCode(value: string): string | null {
  if (!/^[a-z]{2}$/i.test(value)) return null;
  return value.toUpperCase();
}

export function normalizeLegacyAlias(value: string): string | null {
  const normalized = value.toLocaleLowerCase('en-US');
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(normalized)) return null;
  return normalized;
}

function notFoundMetadata(publicPath: string): LegacyRouteMetadata {
  return {
    title: `صفحه یافت نشد | ${SITE_NAME}`,
    description: 'صفحه مورد نظر پیدا نشد.',
    image: DEFAULT_IMAGE,
    url: `${SITE_URL}${publicPath}`,
    type: 'website',
    noindex: true,
    statusCode: 404,
    bodyHtml: '<main><h1>صفحه یافت نشد</h1><p><a href="/">بازگشت به صفحه اصلی</a></p></main>',
  };
}

function goneMetadata(publicPath: string): LegacyRouteMetadata {
  return {
    title: `صفحه حذف شده است | ${SITE_NAME}`,
    description: 'این صفحه قدیمی دیگر در دسترس نیست.',
    image: DEFAULT_IMAGE,
    url: `${SITE_URL}${publicPath}`,
    type: 'website',
    noindex: true,
    statusCode: 410,
    bodyHtml: '<main><h1>این صفحه دیگر در دسترس نیست</h1><p><a href="/">بازگشت به صفحه اصلی</a></p></main>',
  };
}

function redirectMetadata(publicPath: string, targetPath: string): LegacyRouteMetadata {
  return {
    title: `انتقال دائمی | ${SITE_NAME}`,
    description: 'این صفحه به نشانی جدید منتقل شده است.',
    url: `${SITE_URL}${publicPath}`,
    type: 'website',
    noindex: true,
    statusCode: 301,
    location: `${SITE_URL}${targetPath}`,
  };
}

function currentListingPath(target: LegacyRouteTarget | null): string | null {
  if (!target?.isActive) return null;
  const identifier = target.slug || target.id;
  if (!identifier) return null;
  return `/listing/${encodeURIComponent(identifier)}`;
}

function currentCountryPath(targetPath: string | null): string | null {
  if (!targetPath || !/^\/browse\/[a-z]{2}$/.test(targetPath)) return null;
  return targetPath;
}

export function resolveLegacyRouteMetadata(
  route: LegacyRouteRecord | null,
  expectedKind: LegacyRouteKind,
  publicPath: string,
): LegacyRouteMetadata {
  if (
    !route
    || route.source !== LEGACY_ROUTE_SOURCE
    || route.kind !== expectedKind
    || route.disposition === 'PENDING'
  ) {
    return notFoundMetadata(publicPath);
  }

  if (route.disposition === 'GONE') {
    return goneMetadata(publicPath);
  }

  const targetPath = expectedKind === 'country'
    ? currentCountryPath(route.targetPath)
    : currentListingPath(route.targetListing);

  if (!targetPath) return notFoundMetadata(publicPath);
  return redirectMetadata(publicPath, targetPath);
}
