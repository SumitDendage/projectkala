// Stand-ins for the free data sources behind place details, and for Google sign-in. Listens on :9913.
//   /nasa/api/temporal/climatology/point   NASA POWER monthly climate (area height 1,200 m)
//   /topo/v1/srtm90m                       OpenTopoData height (1,500 m, so temperatures move down ~2 °C)
//   /overpass-busy                         an Overpass server that is busy (429), to test the fallback
//   /overpass                              Overpass (OpenStreetMap) answer for the Munnar area
//   /wv/w/api.php                          Wikivoyage: nearest article and its text
//   /google/certs                          Google's public keys (a test key made at start)
//   /google/sign  (POST claims)            signs an ID token with that key, for the tests only
//   /requests                              how many times each source was asked (to test the cache)
const http = require('http');
const crypto = require('crypto');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-key-1';
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(claims, kid = KID) {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' }) + '.' + b64(claims);
  return head + '.' + crypto.sign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url');
}

const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const series = vals => Object.fromEntries(M.map((m, i) => [m, vals[i]]).concat([['ANN', vals.reduce((a, b) => a + b, 0) / 12]]));
const NASA = {
  type: 'Feature', geometry: { type: 'Point', coordinates: [77.06, 10.09, 1200] },
  header: { title: 'NASA/POWER Climatology', range: '25-year Meteorological and Solar Monthly & Annual Climatologies (January 2001 - December 2025)' },
  properties: { parameter: {
    T2M_MAX: series([26, 27, 29, 29, 28, 24, 23, 23, 24, 24, 24, 25]),
    T2M_MIN: series([12, 13, 15, 17, 18, 17, 17, 17, 16, 16, 15, 13]),
    PRECTOTCORR: series([0.5, 0.6, 1.5, 4, 6, 14, 16, 12, 9, 9, 5, 1.5])
  } }
};

const node = (id, lat, lon, tags) => ({ type: 'node', id, lat, lon, tags });
const OSM = { version: 0.6, elements: [
  node(1, 10.1520, 76.4019, { aeroway: 'aerodrome', iata: 'COK', name: 'Cochin International Airport' }),
  node(2, 9.8345, 78.0934, { aeroway: 'aerodrome', iata: 'IXM', name: 'Madurai Airport' }),
  node(3, 11.0300, 77.0434, { aeroway: 'aerodrome', iata: 'CJB', name: 'Coimbatore International Airport' }),
  node(4, 12.9500, 77.6680, { aeroway: 'aerodrome', iata: 'BLR', name: 'Far Airport' }),
  node(5, 10.0106, 77.3497, { railway: 'station', name: 'Bodinayakanur' }),
  node(6, 10.1099, 76.3516, { railway: 'station', name: 'Aluva' }),
  { type: 'way', id: 7, center: { lat: 10.1810, lon: 77.2490 }, tags: { tourism: 'guest_house', name: 'Green Valley Homestay', phone: '+91 94000 00000;+91 94000 00001', website: 'greenvalley.example.in', 'addr:village': 'Vattavada', 'addr:postcode': '685615' } },
  node(8, 10.1206, 77.2427, { tourism: 'camp_site', name: 'Top Station Camp', opening_hours: 'Oct-May' }),
  node(9, 10.1790, 77.2530, { amenity: 'cafe', name: 'Garlic Cafe', cuisine: 'kerala;coffee_shop' }),
  node(10, 10.1792, 77.2532, { amenity: 'restaurant', 'name:en': 'Hill View Restaurant', name: 'ഹിൽ വ്യൂ' }),
  node(11, 10.1206, 77.2427, { tourism: 'viewpoint', name: 'Top Station' }),
  node(12, 10.1700, 77.0600, { natural: 'peak', name: 'Anamudi', ele: '2695' }),
  node(13, 10.1210, 77.2430, { tourism: 'viewpoint', name: 'Top Station' }) // the same name twice: shown once
] };

const WV_TEXT = `Munnar is a hill station in the Western Ghats of Kerala, surrounded by tea estates.

== Understand ==
Munnar sits at about 1,600 m where three rivers meet. It was the summer resort of the British in South India.

== Get in ==
=== By bus ===
Kerala state buses run from Kochi (about 4 hours) and from Madurai (about 5 hours).
=== By plane ===
The nearest airport is Cochin International Airport, about 110 km away.

== Sleep ==
Homestays in the villages around Munnar are quieter than the town and cost less in the monsoon.

== Go next ==
Kodaikanal is a day's drive east.`;

const count = {};
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const seen = k => { count[k] = (count[k] || 0) + 1; };
  if (p === '/requests') return json(200, count);
  if (p === '/nasa/api/temporal/climatology/point') { seen('nasa'); return json(200, NASA); }
  if (p === '/topo/v1/srtm90m') { seen('topo'); return json(200, { status: 'OK', results: [{ elevation: 1500.4, location: { lat: 10, lng: 77 } }] }); }
  if (p === '/overpass-busy') { seen('overpass-busy'); return json(429, { remark: 'busy' }); }
  if (p === '/overpass') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { seen('overpass'); json(200, /data=/.test(body) ? OSM : { elements: [] }); });
    return;
  }
  if (p === '/wv/w/api.php') {
    seen('wikivoyage');
    if (u.searchParams.get('list') === 'geosearch') return json(200, { query: { geosearch: [{ title: 'Munnar', dist: 8200 }] } });
    if (u.searchParams.get('list') === 'search') return json(200, { query: { search: [] } });
    if (u.searchParams.get('titles') === 'Munnar') return json(200, { query: { pages: { 1: { pageid: 1, title: 'Munnar', extract: WV_TEXT, coordinates: [{ lat: 10.0889, lon: 77.0595 }] } } } });
    return json(200, { query: { pages: { '-1': { title: u.searchParams.get('titles'), missing: '' } } } });
  }
  if (p === '/google/certs') return json(200, { keys: [jwk] }, { 'cache-control': 'public, max-age=600' });
  if (p === '/google/sign' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      if (b.forge) { // signed with a different key: must be refused
        const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
        const head = b64({ alg: 'RS256', kid: KID, typ: 'JWT' }) + '.' + b64(b.claims);
        return json(200, { token: head + '.' + crypto.sign('RSA-SHA256', Buffer.from(head), other).toString('base64url') });
      }
      json(200, { token: sign(b.claims) });
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(9913, '127.0.0.1', () => console.log('mock sources on 9913'));
