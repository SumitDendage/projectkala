// The page as it runs on claude.ai: src/page.html with a stand-in for Claude's viewer (identity, storage,
// Claude's answers). It must never call the website's backend. Usage: node tests/claude-mode.test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { sleep, check, done } = require('./lib');

const ROOT = path.join(__dirname, '..');
const PAGE = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}[hidden]{display:none!important}</style></head><body>' + fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8') + '</body></html>';
async function until(p, fn, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await p.evaluate(fn).catch(() => null); if (v) return v; await sleep(200); } return null; }

const FAKE = `(() => {
  const store = {};
  const docRef = p => ({ id: p.split('/').pop(), get: async () => ({ exists: p in store, data: () => store[p] && JSON.parse(JSON.stringify(store[p])) }), set: async d => { store[p] = JSON.parse(JSON.stringify(d)); } });
  const coll = p => ({ doc: id => docRef(p + '/' + id), orderBy: () => coll(p), limit: () => coll(p),
    get: async () => { const docs = Object.keys(store).filter(k => k.startsWith(p + '/')).map(k => ({ id: k.split('/').pop(), data: () => store[k] })); return { docs, size: docs.length, empty: !docs.length }; } });
  const user = { me: async () => ({ id: 'u_test1', name: 'Sumit Dendage' }), can: async () => true, isOwner: async () => true };
  window.__asked = [];
  const sample = async (input, opts) => {
    window.__asked.push(input);
    const full = 'Try **Vattavada** in Idukki, Kerala. Best months: September to March.\\n\\n\\x60\\x60\\x60places\\n[{"name": "Munnar", "state": "Kerala", "lat": 10.09, "lon": 77.06, "wiki": "Munnar"}]\\n\\x60\\x60\\x60';
    for (let i = 10; i <= full.length; i += 10) { opts.onText && opts.onText({ text: full.slice(0, i) }); await new Promise(r => setTimeout(r, 15)); }
    return { text: full, truncated: false };
  };
  const caps = { user, db: { collection: coll, doc: docRef }, sample };
  window.claude = { use: async name => (name in caps ? caps[name] : null) };
})();`;

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const calls = [], errs = [];
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => r.fulfill({ path: path.join(ROOT, 'vendor', r.request().url().split('/npm/')[1]), contentType: 'application/javascript' }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  await ctx.route('http://claude.test/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/') return r.fulfill({ body: PAGE, contentType: 'text/html' });
    const f = path.join(ROOT, 'site', u);
    return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' });
  });
  await ctx.addInitScript(FAKE);
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('request', req => { if (/\/hg\/|:8790|\/api\/|google\.com\/maps|maps\.google/.test(req.url())) calls.push(req.url()); });
  await p.goto('http://claude.test/', { waitUntil: 'load' });
  await until(p, () => !document.documentElement.classList.contains('intro'), 20000); await sleep(2000);
  const st = await p.evaluate(() => ({ auth: !document.querySelector('#auth').hidden, label: document.querySelector('#accountLabel').textContent, map: getComputedStyle(document.querySelector('#map')).display, gems: getComputedStyle(document.querySelector('#gems')).display }));
  check('no sign-in window; the Claude account is shown', !st.auth && st.label === 'Sumit');
  check('website-only parts are hidden (map search, traveller gems)', st.map === 'none' && st.gems === 'none', JSON.stringify(st));
  await p.evaluate(() => document.querySelector('#chat').scrollIntoView()); await sleep(600);
  await p.fill('#chatInput', 'Quiet village in Kerala?'); await p.click('#sendBtn', { force: true });
  check('Claude answers in the chat', !!(await until(p, () => /Vattavada/.test(document.querySelector('#chatInner').textContent))));
  const pv = await until(p, () => { const x = document.querySelector('#chatInner .pv'); const img = x && x.querySelector('.pv-photo img'); return img && { iframe: !!x.querySelector('iframe'), img: img.src, links: x.querySelector('.pv-links').textContent }; });
  check('photo cards with map links, no embedded map', pv && !pv.iframe && /places\/munnar\.jpg/.test(pv.img) && /Directions in Google Maps/.test(pv.links), JSON.stringify(pv));
  const asked = await p.evaluate(() => window.__asked[0]);
  check('Claude gets the brief, including the places list', /India’s Hidden Gems/.test(asked[0].content) && /language is "places"/.test(asked[0].content));
  const gf = await p.evaluate(() => { document.querySelector('#finderForm').requestSubmit(); return document.querySelectorAll('.match').length; });
  check('Gem Finder works on claude.ai', gf === 3);
  await sleep(500);
  check('never calls the website’s backend or embeds a map', !calls.length, calls.join(' '));
  check('no page errors', !errs.length, errs.join(' | '));
  await b.close();
  done();
})().catch(e => { console.error(e); process.exit(1); });
