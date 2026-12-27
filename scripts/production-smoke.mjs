import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const SITE_URL = (process.env.SMOKE_SITE_URL || 'https://persianpages.com').replace(/\/$/, '');
const API_URL = (process.env.SMOKE_API_URL || 'https://api.persianpages.com').replace(/\/$/, '');
const LISTING_PATH = process.env.SMOKE_LISTING_PATH || '/listing/sohi-law-group';
const LISTING_TITLE = process.env.SMOKE_LISTING_TITLE || 'گروه حقوقی سوهی';
const LISTING_ROBOTS = process.env.SMOKE_LISTING_ROBOTS || 'noindex';
const LEGACY_PATH = process.env.SMOKE_LEGACY_PATH || '/listings.php?listing_id=2147483647';
const EXPECT_METRO_EDITORIAL = process.env.SMOKE_EXPECT_METRO_EDITORIAL === '1';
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
  for (const marker of spec.editorialMarkers || []) {
    assert(html.includes(marker), `${label} missing editorial marker: ${marker}`);
  }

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
  assert(locations.length > 0 && locations.length <= 500, `unexpected sitemap size: ${locations.length}`);
  assert(
    locations.every((location) => location === `${SITE_URL}/` || location.startsWith(`${SITE_URL}/`)),
    'sitemap contains a non-canonical host',
  );
  return locations;
}

function internalHtmlLinks(html, pageUrl) {
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attribute(match[0], 'href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
    try {
      const resolved = new URL(href, pageUrl);
      resolved.hash = '';
      if (resolved.origin === SITE_URL) links.push(resolved.href);
    } catch {}
  }
  return [...new Set(links)];
}

async function checkEverySitemapPage(locations) {
  const pages = [];
  const sitemapSet = new Set(locations);

  // Keep modest concurrency so a post-deploy run exercises cold edge locations
  // without manufacturing an API traffic spike.
  for (let start = 0; start < locations.length; start += 4) {
    const batch = locations.slice(start, start + 4);
    pages.push(...await Promise.all(batch.map(async (url) => {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
        headers: {
          'user-agent': GOOGLEBOT_AGENT,
          'cache-control': 'no-cache',
          pragma: 'no-cache',
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      assert.equal(response.status, 200, `sitemap page returned ${response.status}: ${url}`);
      assert.match(response.headers.get('content-type') || '', /text\/html/i, `sitemap page content type: ${url}`);
      const html = await response.text();
      assertNoFailureBody(html, `sitemap page ${url}`);
      assert(html.includes('<main'), `sitemap page has no main content: ${url}`);
      assert(tagText(html, 'h1'), `sitemap page has no H1: ${url}`);
      assert.equal(canonicalUrl(html), url, `sitemap page canonical mismatch: ${url}`);
      assert(!robotsDirective(html).includes('noindex'), `sitemap page is noindex: ${url}`);
      return {
        url,
        links: internalHtmlLinks(html, url),
        bodyHash: hash(normalizeHtml(html)),
      };
    })));
  }

  const inbound = new Map(locations.map((url) => [url, 0]));
  for (const page of pages) {
    for (const link of page.links) {
      if (sitemapSet.has(link)) inbound.set(link, (inbound.get(link) || 0) + 1);
    }
  }
  const orphaned = locations.filter((url) => url !== `${SITE_URL}/` && (inbound.get(url) || 0) === 0);
  assert.deepEqual(orphaned, [], `sitemap pages without an internal link: ${orphaned.join(', ')}`);
  assert.equal(new Set(pages.map((page) => page.bodyHash)).size, pages.length, 'sitemap contains duplicate rendered pages');

  return {
    pages: pages.length,
    listingPages: locations.filter((url) => url.includes('/listing/')).length,
    browsePages: locations.filter((url) => url.includes('/browse/')).length,
  };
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

const metroEditorialPages = [
  {
    path: '/listing/sayan-photo-toronto',
    titleIncludes: 'عکاسی سایان در تورن‌هیل',
    h1Includes: 'عکاسی سایان',
    bodyIncludes: 'پیش از رزرو جلسه عکاسی',
    editorialMarkers: ['https://sayanphotography.ca/portfolio/', 'href="/browse/ca/toronto"', 'واحد ۲۰۳'],
  },
  {
    path: '/listing/farmers-insurance-los-angeles',
    titleIncludes: 'نماینده فارسی‌زبان بیمه فارمرز در بربنک',
    h1Includes: 'ادوارد مددی',
    bodyIncludes: 'درخواست وقت به زبان فارسی',
    editorialMarkers: ['https://www.insurance.ca.gov/license-status/', 'href="/browse/us/los-angeles"', '0F89656'],
  },
  {
    path: '/browse/ca/toronto',
    titleIncludes: 'تورنتو',
    h1Includes: 'کسب‌وکارهای ایرانی در تورنتو',
    bodyIncludes: 'از نورث‌یورک تا تورن‌هیل',
    editorialMarkers: ['https://www.yrt.ca/fares/transfers-and-connections/', 'href="/listing/sayan-photo-toronto"'],
  },
  {
    path: '/browse/us/los-angeles',
    titleIncludes: 'لس‌آنجلس',
    h1Includes: 'کسب‌وکارهای ایرانی در لس‌آنجلس',
    bodyIncludes: 'وست‌وود، دره یا شهرهای اطراف',
    editorialMarkers: ['https://www.metro.net/riding/trip-planner/', 'href="/listing/farmers-insurance-los-angeles"'],
  },
];

async function checkMetroEditorial() {
  for (const { path, ...spec } of metroEditorialPages) {
    await checkHtmlPage({ ...spec, path, name: path, status: 200, robots: 'index', canonical: SITE_URL + path });
  }
}

try {
  await checkReadiness();
  const sitemapLocations = await checkSitemap();
  if (EXPECT_METRO_EDITORIAL) {
    assert.equal(
      hash([...sitemapLocations].sort().join('\n')),
      '0a97877f3ee243133f8c13412df2931bd025a0f2b08710f15689656a63a5157a',
      'Sitemap membership changed from the 37-URL editorial release baseline',
    );
    await checkMetroEditorial();
  }

  const successfulBodyHashes = new Map();
  for (const page of pages) {
    const bodyHash = await checkHtmlPage(page);
    if (page.status === 200) {
      assert(!successfulBodyHashes.has(bodyHash), `${page.name} unexpectedly matches ${successfulBodyHashes.get(bodyHash)}`);
      successfulBodyHashes.set(bodyHash, page.name);
    }
  }
  const sitemapAudit = await checkEverySitemapPage(sitemapLocations);

  console.log(JSON.stringify({
    status: 'ok',
    checkedAt: new Date().toISOString(),
    pages: pages.length,
    agents: 2,
    uniqueSuccessfulBodies: successfulBodyHashes.size,
    ...(EXPECT_METRO_EDITORIAL && { metroEditorialPages: metroEditorialPages.length }),
    sitemapAudit,
  }));
} catch (error) {
  console.error(`Production smoke failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
