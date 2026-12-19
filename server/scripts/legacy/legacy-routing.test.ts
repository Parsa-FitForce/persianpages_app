import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEGACY_ROUTE_SOURCE,
  LegacyRouteRecord,
  normalizeLegacyAlias,
  normalizeLegacyCountryCode,
  parseLegacyListingId,
  resolveLegacyRouteMetadata,
} from '../../src/utils/legacyRouting.js';

function route(overrides: Partial<LegacyRouteRecord> = {}): LegacyRouteRecord {
  return {
    source: LEGACY_ROUTE_SOURCE,
    kind: 'listing',
    disposition: 'PENDING',
    targetPath: '/listing/stale-import-slug',
    targetListing: {
      id: 'listing-id',
      slug: 'current-canonical-slug',
      isActive: false,
    },
    ...overrides,
  };
}

test('validates and canonicalizes legacy route identifiers', () => {
  assert.equal(parseLegacyListingId('001022601'), 1022601);
  assert.equal(parseLegacyListingId('0'), null);
  assert.equal(parseLegacyListingId('2147483648'), null);
  assert.equal(parseLegacyListingId('12x'), null);
  assert.equal(normalizeLegacyCountryCode('ca'), 'CA');
  assert.equal(normalizeLegacyCountryCode('world'), null);
  assert.equal(normalizeLegacyAlias('Paradise'), 'paradise');
  assert.equal(normalizeLegacyAlias('../unsafe'), null);
});

test('returns the same controlled 404 policy for pending and unknown routes', () => {
  const publicPath = '/listings.php?listing_id=1022601';
  const pending = resolveLegacyRouteMetadata(route(), 'listing', publicPath);
  const unknown = resolveLegacyRouteMetadata(null, 'listing', publicPath);

  assert.equal(pending.statusCode, 404);
  assert.equal(unknown.statusCode, 404);
  assert.equal(pending.url, unknown.url);
  assert.equal(pending.location, undefined);
  assert.doesNotMatch(pending.url, /_legacy/);
});

test('redirects only to the current slug of an active listing', () => {
  const publicPath = '/listings.php?listing_id=1022601';
  const active = resolveLegacyRouteMetadata(route({
    disposition: 'REDIRECT',
    targetListing: {
      id: 'listing-id',
      slug: 'current-canonical-slug',
      isActive: true,
    },
  }), 'listing', publicPath);
  const inactive = resolveLegacyRouteMetadata(route({
    disposition: 'REDIRECT',
  }), 'listing', publicPath);

  assert.equal(active.statusCode, 301);
  assert.equal(
    active.location,
    'https://persianpages.com/listing/current-canonical-slug',
  );
  assert.equal(inactive.statusCode, 404);
});

test('returns 410 only for an explicitly retired route', () => {
  const result = resolveLegacyRouteMetadata(route({
    disposition: 'GONE',
    targetListing: null,
  }), 'listing', '/listings.php?listing_id=1022601');

  assert.equal(result.statusCode, 410);
  assert.equal(result.location, undefined);
  assert.equal(result.noindex, true);
});

test('requires matching source and route kind before redirecting', () => {
  const targetListing = {
    id: 'listing-id',
    slug: 'current-canonical-slug',
    isActive: true,
  };
  const wrongSource = resolveLegacyRouteMetadata(route({
    source: 'iranlist.com',
    disposition: 'REDIRECT',
    targetListing,
  }), 'listing', '/listings.php?listing_id=1022601');
  const wrongKind = resolveLegacyRouteMetadata(route({
    kind: 'alias',
    disposition: 'REDIRECT',
    targetListing,
  }), 'listing', '/listings.php?listing_id=1022601');

  assert.equal(wrongSource.statusCode, 404);
  assert.equal(wrongKind.statusCode, 404);
});

test('allows only canonical browse paths for reviewed country redirects', () => {
  const valid = resolveLegacyRouteMetadata(route({
    kind: 'country',
    disposition: 'REDIRECT',
    targetPath: '/browse/ca',
    targetListing: null,
  }), 'country', '/index.php?country_code=CA');
  const unsafe = resolveLegacyRouteMetadata(route({
    kind: 'country',
    disposition: 'REDIRECT',
    targetPath: '//example.com/takeover',
    targetListing: null,
  }), 'country', '/index.php?country_code=CA');

  assert.equal(valid.statusCode, 301);
  assert.equal(valid.location, 'https://persianpages.com/browse/ca');
  assert.equal(unsafe.statusCode, 404);
});
