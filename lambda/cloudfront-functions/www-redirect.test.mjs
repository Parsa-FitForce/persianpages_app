import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./www-redirect.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(`${source}\nthis.cloudFrontHandler = handler;`, context);
const handler = context.cloudFrontHandler;

function request(uri, querystring = {}, host = 'persianpages.com') {
  return {
    request: {
      uri,
      querystring,
      headers: { host: { value: host } },
    },
  };
}

function query(value) {
  return { value };
}

test('keeps www canonicalization ahead of internal legacy rewriting', () => {
  const result = handler(request(
    '/listings.php',
    { listing_id: query('1022601'), campaign: query('old') },
    'www.persianpages.com',
  ));

  assert.equal(result.statusCode, 301);
  assert.equal(
    result.headers.location.value,
    'https://persianpages.com/listings.php?listing_id=1022601&campaign=old',
  );
});

test('rewrites a validated listing ID and clears every query parameter', () => {
  const first = handler(request('/listings.php', {
    campaign: query('one'),
    listing_id: query('001022601'),
    ignored: query('two'),
  }));
  const second = handler(request('/listings.php', {
    ignored: query('different'),
    listing_id: query('1022601'),
    campaign: query('reordered'),
  }));

  assert.equal(first.uri, '/_legacy/listing/1022601');
  assert.equal(second.uri, first.uri);
  assert.equal(Object.keys(first.querystring).length, 0);
  assert.equal(Object.keys(second.querystring).length, 0);
});

test('different listing IDs always produce different cache keys', () => {
  const first = handler(request('/listings.php', { listing_id: query('1022601') }));
  const second = handler(request('/listings.php', { listing_id: query('1022602') }));

  assert.notEqual(first.uri, second.uri);
});

test('rejects malformed, duplicate, zero, and oversized listing IDs', () => {
  const cases = [
    { listing_id: query('12x') },
    { listing_id: query('0') },
    { listing_id: query('2147483648') },
    {
      listing_id: {
        value: '1022601',
        multiValue: [{ value: '1022601' }, { value: '1022602' }],
      },
    },
  ];

  for (const querystring of cases) {
    const result = handler(request('/listings.php', querystring));
    assert.equal(result.uri, '/listings.php');
  }
});

test('rewrites country queries independently of query order', () => {
  const first = handler(request('/index.php', {
    country_code: query('CA'),
    campaign: query('one'),
  }));
  const second = handler(request('/index.php', {
    campaign: query('two'),
    country_code: query('ca'),
  }));

  assert.equal(first.uri, '/_legacy/country/ca');
  assert.equal(second.uri, '/_legacy/country/ca');
  assert.equal(Object.keys(first.querystring).length, 0);
  assert.equal(Object.keys(second.querystring).length, 0);
});

test('rewrites only known listing and historical country aliases', () => {
  assert.equal(handler(request('/faragir')).uri, '/_legacy/alias/faragir');
  assert.equal(handler(request('/Paradise')).uri, '/_legacy/alias/paradise');
  assert.equal(handler(request('/hlf/')).uri, '/_legacy/alias/hlf');
  assert.equal(handler(request('/USA')).uri, '/_legacy/country/us');
  assert.equal(handler(request('/World')).uri, '/_legacy/country/un');
  assert.equal(handler(request('/not-a-legacy-alias')).uri, '/not-a-legacy-alias');
});

test('serializes a repeated www query value once per value', () => {
  const result = handler(request('/listings.php', {
    listing_id: {
      value: '1022601',
      multiValue: [{ value: '1022601' }, { value: '1022602' }],
    },
  }, 'www.persianpages.com'));

  assert.equal(
    result.headers.location.value,
    'https://persianpages.com/listings.php?listing_id=1022601&listing_id=1022602',
  );
});
