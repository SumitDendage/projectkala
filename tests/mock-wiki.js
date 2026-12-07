// Stand-in for the Wikipedia API (page summary + search) and Wikimedia images. Listens on :9912.
const http = require('http');
const fs = require('fs');
const path = require('path');
const PHOTO = path.join(__dirname, '..', 'site', 'places', 'munnar.jpg');
const PAGES = {
  Vattavada: { type: 'standard', title: 'Vattavada', description: 'Village in Idukki district, Kerala, India',
    extract: 'Vattavada is a village in the Idukki district of Kerala, known for terrace farming of vegetables and fruit. It lies east of Munnar, near the Tamil Nadu border.',
    thumbnail: { source: 'http://127.0.0.1:9912/wikipedia/commons/thumb/1/1a/Vattavada_terraces.jpg/320px-Vattavada_terraces.jpg' },
    originalimage: { source: 'http://127.0.0.1:9912/wikipedia/commons/1/1a/Vattavada_terraces.jpg' },
    coordinates: { lat: 10.1797, lon: 77.2514 }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Vattavada' } } },
  Paris: { type: 'standard', title: 'Paris', description: 'Capital of France', extract: 'Paris is the capital of France.',
    originalimage: { source: 'http://127.0.0.1:9912/wikipedia/commons/a/a1/Paris.jpg' }, coordinates: { lat: 48.85, lon: 2.35 } },
  'Fair use place': { type: 'standard', title: 'Fair use place', extract: 'A place whose only picture is a fair-use image.',
    originalimage: { source: 'http://127.0.0.1:9912/wikipedia/en/b/b2/Poster.jpg' }, coordinates: { lat: 20, lon: 78 } }
};
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const m = u.pathname.match(/^\/api\/rest_v1\/page\/summary\/(.+)$/);
  if (m) {
    const page = PAGES[decodeURIComponent(m[1]).replace(/_/g, ' ')];
    res.writeHead(page ? 200 : 404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(page || { type: 'not_found' }));
  }
  if (u.pathname === '/w/api.php') {
    const hit = /vattavada/i.test(u.searchParams.get('srsearch') || '') ? 'Vattavada' : null;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ query: { search: hit ? [{ title: hit }] : [] } }));
  }
  if (u.pathname.startsWith('/wikipedia/')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return fs.createReadStream(PHOTO).pipe(res); }
  res.writeHead(404); res.end();
}).listen(9912, '127.0.0.1', () => console.log('mock Wikipedia on 9912'));
