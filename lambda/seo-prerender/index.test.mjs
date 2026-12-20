import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler, parseMetadataResponse } from './index.mjs';

const SHELL = '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>';
const META = {
  title: 'کسب‌وکارهای ایرانی در آمریکا',
  description: 'راهنمای آزمایشی',
  url: 'https://persianpages.com/browse/us',
  type: 'website',
  bodyHtml: '<main><h1>کسب‌وکارهای ایرانی در آمریکا</h1></main>',
};

function event(uri = '/browse/us') {
  return {
    Records: [{
      cf: {
        request: { uri },
        response: {
          status: '403',
          statusDescription: 'Forbidden',
          headers: {
            'content-type': [{ key: 'Content-Type', value: 'application/xml' }],
            'content-length': [{ key: 'Content-Length', value: '111' }],
          },
        },
      },
    }],
  };
}

test('renders a dynamic route from metadata and the app shell', async () => {
  const handler = createHandler({
    fetchJsonFn: async () => META,
    getShellHtmlFn: async () => SHELL,
  });

  const response = await handler(event());

  assert.equal(response.status, '200');
  assert.match(response.body, /<main><h1>کسب‌وکارهای ایرانی در آمریکا<\/h1><\/main>/);
  assert.match(response.body, /rel="canonical" href="https:\/\/persianpages\.com\/browse\/us"/);
  assert.equal(response.headers['cache-control'][0].value, 'public, max-age=3600');
});

test('returns readable SSR HTML when the app shell fetch fails', async () => {
  const handler = createHandler({
    fetchJsonFn: async () => META,
    getShellHtmlFn: async () => null,
  });

  const response = await handler(event());

  assert.equal(response.status, '200');
  assert.match(response.body, /^<!doctype html>/);
  assert.match(response.body, /<main><h1>کسب‌وکارهای ایرانی در آمریکا<\/h1><\/main>/);
  assert.equal(response.headers['cache-control'][0].value, 'public, max-age=60');
});

test('returns a retryable 503 instead of leaking the S3 403 when metadata fails', async () => {
  const handler = createHandler({
    fetchJsonFn: async () => null,
    getShellHtmlFn: async () => SHELL,
  });

  const response = await handler(event());

  assert.equal(response.status, '503');
  assert.equal(response.headers['cache-control'][0].value, 'no-store');
  assert.equal(response.headers['retry-after'][0].value, '60');
  assert.match(response.body, /noindex, nofollow/);
  assert.match(response.body, /صفحه موقتاً در دسترس نیست/);
});

test('retries one transient metadata failure before rendering a 503', async () => {
  let metadataCalls = 0;
  const handler = createHandler({
    fetchJsonFn: async () => {
      metadataCalls += 1;
      return metadataCalls === 1 ? null : META;
    },
    getShellHtmlFn: async () => SHELL,
  });

  const response = await handler(event());

  assert.equal(metadataCalls, 2);
  assert.equal(response.status, '200');
  assert.match(response.body, /کسب‌وکارهای ایرانی در آمریکا/);
});

test('preserves structured metadata 404 responses as real noindex pages', async () => {
  const notFound = parseMetadataResponse(404, JSON.stringify({
    title: 'صفحه یافت نشد | PersianPages',
    description: 'صفحه مورد نظر پیدا نشد.',
    url: 'https://persianpages.com/listing/missing',
    type: 'website',
    noindex: true,
    statusCode: 404,
    bodyHtml: '<main><h1>صفحه یافت نشد</h1></main>',
  }));
  const handler = createHandler({
    fetchJsonFn: async () => notFound,
    getShellHtmlFn: async () => SHELL,
  });

  const response = await handler(event('/listing/missing'));

  assert.equal(response.status, '404');
  assert.equal(response.statusDescription, 'Not Found');
  assert.match(response.body, /noindex, follow/);
  assert.match(response.body, /<main><h1>صفحه یافت نشد<\/h1><\/main>/);
});

test('returns a legacy 301 directly without fetching or injecting the app shell', async () => {
  let shellCalls = 0;
  const handler = createHandler({
    fetchJsonFn: async (hostname, path) => {
      assert.equal(hostname, 'api.persianpages.com');
      assert.equal(path, '/api/meta/legacy/listing/1022601');
      return {
        statusCode: 301,
        location: 'https://persianpages.com/listing/current-canonical-slug',
      };
    },
    getShellHtmlFn: async () => {
      shellCalls += 1;
      return SHELL;
    },
  });

  const response = await handler(event('/_legacy/listing/1022601'));

  assert.equal(response.status, '301');
  assert.equal(response.statusDescription, 'Moved Permanently');
  assert.equal(
    response.headers.location[0].value,
    'https://persianpages.com/listing/current-canonical-slug',
  );
  assert.equal(response.headers['cache-control'][0].value, 'public, max-age=300');
  assert.equal(response.body, '');
  assert.equal(shellCalls, 0);
});

test('returns a standalone legacy 410 without fetching the app shell', async () => {
  let shellCalls = 0;
  const handler = createHandler({
    fetchJsonFn: async () => ({
      title: 'صفحه حذف شده است | PersianPages',
      description: 'این صفحه قدیمی دیگر در دسترس نیست.',
      url: 'https://persianpages.com/listings.php?listing_id=1022601',
      type: 'website',
      noindex: true,
      statusCode: 410,
      bodyHtml: '<main><h1>این صفحه دیگر در دسترس نیست</h1></main>',
    }),
    getShellHtmlFn: async () => {
      shellCalls += 1;
      return SHELL;
    },
  });

  const response = await handler(event('/_legacy/listing/1022601'));

  assert.equal(response.status, '410');
  assert.equal(response.statusDescription, 'Gone');
  assert.match(response.body, /^<!doctype html>/);
  assert.match(response.body, /noindex, follow/);
  assert.equal(shellCalls, 0);
});

test('keeps pending legacy routes as controlled 404s without exposing internal paths', async () => {
  let shellCalls = 0;
  const handler = createHandler({
    fetchJsonFn: async () => ({
      title: 'صفحه یافت نشد | PersianPages',
      description: 'صفحه مورد نظر پیدا نشد.',
      url: 'https://persianpages.com/listings.php?listing_id=1022601',
      type: 'website',
      noindex: true,
      statusCode: 404,
      bodyHtml: '<main><h1>صفحه یافت نشد</h1></main>',
    }),
    getShellHtmlFn: async () => {
      shellCalls += 1;
      return SHELL;
    },
  });

  const response = await handler(event('/_legacy/listing/1022601'));

  assert.equal(response.status, '404');
  assert.doesNotMatch(response.body, /\/_legacy\//);
  assert.match(response.body, /listings\.php\?listing_id=1022601/);
  assert.equal(shellCalls, 0);
});

test('fails closed on unsafe or malformed legacy redirect metadata', async () => {
  const handler = createHandler({
    fetchJsonFn: async () => ({
      statusCode: 301,
      location: 'https://example.com/takeover',
    }),
    getShellHtmlFn: async () => {
      throw new Error('legacy routes must not fetch the app shell');
    },
  });

  const response = await handler(event('/_legacy/alias/paradise'));

  assert.equal(response.status, '503');
  assert.equal(response.headers['cache-control'][0].value, 'no-store');
});

test('rejects server errors and malformed error metadata', () => {
  assert.equal(
    parseMetadataResponse(200, JSON.stringify({ statusCode: 301, location: '/listing/example' })).statusCode,
    301,
  );
  assert.equal(parseMetadataResponse(503, JSON.stringify({ statusCode: 503 })), null);
  assert.equal(parseMetadataResponse(404, '<html>not json</html>'), null);
});

test('country selector is a noindex navigation utility', async () => {
  const handler = createHandler({
    fetchJsonFn: async () => {
      throw new Error('static routes must not fetch metadata');
    },
    getShellHtmlFn: async () => SHELL,
  });

  const response = await handler(event('/select-country'));

  assert.equal(response.status, '200');
  assert.match(response.body, /noindex, follow/);
});
