/* Real details for a place, from free public sources that the page names next to each fact:
     GET /hg/place-details?part=weather&lat=…&lon=…          monthly weather: NASA POWER climatology
     GET /hg/place-details?part=around&lat=…&lon=…           nearest airports and railway stations, and named
                                                            places to stay, eat and see nearby: OpenStreetMap
     GET /hg/place-details?part=guide&lat=…&lon=…&name=…     sections of the nearest Wikivoyage travel guide
   Distances are straight lines, not road distances. Places outside India are refused. Each answer is kept
   for 30 days (in hg.place_cache when there is a database), so every source is asked about a place at most
   once a month. Sources: NASA_BASE, ELEVATION_URL (OpenTopoData, the place's height), OVERPASS_URLS (comma
   separated, tried in order) and WIKIVOYAGE_BASE. */
import process from 'node:process';
import express from 'express';
import config from './config.js';
import db from './db.js';
import _m1 from './visitor.js';
const { clientIp } = _m1;

const env = process.env;
const NASA = (env.NASA_BASE || 'https://power.larc.nasa.gov').replace(/\/+$/, '');
const OVERPASS = (env.OVERPASS_URLS || 'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter')
  .split(',').map(s => s.trim()).filter(Boolean);
const ELEVATION = (env.ELEVATION_URL || 'https://api.opentopodata.org/v1/srtm90m').replace(/\/+$/, '');
const WIKIVOYAGE = (env.WIKIVOYAGE_BASE || 'https://en.wikivoyage.org').replace(/\/+$/, '');
const UA = `IndiasHiddenGems/1.0 (${config.siteUrl || 'https://github.com/SumitDendage/projectkala'})`;
const DAY = 24 * 60 * 60 * 1000, KEEP = 30 * DAY, RETRY = DAY / 4;

const inIndia = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 5 && lat < 38 && lon > 67 && lon < 99;
const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
function clip(s, n) {
  s = String(s || '').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
  return (end > n * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '')).trim() + ' …';
}
function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  const d = 12742 * Math.asin(Math.sqrt(a));
  return d < 10 ? Math.round(d * 10) / 10 : Math.round(d);
}

async function getJson(url, ms, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'user-agent': UA, 'api-user-agent': UA, accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

/* ---------- Weather by month (NASA POWER: 2 m air temperature and corrected rainfall) ----------
   NASA's figures are for an area about 50 km across at its average height. In the mountains that height can
   be far above or below the town itself, so temperatures are moved to the place's own height (from the
   SRTM 90 m elevation data) at the standard 6.5 °C per 1,000 m. Rainfall is left as it is. */
async function elevation(lat, lon) {
  try {
    const d = await getJson(`${ELEVATION}?locations=${lat.toFixed(5)},${lon.toFixed(5)}`, 8000);
    const e = d && d.results && d.results[0] && d.results[0].elevation;
    return typeof e === 'number' && e > -50 && e < 9000 ? Math.round(e) : null;
  } catch (e) { return null; }
}
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
async function weather(lat, lon) {
  const height = elevation(lat, lon);
  const d = await getJson(`${NASA}/api/temporal/climatology/point?parameters=T2M_MAX,T2M_MIN,PRECTOTCORR&community=AG&longitude=${lon.toFixed(3)}&latitude=${lat.toFixed(3)}&format=JSON`, 20000);
  const p = d && d.properties && d.properties.parameter;
  if (!p || !p.T2M_MAX || !p.T2M_MIN || !p.PRECTOTCORR) return null;
  const ok = v => typeof v === 'number' && v > -900; // NASA marks missing values as -999
  const area = d.geometry && Array.isArray(d.geometry.coordinates) && ok(d.geometry.coordinates[2]) ? Math.round(d.geometry.coordinates[2]) : null;
  const site = await height;
  const adjusted = area != null && site != null && Math.abs(area - site) >= 150;
  const shift = adjusted ? (area - site) * 0.0065 : 0;
  const months = MONTHS.map((m, i) => (ok(p.T2M_MAX[m]) && ok(p.T2M_MIN[m]) && ok(p.PRECTOTCORR[m])
    ? { high: Math.round(p.T2M_MAX[m] + shift), low: Math.round(p.T2M_MIN[m] + shift), rainMm: Math.round(p.PRECTOTCORR[m] * MONTH_DAYS[i]) } : null));
  if (months.some(m => !m)) return null;
  const years = String((d.header && d.header.range) || '').match(/(\d{4})\D+(\d{4})/);
  return {
    months, elevation: site, areaElevation: area, adjusted,
    years: years ? `${years[1]}–${years[2]}` : null,
    source: { name: 'NASA POWER', url: 'https://power.larc.nasa.gov/' },
    heightSource: site != null ? { name: 'OpenTopoData (SRTM 90 m)', url: 'https://www.opentopodata.org/' } : null,
    note: adjusted
      ? `Monthly averages for the area around this place, moved from the area’s average height (${area.toLocaleString('en-IN')} m) to this place’s height (${site.toLocaleString('en-IN')} m). Nights in a valley can still be colder or warmer.`
      : 'Monthly averages for the area around this place (about 50 km across), so a valley floor can be warmer and a pass colder.'
  };
}

/* ---------- Getting there, stay, eat, see (OpenStreetMap through the Overpass API) ---------- */
const STAY = { hotel: 'Hotel', guest_house: 'Guest house', hostel: 'Hostel', motel: 'Motel', camp_site: 'Campsite', alpine_hut: 'Mountain hut', apartment: 'Apartment', chalet: 'Cottage' };
const EAT = { restaurant: 'Restaurant', cafe: 'Café' };
const SEE_TOURISM = { attraction: 'Attraction', viewpoint: 'Viewpoint', museum: 'Museum' };
const SEE_HISTORIC = { monument: 'Monument', monastery: 'Monastery', fort: 'Fort', castle: 'Palace or fort', temple: 'Temple', ruins: 'Ruins', archaeological_site: 'Archaeological site', memorial: 'Memorial' };
const SEE_NATURAL = { peak: 'Peak', waterfall: 'Waterfall', glacier: 'Glacier', cave_entrance: 'Cave', hot_spring: 'Hot spring' };
const alt = o => Object.keys(o).join('|');

function overpassQuery(lat, lon) {
  const box = (dLat, dLon) => `${(lat - dLat).toFixed(4)},${(lon - dLon).toFixed(4)},${(lat + dLat).toFixed(4)},${(lon + dLon).toFixed(4)}`;
  const at = r => `around:${r},${lat.toFixed(5)},${lon.toFixed(5)}`;
  return `[out:json][timeout:25];
nwr["aeroway"="aerodrome"]["iata"](${box(2.8, 3)});out center tags 60;
nwr["railway"="station"]["name"]["station"!~"^(subway|light_rail|monorail|funicular)$"](${box(1.3, 1.4)});out center tags 120;
nwr["tourism"~"^(${alt(STAY)})$"]["name"](${at(12000)});out center tags 150;
nwr["amenity"~"^(${alt(EAT)})$"]["name"](${at(6000)});out center tags 150;
(nwr["tourism"~"^(${alt(SEE_TOURISM)})$"]["name"](${at(20000)});nwr["historic"~"^(${alt(SEE_HISTORIC)})$"]["name"](${at(20000)});nwr["natural"~"^(${alt(SEE_NATURAL)})$"]["name"](${at(20000)}););out center tags 150;`;
}

async function overpass(query) {
  let last = null;
  for (const url of OVERPASS) {
    try {
      const d = await getJson(url, 30000, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query) });
      if (d && Array.isArray(d.elements)) return d.elements;
      last = new Error('no elements');
    } catch (e) { last = e; } // busy or unreachable: try the next server
  }
  throw last || new Error('overpass unavailable');
}

function website(t) {
  let w = str(t.website || t['contact:website'] || t.url, 200);
  if (!w) return null;
  if (!/^https?:\/\//i.test(w)) w = /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(w) ? 'https://' + w : '';
  return w || null;
}
function address(t) {
  if (t['addr:full']) return str(t['addr:full'], 160);
  const parts = [t['addr:housename'], [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '),
    t['addr:place'] || t['addr:suburb'], t['addr:village'] || t['addr:city'], t['addr:postcode']].map(x => str(x, 80)).filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}
function item(e, lat, lon, kind) {
  const t = e.tags || {}, p = e.type === 'node' ? e : e.center;
  const name = str(t['name:en'] || t.name, 90);
  if (!p || !name) return null;
  const out = { name, kind, km: km(lat, lon, p.lat, p.lon), lat: p.lat, lon: p.lon, osm: `https://www.openstreetmap.org/${e.type}/${e.id}` };
  const add = (k, v) => { if (v) out[k] = v; };
  add('address', address(t));
  add('phone', str(String(t.phone || t['contact:phone'] || t['contact:mobile'] || '').split(';')[0], 40));
  add('website', website(t));
  add('hours', str(t.opening_hours, 90));
  add('cuisine', str(t.cuisine, 60).replace(/[_;]/g, m => (m === '_' ? ' ' : ', ')));
  add('stars', /^[1-7]S?$/.test(t.stars || '') ? t.stars : '');
  add('elevation', /^\d{2,4}(\.\d+)?$/.test(t.ele || '') ? Math.round(+t.ele) : '');
  add('iata', /^[A-Z]{3}$/.test(t.iata || '') ? t.iata : '');
  return out;
}
function nearest(list, n) {
  const seen = new Set();
  return list.filter(Boolean).sort((a, b) => a.km - b.km).filter(x => {
    const k = x.name.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, n);
}
async function around(lat, lon) {
  const els = await overpass(overpassQuery(lat, lon));
  const airports = [], stations = [], stay = [], eat = [], see = [];
  for (const e of els) {
    const t = e.tags || {};
    if (t.aeroway === 'aerodrome') airports.push(item(e, lat, lon, 'Airport'));
    else if (t.railway === 'station') stations.push(item(e, lat, lon, 'Railway station'));
    else if (STAY[t.tourism]) stay.push(item(e, lat, lon, STAY[t.tourism]));
    else if (EAT[t.amenity]) eat.push(item(e, lat, lon, EAT[t.amenity]));
    else {
      const kind = SEE_TOURISM[t.tourism] || SEE_HISTORIC[t.historic] || SEE_NATURAL[t.natural];
      if (kind) see.push(item(e, lat, lon, kind));
    }
  }
  return {
    airports: nearest(airports, 3), stations: nearest(stations, 3),
    stay: nearest(stay, 8), eat: nearest(eat, 8), see: nearest(see, 10),
    source: { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL' },
    note: 'Names, addresses and contacts as mapped by OpenStreetMap volunteers. Distances are in a straight line; roads are longer. Call ahead before you go.'
  };
}

/* ---------- Travel guide (Wikivoyage, the free travel guide) ---------- */
const GUIDE_SECTIONS = ['Understand', 'Get in', 'Get around', 'See', 'Do', 'Eat', 'Sleep', 'Stay safe', 'Respect'];
async function wvTitle(lat, lon, name) {
  const api = `${WIKIVOYAGE}/w/api.php?format=json&action=query`;
  try {
    const g = await getJson(`${api}&list=geosearch&gscoord=${lat.toFixed(5)}%7C${lon.toFixed(5)}&gsradius=10000&gslimit=3&gsnamespace=0`, 10000);
    const hit = g && g.query && g.query.geosearch && g.query.geosearch[0];
    if (hit) return hit.title;
  } catch (e) { /* try the name instead */ }
  if (!name) return null;
  const s = await getJson(`${api}&list=search&srlimit=1&srnamespace=0&srsearch=${encodeURIComponent(name)}`, 10000);
  const hit = s && s.query && s.query.search && s.query.search[0];
  return hit ? hit.title : null;
}
function sections(extract) {
  const out = [], parts = String(extract || '').split(/^==\s*([^=\n].*?)\s*==\s*$/m);
  const lead = clip(parts[0].replace(/\n{2,}/g, '\n'), 420);
  for (let i = 1; i < parts.length; i += 2) {
    const heading = parts[i].trim();
    if (!GUIDE_SECTIONS.includes(heading)) continue;
    const body = parts[i + 1]
      .replace(/^===+\s*(.+?)\s*===+\s*$/gm, '$1:')
      .split('\n').map(l => l.trim()).filter(Boolean).join('\n');
    if (body.length > 40) out.push({ heading, text: clip(body, 900) });
  }
  return { lead, sections: out };
}
async function guide(lat, lon, name) {
  const title = await wvTitle(lat, lon, name);
  if (!title) return null;
  const d = await getJson(`${WIKIVOYAGE}/w/api.php?format=json&action=query&prop=extracts%7Ccoordinates&explaintext=1&redirects=1&titles=${encodeURIComponent(title)}`, 12000);
  const page = d && d.query && d.query.pages && Object.values(d.query.pages)[0];
  if (!page || page.missing !== undefined || !page.extract) return null;
  const c = page.coordinates && page.coordinates[0];
  if (c && !inIndia(c.lat, c.lon)) return null; // a match outside India is the wrong place
  const { lead, sections: list } = sections(page.extract);
  if (!list.length && !lead) return null;
  return {
    title: page.title, lead, sections: list,
    url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    distanceKm: c ? km(lat, lon, c.lat, c.lon) : null,
    source: { name: 'Wikivoyage', url: 'https://en.wikivoyage.org/', license: 'CC BY-SA 4.0' }
  };
}

/* ---------- Cache: the database when there is one, otherwise memory ---------- */
const memory = new Map(), pending = new Map();
async function cached(key, make) {
  const now = Date.now();
  const m = memory.get(key);
  if (m && now - m.at < (m.data.ok ? KEEP : RETRY)) return m.data;
  if (db.configured()) {
    try {
      const row = await db.one(`select data, fetched_at from hg.place_cache where key = $1`, [key]);
      if (row && now - new Date(row.fetched_at).getTime() < (row.data.ok ? KEEP : RETRY)) {
        memory.set(key, { at: new Date(row.fetched_at).getTime(), data: row.data });
        return row.data;
      }
    } catch (e) { /* no cache table yet: ask the source */ }
  }
  if (pending.has(key)) return pending.get(key);
  const job = (async () => {
    let data;
    try {
      const value = await make();
      data = { ok: true, value };
    } catch (e) {
      console.error(`place-details ${key.split('|')[0]}: ${e.message}`);
      data = { ok: false, value: null }; // the source didn't answer: try again in a few hours
    }
    memory.set(key, { at: Date.now(), data });
    if (memory.size > 2000) memory.delete(memory.keys().next().value);
    if (db.configured()) {
      db.query(`insert into hg.place_cache (key, data, fetched_at) values ($1, $2, now())
                on conflict (key) do update set data = excluded.data, fetched_at = now()`, [key, data]).catch(() => {});
    }
    return data;
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

const router = express.Router();
const hits = new Map(); // ip -> times, 180 lookups an hour
router.get('/place-details', async (req, res) => {
  const part = String(req.query.part || '');
  const lat = Number(req.query.lat), lon = Number(req.query.lon), name = str(req.query.name, 100);
  if (!['weather', 'around', 'guide'].includes(part) || !inIndia(lat, lon)) return res.status(400).json({ error: 'bad_request' });
  const ip = clientIp(req), now = Date.now();
  const mine = (hits.get(ip) || []).filter(t => t > now - 60 * 60 * 1000);
  if (mine.length >= 180) return res.status(429).json({ error: 'too_many' });
  mine.push(now); hits.set(ip, mine);
  if (hits.size > 5000) hits.clear();

  // About 100 m (weather: about 1 km) is close enough to share an answer.
  const r = n => (part === 'weather' ? n.toFixed(2) : n.toFixed(3));
  const key = `${part}|${r(lat)}|${r(lon)}${part === 'guide' ? '|' + name.toLowerCase() : ''}`;
  const data = await cached(key, () => (part === 'weather' ? weather(lat, lon) : part === 'around' ? around(lat, lon) : guide(lat, lon, name)));
  res.set('Cache-Control', data.ok ? 'public, max-age=86400' : 'no-store');
  res.json({ part, found: !!data.value, ...(data.value || {}), unavailable: !data.ok || undefined });
});

export default router;
