// Browser tests (Playwright): the real site on :8787 calling the backend on :8790, as on Hostinger + Supabase.
// Usage: node tests/browser.test.js   (empties the local test database first; screenshots go to $SHOTS)
const fs = require('fs');
const { chromium, devices } = require('playwright');
const { SITE, MAIL, sql, reset, sleep, check, done, lastMail, param, makeAdmin } = require('./lib');

const SHOTS = process.env.SHOTS || '/tmp/hg-tests/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const USER_MAP = 'https://www.google.com/maps/embed?pb=!1m14!1m12!1m3!1d119562.09744833686!2d75.7487774!3d20.5342663';
async function until(p, fn, ms = 15000, arg) { const end = Date.now() + ms; while (Date.now() < end) { const v = await p.evaluate(fn, arg).catch(() => null); if (v) return v; await sleep(150); } return null; }
// The nav floats and steps aside while the page scrolls, so its buttons are pressed directly.
const tap = (p, sel) => p.evaluate(s => document.querySelector(s).click(), sel).then(() => sleep(300));
const jump = (p, sel, off = 80) => p.evaluate(([s, o]) => { const el = document.querySelector(s); scrollTo(0, el.getBoundingClientRect().top + scrollY - o); }, [sel, off]).then(() => sleep(1200));

// Google Maps can't be reached from a test machine: answer its embeds with a simple stand-in page.
async function context(b, opts = {}, { skipIntro = true } = {}) {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  if (skipIntro) await c.addInitScript(() => { try { sessionStorage.setItem('hg-intro', '1'); sessionStorage.setItem('hg-auth-prompt', '1'); } catch (e) {} });
  const stub = r => r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;font:600 13px system-ui;color:#2c6a64;background:repeating-linear-gradient(45deg,#dfeae2 0 14px,#e9f0eb 14px 28px)">Map: ${decodeURIComponent((new URL(r.request().url()).searchParams.get('q') || 'your area').replace(/\+/g, ' '))}</body>` });
  await c.route('https://maps.google.com/**', stub);
  await c.route('https://www.google.com/maps/embed**', stub);
  return c;
}

(async () => {
  reset(); fs.rmSync(MAIL, { force: true });
  const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const errs = [];

  /* ---------- First visit: the account window after the loading animation; sign up with the email code ---------- */
  const c = await context(b, {}, { skipIntro: false });
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(SITE, { waitUntil: 'load' });
  check('the account window opens after the loading animation', !!(await until(p, () => !document.querySelector('#auth').hidden && !document.documentElement.classList.contains('intro'), 25000)));
  if (await p.evaluate(() => document.querySelector('#authTabUp').getAttribute('aria-selected') !== 'true')) await p.click('#authTabUp');
  await p.fill('#authName', 'Asha Rao'); await p.fill('#authEmail', 'asha@example.com'); await p.fill('#authPassword', 'mountains-2026');
  await p.click('#authSubmit');
  check('after Create account: “Check your email” with a code box', !!(await until(p, () => /Check your/.test(document.querySelector('#authTitle').textContent) && !document.querySelector('#authCodeField').hidden)));
  await p.fill('#authCode', lastMail('asha@example.com', '?verify=').code);
  await p.click('#authSubmit');
  check('the code confirms the email and signs in', !!(await until(p, () => document.querySelector('#auth').hidden && document.querySelector('#accountLabel').textContent === 'Asha')) && sql(`select email_verified_at is not null from hg.users`) === 't');
  check('signed in with a token in this browser, no cookies', await p.evaluate(() => (localStorage.getItem('hg-token') || '').length >= 40 && document.cookie === ''));
  await sleep(500);

  /* ---------- The consultant: photos, Google Maps and directions under the answer ---------- */
  await jump(p, '.chat-stage', 70);
  await p.evaluate(() => { window.__leak = false; new MutationObserver(() => document.querySelectorAll('#chatInner .msg-md').forEach(m => { if (/```|"lat"/.test(m.textContent)) window.__leak = true; })).observe(document.querySelector('#chatInner'), { childList: true, subtree: true, characterData: true }); });
  await p.fill('#chatInput', 'Somewhere quiet in the Kerala hills'); await p.press('#chatInput', 'Enter');
  const card = await until(p, () => { const pv = document.querySelector('#chatInner .pv'); const img = pv && pv.querySelector('.pv-photo img'); const f = pv && pv.querySelector('iframe'); return img && /800px-Vattavada/.test(img.src) && f && { map: f.src, tabs: [...pv.querySelectorAll('.pv-tab')].map(t => t.textContent).join('|'), links: [...pv.querySelectorAll('.pv-links a')].map(a => a.href).join(' ') }; }, 20000);
  check('a photo and a Google Map for each place', card && card.tabs === '1Vattavada|2Munnar|3Paris' && /^https:\/\/maps\.google\.com\/maps\?q=10\.17970%2C77\.25140&z=11&output=embed$/.test(card.map), card && card.map);
  check('directions and “Open in Google Maps” links', card && /google\.com\/maps\/dir\/\?api=1&destination=10\.17970,77\.25140/.test(card.links) && /google\.com\/maps\/search\/\?api=1&query=10\.17970%2C77\.25140/.test(card.links));
  check('the places list never shows in the answer', await p.evaluate(() => !window.__leak));
  await sleep(700); await p.evaluate(() => { const l = document.querySelector('#chatLog'); l.scrollTop = l.scrollHeight; });
  await p.screenshot({ path: `${SHOTS}/1-answer-google-map.png` });
  await p.click('#chatInner .pv-tab:nth-child(3)');
  const munnar = await until(p, () => { const pv = document.querySelector('#chatInner .pv'); const img = pv.querySelector('.pv-photo img'); return img && /places\/munnar\.jpg/.test(img.src) && pv.querySelector('iframe').src; });
  check('a place on this site: its own photo, map at its coordinates', munnar && /q=10\.09000%2C77\.06000/.test(munnar), munnar);
  await p.click('#chatInner .pv-tab:nth-child(4)'); await sleep(900);
  check('a place outside India: no map', await p.evaluate(() => { const pv = document.querySelector('#chatInner .pv'); return !pv.querySelector('iframe') && /No map for this place yet/.test(pv.textContent); }));

  /* ---------- Find any place on the map ---------- */
  await jump(p, '#map', 70);
  check('the map starts on your map (Ajanta and around)', await p.evaluate(u => document.querySelector('#mapFrame').src.startsWith(u) && /Ajanta/.test(document.querySelector('#mapNow').textContent), USER_MAP));
  await p.screenshot({ path: `${SHOTS}/2-map-start.png` });
  await p.fill('#mapQuery', 'Chopta'); await p.press('#mapQuery', 'Enter');
  check('any place can be searched', !!(await until(p, () => document.querySelector('#mapFrame').src === 'https://maps.google.com/maps?q=Chopta%2C%20India&z=11&output=embed' && document.querySelector('#mapNow').textContent === 'Chopta')));
  check('directions follow the search', await p.evaluate(() => document.querySelector('#mapDirections').href === 'https://www.google.com/maps/dir/?api=1&destination=Chopta%2C%20India'));
  check('the search is saved for the admin', !!(await until(p, () => true)) && (await sleep(600), sql(`select query || '|' || source from hg.map_searches`)) === 'Chopta|search');
  await sleep(800); await p.screenshot({ path: `${SHOTS}/3-map-search.png` });
  await p.click('#mapPicks .map-pick:nth-child(1)');
  check('picking a site place shows it by its coordinates', !!(await until(p, () => /q=26\.91%2C70\.91&z=11/.test(document.querySelector('#mapFrame').src) && document.querySelector('#mapPicks .map-pick').getAttribute('aria-pressed') === 'true')));
  await p.click('#mapAsk');
  const asked = await until(p, () => { const u = [...document.querySelectorAll('#chatInner .msg-user')].pop(); return u && u.textContent; }, 15000);
  check('“Ask the consultant about it” asks about that place', /^Tell me about Jaisalmer, Rajasthan:/.test(asked || ''), asked);
  await until(p, () => !document.querySelector('#sendBtn').hidden, 20000);

  /* ---------- Gem Finder ---------- */
  await jump(p, '#finder', 60);
  for (const [n, v] of [['month', '10'], ['landscape', 'mountains'], ['effort', '2'], ['budget', '2']]) await p.evaluate(([n, v]) => document.querySelector(`#finderForm input[name="${n}"][value="${v}"]`).click(), [n, v]);
  await p.click('#finderForm button[type="submit"]');
  const top = await until(p, () => document.querySelectorAll('.match').length === 3 && [...document.querySelectorAll('.match h4')].map(h => h.textContent).join(','));
  check('Gem Finder ranks the places', top === 'Manali,Tawang,Spiti Valley', top);
  check('Gem Finder run saved', (await sleep(500), sql(`select count(*) from hg.finder_runs`)) === '1');

  /* ---------- Season reminder, confirmed by its email link ---------- */
  await p.click('.match:nth-child(2) [data-remind]');
  await until(p, () => document.querySelector('#remindDlg').open);
  check('the reminder form is filled with the account email', await p.evaluate(() => document.querySelector('#remindEmail').value === 'asha@example.com' && document.querySelector('#remindPlace').textContent === 'Tawang'));
  await p.click('#remindSubmit');
  const rm = await until(p, () => { const m = document.querySelector('#remindMsg'); return m.classList.contains('ok') && m.textContent; });
  check('signed in with a confirmed email: the reminder is on straight away', /Your reminder is on/.test(rm || ''), rm);
  await p.keyboard.press('Escape');

  /* ---------- Traveller gems ---------- */
  await jump(p, '#gems', 60);
  await p.click('#gemShare'); await until(p, () => document.querySelector('#gemDlg').open);
  await p.fill('#gemPlace', 'Majuli'); await p.selectOption('#gemState', 'Assam');
  await p.fill('#gemStory', 'A huge river island on the Brahmaputra with satras, mask makers and quiet cycling roads.');
  await p.click('#gemSubmit');
  check('a gem is sent for review', !!(await until(p, () => document.querySelector('#gemMsg').classList.contains('ok'))) && sql(`select status || '|' || author from hg.gems`) === 'pending|Asha');
  await p.keyboard.press('Escape');
  sql(`update hg.gems set status = 'approved', reviewed_at = now()`);
  await p.reload({ waitUntil: 'load' });
  await until(p, () => document.querySelectorAll('#gemGrid .gem').length === 1);
  await jump(p, '#gems', 60);
  await p.click('#gemGrid .gem [data-vote]');
  check('approved gems show, and “Want to go” counts', !!(await until(p, () => document.querySelector('#gemGrid .gem [data-vote]').getAttribute('aria-pressed') === 'true')) && (await sleep(500), sql(`select votes from hg.gems`)) === '1');

  /* ---------- Places gallery: views are counted, the heart saves, saved places open the gallery ---------- */
  await jump(p, '#places', 0); await sleep(2400);
  const viewed = sql(`select string_agg(distinct place_slug, ',' order by place_slug) from hg.place_events where action = 'view'`);
  check('places on screen for a moment count as viewed', /jaisalmer/.test(viewed) && /manali/.test(viewed), viewed);
  await p.screenshot({ path: `${SHOTS}/6-places-gallery.png` });
  const heart = '#placesTrack .pcard[data-slug="munnar"] [data-save]';
  await p.evaluate(s => document.querySelector(s).click(), heart);
  check('the heart on a card saves the place', !!(await until(p, s => document.querySelector(s).getAttribute('aria-pressed') === 'true', 15000, heart)) && (await sleep(500), sql(`select place_slug from hg.saved_places`)) === 'munnar');
  await p.evaluate(() => scrollTo(0, 0)); await sleep(1000);
  await tap(p, '#accountBtn');
  check('saved places are listed under your name', !!(await until(p, () => /Munnar/.test(document.querySelector('#accountSaved').textContent))));
  await tap(p, '#accountSaved button');
  check('a saved place opens the gallery at that card', !!(await until(p, () => { const r = document.querySelector('#placesTrack .pcard[data-slug="munnar"]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.top < innerHeight; }, 8000)));
  await p.evaluate(s => document.querySelector(s).click(), heart);
  check('tapping the heart again removes it', !!(await until(p, s => document.querySelector(s).getAttribute('aria-pressed') === 'false', 15000, heart)) && (await sleep(500), sql(`select count(*) from hg.saved_places`)) === '0');

  /* ---------- Sign out, then forgot password with the emailed code ---------- */
  await p.evaluate(() => scrollTo(0, 0)); await sleep(800);
  await tap(p, '#accountBtn'); await tap(p, '#accountSignOut');
  check('sign out', !!(await until(p, () => !localStorage.getItem('hg-token') && document.querySelector('#accountLabel').textContent === 'Sign in')));
  await tap(p, '#accountBtn');
  await until(p, () => !document.querySelector('#auth').hidden);
  if (await p.evaluate(() => document.querySelector('#authTabIn').getAttribute('aria-selected') !== 'true')) await p.click('#authTabIn');
  await p.click('#authForgot');
  await p.fill('#authEmail', 'asha@example.com'); await p.click('#authSubmit');
  await until(p, () => /Enter your/.test(document.querySelector('#authTitle').textContent) && !document.querySelector('#authCodeField').hidden);
  await p.fill('#authCode', lastMail('asha@example.com', '?reset=').code); await p.fill('#authPassword', 'new-hills-2026');
  await p.click('#authSubmit');
  check('forgot password: the code and a new password sign you in', !!(await until(p, () => document.querySelector('#auth').hidden && document.querySelector('#accountLabel').textContent === 'Asha')));

  /* ---------- Admin ---------- */
  await makeAdmin();
  const ac = await context(b, { viewport: { width: 1360, height: 900 } });
  const ap = await ac.newPage(); ap.on('pageerror', e => errs.push('admin: ' + e.message));
  await ap.goto(SITE + '/admin/', { waitUntil: 'load' });
  await ap.fill('input[type="email"]', 'admin@example.com'); await ap.fill('input[type="password"]', 'admin-pass-1'); await ap.click('button[type="submit"]');
  check('admin signs in (token, cross-site)', !!(await until(ap, () => document.querySelector('.tabs'))));
  const tiles = await until(ap, () => document.querySelectorAll('.stat-label').length >= 9 && [...document.querySelectorAll('.stat-sub')].map(x => x.textContent).join(' | '));
  check('overview counts map searches', /2 map searches/.test(tiles || ''), tiles);
  await ap.click('.tabs button:has-text("Questions")');
  check('Questions tab: what people searched on the map', !!(await until(ap, () => /Searched on the map/.test(document.body.innerText) && /Chopta/.test(document.body.innerText))));
  await ap.screenshot({ path: `${SHOTS}/4-admin-map-searches.png`, fullPage: true });
  await ap.click('.tabs button:has-text("Gem Finder")');
  check('Gem Finder tab', !!(await until(ap, () => /When they want to go/.test(document.body.innerText))));

  /* ---------- Phone ---------- */
  const mc = await context(b, { ...devices['iPhone 13'] });
  const mp = await mc.newPage(); mp.on('pageerror', e => errs.push('phone: ' + e.message));
  await mp.goto(SITE, { waitUntil: 'load' }); await sleep(1500);
  await jump(mp, '#map', 60);
  await mp.fill('#mapQuery', 'Gokarna'); await mp.press('#mapQuery', 'Enter');
  check('phone: searching the map works', !!(await until(mp, () => /q=Gokarna%2C%20India/.test(document.querySelector('#mapFrame').src))));
  await sleep(700); await mp.screenshot({ path: `${SHOTS}/5-phone-map.png` });
  check('phone: no sideways scrolling', await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await jump(mp, '#placesTrack', 80);
  await mp.evaluate(() => document.querySelector('#placesTrack').scrollTo({ left: 1200 })); await sleep(900);
  check('phone: the places row swipes sideways', await mp.evaluate(() => { const t = document.querySelector('#placesTrack'); return t.scrollLeft > 0 && t.scrollWidth > t.clientWidth && !/01 \//.test(document.querySelector('#placesCount').textContent); }));
  await mp.screenshot({ path: `${SHOTS}/7-phone-places.png` });

  /* ---------- Nav fits at every width ---------- */
  for (const w of [820, 1100, 1280]) {
    const nc = await context(b, { viewport: { width: w, height: 700 } }); const np = await nc.newPage();
    await np.goto(SITE, { waitUntil: 'load' }); await sleep(1200);
    const ok = await np.evaluate(() => { const els = [...document.querySelectorAll('#nav .brand, #nav .nav-links a, #nav .account-btn, #nav .btn')].filter(e => e.offsetParent); const rs = els.map(e => e.getBoundingClientRect()); return rs.every((r, i) => i === 0 || r.left >= rs[i - 1].right - 1) && Math.max(...rs.map(r => r.right)) <= innerWidth; });
    check(`nav fits at ${w}px`, ok); await nc.close();
  }
  check('no page errors', !errs.length, errs.join(' | '));
  await b.close();
  done();
})().catch(e => { console.error(e); process.exit(1); });
