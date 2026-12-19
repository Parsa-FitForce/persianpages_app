import assert from 'node:assert/strict';
import {
  cities as clientCities,
  countries as clientCountries,
  toSlug,
} from '../../client/src/i18n/locations.js';
import {
  citySlugFromFa,
  countryCodeFromFa,
  resolveCity,
} from '../src/routes/meta.js';
import {
  BROWSE_CITIES,
  BROWSE_COUNTRIES,
  COUNTRY_NAMES,
} from '../src/routes/sitemap.js';

function sorted(values: Iterable<string>): string[] {
  return [...values].sort((a, b) => a.localeCompare(b));
}

const clientCountryKeys = clientCountries.map(({ code, name, nameEn }) => `${code}|${name}|${nameEn}`);
const serverCountryKeys = BROWSE_COUNTRIES.map(({ code, nameEn }) => `${code}|${COUNTRY_NAMES[code]}|${nameEn}`);
assert.deepEqual(sorted(serverCountryKeys), sorted(clientCountryKeys), 'Server/client country maps differ');
assert.equal(new Set(clientCountries.map(({ code }) => code)).size, clientCountries.length, 'Duplicate client country code');

for (const country of clientCountries) {
  assert.equal(countryCodeFromFa(country.name), country.code, `Country reverse lookup failed for ${country.code}`);
}

const clientCityKeys = clientCities.map(({ country, name, nameEn }) => (
  `${country}|${toSlug(nameEn)}|${name}|${nameEn}`
));
const sitemapCityKeys = BROWSE_CITIES.map(({ country, nameEn }) => {
  const city = resolveCity(toSlug(nameEn), country);
  assert.ok(city, `Server metadata is missing ${country}/${toSlug(nameEn)}`);
  return `${country}|${toSlug(nameEn)}|${city.nameFa}|${city.nameEn}`;
});
assert.deepEqual(sorted(sitemapCityKeys), sorted(clientCityKeys), 'Server/client city maps differ');
assert.equal(new Set(clientCityKeys).size, clientCityKeys.length, 'Duplicate client country/city entry');

for (const city of clientCities) {
  const slug = toSlug(city.nameEn);
  assert.equal(
    citySlugFromFa(city.name, city.country),
    slug,
    `City reverse lookup failed for ${city.country}/${slug}`,
  );
}

console.log(JSON.stringify({
  countries: clientCountries.length,
  cities: clientCities.length,
  diasporaRecoveryCities: 10,
  parity: true,
}, null, 2));
