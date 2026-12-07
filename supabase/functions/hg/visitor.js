import crypto from 'node:crypto';
import db from './db.js';

/* ---------- Who is signed in, and which browser this is ----------
   The site lives on its own domain and this API on Supabase, so there are no cookies: the page sends
   its session token as "Authorization: Bearer …" and its anonymous browser id as "X-HG-Visitor". */
const sessionToken = req => {
  const m = String(req.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/);
  return m ? m[1] : null;
};

/* ---------- Who is calling: device, browser and rough location (no exact location, no raw IP stored) ---------- */
function parseUserAgent(ua) {
  const s = String(ua || '');
  let device = /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(s) ? 'Tablet' : /Mobi|iPhone|iPod|Android/i.test(s) ? 'Phone' : 'Desktop';
  if (/bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl|wget|python|node-fetch/i.test(s)) device = 'Bot';
  const browser =
    /Edg(e|A|iOS)?\//.test(s) ? 'Edge' :
    /OPR\/|Opera/.test(s) ? 'Opera' :
    /SamsungBrowser\//.test(s) ? 'Samsung Internet' :
    /FxiOS\/|Firefox\//.test(s) ? 'Firefox' :
    /CriOS\/|Chrome\/|Chromium\//.test(s) ? 'Chrome' :
    /Safari\//.test(s) && /Version\//.test(s) ? 'Safari' : 'Other';
  const os =
    /Windows NT/.test(s) ? 'Windows' :
    /iPhone|iPad|iPod/.test(s) ? 'iOS' :
    /CrOS/.test(s) ? 'ChromeOS' :
    /Android/.test(s) ? 'Android' :
    /Mac OS X|Macintosh/.test(s) ? 'macOS' :
    /Linux/.test(s) ? 'Linux' : 'Other';
  return { device, browser, os };
}

// Rough location. A CDN in front of the site (Cloudflare) adds the visitor's country and city as
// headers; without one, the browser's time zone gives the country. No IP address is stored.
const ZONES = {
  'Asia/Kolkata': 'India', 'Asia/Calcutta': 'India', 'Asia/Kathmandu': 'Nepal', 'Asia/Dhaka': 'Bangladesh',
  'Asia/Colombo': 'Sri Lanka', 'Asia/Karachi': 'Pakistan', 'Asia/Thimphu': 'Bhutan', 'Asia/Dubai': 'United Arab Emirates',
  'Asia/Qatar': 'Qatar', 'Asia/Riyadh': 'Saudi Arabia', 'Asia/Muscat': 'Oman', 'Asia/Kuwait': 'Kuwait', 'Asia/Bahrain': 'Bahrain',
  'Asia/Singapore': 'Singapore', 'Asia/Kuala_Lumpur': 'Malaysia', 'Asia/Bangkok': 'Thailand', 'Asia/Jakarta': 'Indonesia',
  'Asia/Manila': 'Philippines', 'Asia/Hong_Kong': 'Hong Kong', 'Asia/Shanghai': 'China', 'Asia/Tokyo': 'Japan', 'Asia/Seoul': 'South Korea',
  'Europe/London': 'United Kingdom', 'Europe/Dublin': 'Ireland', 'Europe/Paris': 'France', 'Europe/Berlin': 'Germany',
  'Europe/Madrid': 'Spain', 'Europe/Rome': 'Italy', 'Europe/Amsterdam': 'Netherlands', 'Europe/Zurich': 'Switzerland',
  'Europe/Stockholm': 'Sweden', 'Europe/Moscow': 'Russia', 'America/New_York': 'United States', 'America/Chicago': 'United States',
  'America/Denver': 'United States', 'America/Phoenix': 'United States', 'America/Los_Angeles': 'United States',
  'America/Toronto': 'Canada', 'America/Vancouver': 'Canada', 'America/Sao_Paulo': 'Brazil', 'America/Mexico_City': 'Mexico',
  'Australia/Sydney': 'Australia', 'Australia/Melbourne': 'Australia', 'Australia/Perth': 'Australia', 'Australia/Brisbane': 'Australia',
  'Pacific/Auckland': 'New Zealand', 'Africa/Johannesburg': 'South Africa', 'Africa/Nairobi': 'Kenya', 'Africa/Lagos': 'Nigeria'
};
function geoFrom(req, timezone) {
  const out = { country: null, region: null, city: null };
  const cc = req.get('cf-ipcountry');
  if (cc && /^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1') {
    try { out.country = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc; } catch (e) { out.country = cc; }
    out.region = req.get('cf-region') || null;
    out.city = req.get('cf-ipcity') || null;
  }
  if (!out.country && typeof timezone === 'string' && ZONES[timezone]) out.country = ZONES[timezone];
  for (const k of Object.keys(out)) out[k] = out[k] ? String(out[k]).slice(0, 80) : null;
  return out;
}

// The caller's address, for rate limits only (stored hashed, never raw). Supabase's gateway sits behind
// Cloudflare, which sets cf-connecting-ip; otherwise the first x-forwarded-for entry.
const clientIp = req => {
  const cf = req.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const xff = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return xff || req.ip || 'unknown';
};

/* ---------- The anonymous visitor id (one per browser, kept by the page in localStorage) ---------- */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function visitorId(req, res) {
  if (req.visitorId) return req.visitorId;
  let id = String(req.get('x-hg-visitor') || '');
  if (!UUID.test(id)) {
    id = crypto.randomUUID();
    req.newVisitor = true;
  }
  res.set('X-HG-Visitor', id); // a browser without an id keeps this one
  req.visitorId = id;
  return id;
}

// Makes sure the visitor row exists (for chats, place events and enquiries that point to it).
async function ensureVisitor(req, res) {
  const id = visitorId(req, res);
  if (!req.visitorSaved) {
    const ua = parseUserAgent(req.get('user-agent')), geo = geoFrom(req);
    await db.query(
      `insert into hg.visitors (id, user_id, country, region, city, device, browser, os)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing`,
      [id, req.user ? req.user.id : null, geo.country, geo.region, geo.city, ua.device, ua.browser, ua.os]);
    req.visitorSaved = true;
  }
  return id;
}

export default { sessionToken, parseUserAgent, geoFrom, clientIp, visitorId, ensureVisitor };
