// CloudFront Function (viewer-request): canonicalize www and convert historical
// query-string URLs into cache-safe internal paths before CloudFront cache lookup.

var MAX_LEGACY_LISTING_ID = 2147483647;

var LEGACY_LISTING_ALIASES = {
  faragir: true,
  paradise: true,
  hlf: true
};

var LEGACY_COUNTRY_ALIASES = {
  canada: 'ca',
  usa: 'us',
  uk: 'gb',
  iran: 'ir',
  uae: 'ae',
  france: 'fr',
  germany: 'de',
  sweden: 'se',
  world: 'un'
};

function serializeQueryString(querystring) {
  var keys = Object.keys(querystring || {});
  if (keys.length === 0) return '';

  var parts = [];
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var item = querystring[key];
    var encodedKey = encodeURIComponent(key);
    if (item.multiValue && item.multiValue.length > 0) {
      for (var j = 0; j < item.multiValue.length; j++) {
        parts.push(encodedKey + '=' + encodeURIComponent(item.multiValue[j].value));
      }
    } else {
      parts.push(encodedKey + '=' + encodeURIComponent(item.value || ''));
    }
  }
  return '?' + parts.join('&');
}

function singleQueryValue(querystring, key) {
  var item = querystring && querystring[key];
  if (!item) return null;
  if (item.multiValue && item.multiValue.length > 1) return null;
  return item.value;
}

function normalizedListingId(value) {
  if (!value || !/^[0-9]{1,10}$/.test(value)) return null;
  var parsed = Number(value);
  if (parsed < 1 || parsed > MAX_LEGACY_LISTING_ID || parsed % 1 !== 0) return null;
  return String(parsed);
}

function normalizedCountryCode(value) {
  if (!value || !/^[a-z]{2}$/i.test(value)) return null;
  return value.toLowerCase();
}

function rewrite(request, uri) {
  request.uri = uri;
  request.querystring = {};
  return request;
}

function handler(event) {
  var request = event.request;
  var host = request.headers.host && request.headers.host.value;

  // Preserve the public historical URL on the first hop. The apex request is
  // then rewritten and resolved to its exact modern target.
  if (host && host.indexOf('www.') === 0) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: {
        location: {
          value: 'https://' + host.slice(4) + request.uri
            + serializeQueryString(request.querystring)
        }
      }
    };
  }

  if (request.uri === '/listings.php') {
    var listingId = normalizedListingId(
      singleQueryValue(request.querystring, 'listing_id')
    );
    if (listingId) return rewrite(request, '/_legacy/listing/' + listingId);
    return request;
  }

  if (request.uri === '/index.php') {
    var countryCode = normalizedCountryCode(
      singleQueryValue(request.querystring, 'country_code')
    );
    if (countryCode) return rewrite(request, '/_legacy/country/' + countryCode);
    return request;
  }

  var normalizedPath = request.uri;
  if (normalizedPath.length > 1 && normalizedPath.charAt(normalizedPath.length - 1) === '/') {
    normalizedPath = normalizedPath.slice(0, -1);
  }
  var alias = normalizedPath.slice(1).toLowerCase();
  if (LEGACY_LISTING_ALIASES[alias]) {
    return rewrite(request, '/_legacy/alias/' + alias);
  }
  if (LEGACY_COUNTRY_ALIASES[alias]) {
    return rewrite(request, '/_legacy/country/' + LEGACY_COUNTRY_ALIASES[alias]);
  }

  return request;
}
