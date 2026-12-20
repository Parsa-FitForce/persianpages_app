import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const SITE_URL = (process.env.SMOKE_SITE_URL || 'https://persianpages.com').replace(/\/$/, '');
const API_URL = (process.env.SMOKE_API_URL || 'https://api.persianpages.com').replace(/\/$/, '');
const LISTING_PATH = process.env.SMOKE_LISTING_PATH || '/listing/sohi-law-group';
const LISTING_TITLE = process.env.SMOKE_LISTING_TITLE || 'گروه حقوقی سوهی';
const LISTING_ROBOTS = process.env.SMOKE_LISTING_ROBOTS || 'noindex';
const LEGACY_PATH = process.env.SMOKE_LEGACY_PATH || '/listings.php?listing_id=2147483647';
const BROWSER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const GOOGLEBOT_AGENT = 'Googlebot/2.1 (+http://www.google.com/bot.html)';
const FAILURE_PATTERNS = [
  /AccessDenied/i,
  /NoSuchKey/i,
  /AmazonS3[\s\S]{0,200}Error/i,
  /PrismaClient/i,
  /ECONNREFUSED/i,
  /database (?:connection|error|failed)/i,
  /upstream connect error/i,
  /<Code>[^<]*Error<\/Code>/i,
];

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));
  return match?.[1]?.replaceAll('&amp;', '&') || null;
}

function tagText(html, tagName) {
  const match = html.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
  return match?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

function canonicalUrl(html) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  const tag = tags.find((candidate) => attribute(candidate, 'rel')?.toLowerCase() === 'canonical');
  return tag ? attribute(tag, 'href') : null;
}

function robotsDirective(html) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const tag = tags.find((candidate) => attribute(candidate, 'name')?.toLowerCase() === 'robots');
  return tag ? (attribute(tag, 'content') || '').toLowerCase() : '';
}

function normalizeHtml(html) {
  return html
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .trim();
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function fetchWithTimeout(url, userAgent, redirect = 'follow') {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, {
      redirect,
      signal: AbortSignal.timeout(12_000),
      headers: {
        'user-agent': userAgent,
        'cache-control': 'no-cache',
        pragma: 'no-cache',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (![502, 503, 504].includes(response.status) || attempt === 1) return response;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error('unreachable retry state');
}

function assertNoFailureBody(body, label) {
  for (const pattern of FAILURE_PATTERNS) {
    assert.doesNotMatch(body, pattern, `${label} exposed a fallback/error body`);
  }
}

function inspectHtml(html, spec, label) {
  assertNoFailureBody(html, label);
  const identity = {
    title: tagText(html, 'title'),
    canonical: canonicalUrl(html),
    robots: robotsDirective(html),
    h1: tagText(html, 'h1'),
  };

  assert(identity.title?.includes(spec.titleIncludes), `${label} title mismatch: ${identity.title}`);
  assert.equal(identity.canonical, spec.canonical, `${label} canonical mismatch`);
  assert(identity.h1?.includes(spec.h1Includes), `${label} H1 mismatch: ${identity.h1}`);
  assert(html.includes(spec.bodyIncludes), `${label} is missing its database-backed body marker`);

  if (spec.robots === 'noindex') {
    assert(identity.robots.includes('noindex'), `${label} must be noindex`);
  } else {
    assert(!identity.robots.includes('noindex'), `${label} unexpectedly became noindex`);
  }

  return identity;
}

async function checkHtmlPage(spec) {
  const url = `${SITE_URL}${spec.path}`;
  const variants = {};

  for (const [agentName, userAgent] of [['browser', BROWSER_AGENT], ['googlebot', GOOGLEBOT_AGENT]]) {
    const response = await fetchWithTimeout(url, userAgent);
    assert.equal(response.status, spec.status, `${spec.name}/${agentName} status`);
    assert.match(response.headers.get('content-type') || '', /text\/html/i, `${spec.name}/${agentName} content type`);
    const html = await response.text();
    const identity = inspectHtml(html, spec, `${spec.name}/${agentName}`);
    variants[agentName] = {
      identity,
      normalizedBody: normalizeHtml(html),
    };
  }

  assert.deepEqual(
    variants.browser.identity,
    variants.googlebot.identity,
    `${spec.name} browser and Googlebot identity diverged`,
  );
  assert.equal(
    variants.browser.normalizedBody,
    variants.googlebot.normalizedBody,
    `${spec.name} browser and Googlebot bodies diverged`,
  );

  return hash(variants.browser.normalizedBody);
}

async function checkReadiness() {
  const response = await fetchWithTimeout(`${API_URL}/api/ready`, BROWSER_AGENT);
  assert.equal(response.status, 200, 'database readiness status');
  assert.equal(response.headers.get('cache-control'), 'no-store', 'database readiness caching');
  const body = await response.json();
  assert.deepEqual(body, { status: 'ready', checks: { database: 'ok' } });
}

async function checkSitemap() {
  const response = await fetchWithTimeout(`${SITE_URL}/sitemap.xml`, GOOGLEBOT_AGENT);
  assert.equal(response.status, 200, 'sitemap status');
  assert.match(response.headers.get('content-type') || '', /(?:application|text)\/xml/i, 'sitemap content type');
  const xml = await response.text();
  assertNoFailureBody(xml, 'sitemap');
  assert.match(xml, /<urlset\b/);
  assert.match(xml, /<loc>https:\/\/persianpages\.com\/<\/loc>/);
  assert.doesNotMatch(xml, /\/_legacy\/|\/search(?:<|\?)|\/login<|listings\.php|index\.php/);
  const locations = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.equal(new Set(locations).size, locations.length, 'sitemap contains duplicate URLs');
}

const pages = [
  {
    name: 'homepage',
    path: '/',
    status: 200,
    titleIncludes: 'پرشین‌پیجز',
    canonical: `${SITE_URL}/`,
    robots: 'index',
    h1Includes: 'کسب‌وکارهای ایرانی',
    bodyIncludes: 'Persian business directory by city and category',
  },
  {
    name: 'browse-hub',
    path: '/browse/ca',
    status: 200,
    titleIncludes: 'کانادا',
    canonical: `${SITE_URL}/browse/ca`,
    robots: 'index',
    h1Includes: 'کسب‌وکارهای ایرانی در کانادا',
    bodyIncludes: 'Iranian businesses in Canada',
  },
  {
    name: 'representative-listing',
    path: LISTING_PATH,
    status: 200,
    titleIncludes: LISTING_TITLE,
    canonical: `${SITE_URL}${LISTING_PATH}`,
    robots: LISTING_ROBOTS,
    h1Includes: LISTING_TITLE,
    bodyIncludes: 'گزارش اطلاعات نادرست یا قدیمی',
  },
  {
    name: 'missing-page',
    path: '/__persianpages_canary_missing__',
    status: 404,
    titleIncludes: 'صفحه یافت نشد',
    canonical: `${SITE_URL}/__persianpages_canary_missing__`,
    robots: 'noindex',
    h1Includes: 'صفحه یافت نشد',
    bodyIncludes: 'بازگشت به صفحه اصلی',
  },
  {
    name: 'missing-legacy-route',
    path: LEGACY_PATH,
    status: 404,
    titleIncludes: 'صفحه یافت نشد',
    canonical: `${SITE_URL}${LEGACY_PATH}`,
    robots: 'noindex',
    h1Includes: 'صفحه یافت نشد',
    bodyIncludes: 'بازگشت به صفحه اصلی',
  },
];

try {
  await checkReadiness();
  await checkSitemap();

  const successfulBodyHashes = new Map();
  for (const page of pages) {
    const bodyHash = await checkHtmlPage(page);
    if (page.status === 200) {
      assert(!successfulBodyHashes.has(bodyHash), `${page.name} unexpectedly matches ${successfulBodyHashes.get(bodyHash)}`);
      successfulBodyHashes.set(bodyHash, page.name);
    }
  }

  console.log(JSON.stringify({
    status: 'ok',
    checkedAt: new Date().toISOString(),
    pages: pages.length,
    agents: 2,
    uniqueSuccessfulBodies: successfulBodyHashes.size,
  }));
} catch (error) {
  console.error(`Production smoke failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
