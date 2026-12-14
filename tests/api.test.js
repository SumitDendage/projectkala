// API tests: every route of the backend (supabase/functions/hg), run against tests/start-local.sh.
// Usage: node tests/api.test.js   (empties the local test database first)
const fs = require('fs');
const { API, SITE, MAIL, sql, reset, sleep, check, done, mails, lastMail, param, browser, runReminders, makeAdmin } = require('./lib');

(async () => {
  reset(); fs.rmSync(MAIL, { force: true });

  /* ---------- Health, CORS, visits ---------- */
  let r = await (await fetch(API + '/v1/health?check=db')).json();
  check('health: database reachable', r.ok && r.database && r.databaseReachable);
  let pre = await fetch(API + '/v1/auth/signin', { method: 'OPTIONS', headers: { origin: SITE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type, x-hg-visitor' } });
  check('CORS: the site may call the API', pre.status === 204 && pre.headers.get('access-control-allow-origin') === SITE && /authorization/.test(pre.headers.get('access-control-allow-headers')));
  pre = await fetch(API + '/v1/auth/signin', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
  check('CORS: other sites are not allowed', !pre.headers.get('access-control-allow-origin'));
  const evil = browser(undefined, 'https://evil.example');
  r = await evil('POST', '/enquiries', { name: 'x', email: 'x@example.com', message: 'hi' });
  check('changes from another site are refused', r.status === 403 && r.data.error === 'bad_origin');

  const a = browser();
  r = await a('POST', '/visit', { path: '/', referrer: 'https://www.google.com/search?q=x', language: 'en-IN', timezone: 'Asia/Kolkata' });
  check('first visit recorded', r.status === 200 && r.data.newVisit === true && r.data.user === null);
  check('no cookies: the browser id travels in a header', !r.headers.get('set-cookie') && r.headers.get('x-hg-visitor') === r.vid);
  check('visit: country from time zone, referrer without its query', sql(`select country || '|' || referrer from hg.visits limit 1`) === 'India|www.google.com/search');
  r = await a('POST', '/visit', { path: '/' });
  check('a reload within 30 minutes is the same visit', r.data.newVisit === false && sql('select count(*) from hg.visits') === '1');
  const bot = browser('Googlebot/2.1 (+http://www.google.com/bot.html)');
  await bot('POST', '/visit', { path: '/' });
  check('bots are marked', sql(`select device from hg.visitors where id = '${bot.state.vid}'`) === 'Bot');

  /* ---------- Places ---------- */
  r = await a('POST', '/track/place', { slug: 'tawang' }); await a('POST', '/track/place', { slug: 'tawang' });
  check('a place view counts once per half hour', r.status === 204 && sql(`select count(*) from hg.place_events where place_slug = 'tawang'`) === '1');
  r = await a('POST', '/track/place', { slug: '../etc' });
  check('bad place names are refused', r.status === 400);
  r = await a('PUT', '/me/saved/tawang');
  check('saving needs an account', r.status === 401 && r.data.error === 'sign_in');

  /* ---------- Chats before signing up ---------- */
  r = await a('POST', '/chats/messages', { question: 'Quiet places in Kerala?', answer: 'Try Vattavada.' });
  const chatId = r.data.chatId;
  check('a question and its answer are saved', r.status === 200 && /^[0-9a-f-]{36}$/.test(chatId));
  await a('POST', '/chats/messages', { chatId, question: 'Best month?', answer: 'October.' });
  r = await a('GET', '/chats');
  check('the browser lists its chat', r.data.chats.length === 1 && r.data.chats[0].messageCount === 4);
  const b = browser();
  r = await b('GET', '/chats/' + chatId);
  check('another browser cannot read it', r.status === 404);

  /* ---------- Sign up and email codes ---------- */
  r = await a('POST', '/auth/signup', { name: '', email: 'asha@example.com', password: 'mountains-2026' });
  check('sign-up needs a name', r.status === 400 && r.data.error === 'name_required');
  r = await a('POST', '/auth/signup', { name: 'Asha', email: 'asha@', password: 'mountains-2026' });
  check('sign-up needs a real email', r.data.error === 'invalid_email');
  r = await a('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', password: 'short' });
  check('passwords need 8 characters', r.data.error === 'weak_password');
  r = await a('POST', '/auth/signup', { name: 'Asha Rao', email: 'Asha@Example.com', password: 'mountains-2026' });
  check('account created, signed in with a token (never a cookie)', r.status === 201 && r.data.user.email === 'asha@example.com' && r.token && r.token.length >= 40 && !r.headers.get('set-cookie') && r.data.verificationSent);
  const ashaId = r.data.user.id;
  check('passwords are stored only as scrypt hashes', /^scrypt\$/.test(sql(`select password_hash from hg.users where id = '${ashaId}'`)));
  check('the earlier chat joins the account', sql(`select count(*) from hg.chats where user_id = '${ashaId}'`) === '1');
  let m = lastMail('asha@example.com', '?verify=');
  check('confirmation email has a 6-digit code and a link', m && /^\d{6}$/.test(m.code) && m.subject.startsWith(m.code) && m.link.startsWith(SITE + '/?verify='));
  r = await b('POST', '/auth/signup', { name: 'Someone', email: 'asha@example.com', password: 'another-pass-1' });
  check('one account per email', r.status === 409 && r.data.error === 'email_in_use');
  r = await a('GET', '/auth/me');
  check('the token signs the browser in', r.data.user && r.data.user.id === ashaId && r.data.user.emailVerified === false);
  r = await a('POST', '/auth/verify-code', { code: String((Number(m.code) + 1) % 1000000).padStart(6, '0') });
  check('a wrong code says how many tries are left', r.status === 400 && r.data.error === 'invalid_code' && r.data.attemptsLeft === 4);
  r = await a('POST', '/auth/verify-code', { code: m.code });
  check('the right code confirms the email', r.data.verified && r.data.user.emailVerified === true);

  /* ---------- Saved places ---------- */
  await a('PUT', '/me/saved/tawang'); r = await a('PUT', '/me/saved/tawang');
  check('places saved without duplicates', r.data.places.join() === 'tawang');
  r = await a('DELETE', '/me/saved/tawang');
  check('a place can be removed', r.data.places.length === 0);
  await a('PUT', '/me/saved/spiti-valley');

  /* ---------- Sign out, sign in, forgot password ---------- */
  const oldToken = a.state.token;
  r = await a('POST', '/auth/signout');
  check('sign out', r.status === 200 && !a.state.token);
  r = await fetch(API + '/v1/auth/me', { headers: { authorization: 'Bearer ' + oldToken } }).then(x => x.json());
  check('the old token stops working', r.user === null);
  r = await a('GET', '/chats');
  check('after sign-out, the account’s chats are hidden on this browser', r.data.chats.length === 0);
  r = await a('POST', '/auth/signin', { email: 'asha@example.com', password: 'wrong-password' });
  check('a wrong password is refused', r.status === 401 && r.data.error === 'invalid_credentials');
  r = await a('POST', '/auth/signin', { email: 'ASHA@example.com', password: 'mountains-2026' });
  check('signed in (email case ignored)', r.status === 200 && r.token && r.data.user.id === ashaId);
  r = await b('POST', '/auth/forgot', { email: 'nobody@example.com' });
  const forgotUnknown = r.data;
  r = await b('POST', '/auth/forgot', { email: 'asha@example.com' });
  check('forgot password: same answer whether or not the account exists', JSON.stringify(forgotUnknown) === JSON.stringify(r.data) && r.data.ok);
  m = lastMail('asha@example.com', '?reset=');
  check('reset email has a code and a link', m && /^\d{6}$/.test(m.code) && m.link.startsWith(SITE + '/?reset='));
  r = await b('POST', '/auth/reset', { email: 'asha@example.com', code: m.code, password: 'new-mountains-2026' });
  check('reset with the code signs in with the new password', r.status === 200 && r.token && r.data.user.id === ashaId);
  r = await a('GET', '/auth/me');
  check('a new password signs out every other device', r.data.user === null);
  r = await a('POST', '/auth/signin', { email: 'asha@example.com', password: 'new-mountains-2026' });
  check('the new password works', r.status === 200);
  const c = browser();
  for (let i = 0; i < 10; i++) await c('POST', '/auth/signin', { email: 'ravi@example.com', password: 'wrong-' + i });
  r = await c('POST', '/auth/signin', { email: 'ravi@example.com', password: 'wrong-x' });
  check('ten wrong tries pause that email', r.status === 429 && r.data.error === 'too_many');

  /* ---------- Enquiries ---------- */
  r = await b('POST', '/enquiries', { name: 'Meera', email: 'meera@example.com', message: '' });
  check('an enquiry needs a message', r.status === 400 && r.data.error === 'message_required');
  r = await b('POST', '/enquiries', { name: 'Bot', email: 'bot@example.com', message: 'spam', website: 'http://spam.example' });
  check('bot-filled enquiries are dropped quietly', r.status === 201 && sql(`select count(*) from hg.enquiries`) === '0');
  r = await b('POST', '/enquiries', { name: 'Meera', email: 'meera@example.com', message: 'Five days in Meghalaya in November', dates: 'November', travellers: 2, place: 'Meghalaya, Meghalaya' });
  check('enquiry saved and the admin is emailed', r.status === 201 && !!lastMail('admin@example.com', 'New trip enquiry from Meera'));

  /* ---------- Gem Finder and map searches ---------- */
  r = await b('POST', '/finder', { month: 10, landscape: 'mountains', effort: 2, budget: 2, results: ['manali', 'tawang', 'atlantis', 'manali'] });
  check('Gem Finder run saved, only real places', r.status === 204 && sql(`select array_to_string(results, ',') from hg.finder_runs`) === 'manali,tawang');
  r = await b('POST', '/map-search', { q: '  Chopta   Tungnath ' });
  check('a map search is saved', r.status === 204 && sql(`select query || '|' || source from hg.map_searches`) === 'Chopta Tungnath|search');
  await b('POST', '/map-search', { q: 'Tawang', source: 'pick' });
  r = await b('POST', '/map-search', { q: 'x' });
  check('a one-letter search is refused', r.status === 400);

  /* ---------- Traveller gems ---------- */
  const story = 'Rice fields of the Apatani people, ringed by pine-covered hills. Quiet outside festival time.';
  r = await b('POST', '/gems', { place: 'Ziro', state: 'Narnia', story });
  check('a gem needs a real state', r.status === 400 && r.data.error === 'state_required');
  r = await b('POST', '/gems', { place: 'Ziro', state: 'Arunachal Pradesh', story, bestMonths: 'Sep–Oct', author: 'Asha', email: 'Asha@Example.com' });
  check('gem shared and waits for review', r.status === 201 && sql(`select status || '|' || email from hg.gems`) === 'pending|asha@example.com');
  r = await b('GET', '/gems');
  check('unreviewed gems are not shown', r.data.gems.length === 0);

  /* ---------- Admin ---------- */
  r = await a('GET', '/admin/overview');
  check('a normal account cannot open the admin', r.status === 403 && r.data.error === 'not_admin');
  const admin = await makeAdmin();
  r = await admin('GET', '/admin/overview');
  const k = (r.data && r.data.counts) || {};
  check('admin overview', r.status === 200 && k.accounts === 2 && k.questions === 2 && k.saved === 1 && k.new_enquiries === 1 && k.finder_runs === 1 && k.map_searches === 2 && k.gems_pending === 1 && r.data.daily.length === 14, JSON.stringify(k));
  r = await admin('GET', '/admin/visitors');
  check('visitors list (bots left out)', r.status === 200 && r.data.rows.every(x => x.device !== 'Bot'));
  r = await admin('GET', '/admin/users');
  check('accounts list', r.data.total === 2 && r.data.rows.find(x => x.email === 'admin@example.com').is_admin === true);
  r = await admin('GET', '/admin/questions?search=kerala');
  check('questions are searchable, with answers', r.data.total === 1 && /Vattavada/.test(r.data.rows[0].answer));
  r = await admin('GET', '/admin/map-searches');
  check('map searches in the admin', r.data.counts.searches === 1 && r.data.counts.picks === 1 && r.data.top[0].label === 'Chopta Tungnath' && r.data.recent.length === 2, JSON.stringify(r.data.counts));
  const enq = (await admin('GET', '/admin/enquiries')).data.rows[0];
  r = await admin('PATCH', '/admin/enquiries/' + enq.id, { status: 'contacted' });
  check('enquiry marked contacted', r.data.status === 'contacted');
  const gem = (await admin('GET', '/admin/gems?status=pending')).data.rows[0];
  r = await admin('PATCH', '/admin/gems/' + gem.id, { status: 'approved' });
  r = await b('GET', '/gems');
  check('approved gem is shown, without the email', r.data.gems.length === 1 && r.data.gems[0].author === 'Asha' && !('email' in r.data.gems[0]));
  r = await b('PUT', `/gems/${gem.id}/vote`); await b('PUT', `/gems/${gem.id}/vote`);
  check('“Want to go” counts once per browser', r.data.votes === 1 && sql(`select votes from hg.gems`) === '1');
  r = await b('DELETE', `/gems/${gem.id}/vote`);
  check('a mark can be taken back', r.data.votes === 0);
  r = await admin('GET', '/admin/finder');
  check('Gem Finder insights', r.data.counts.runs === 1 && r.data.landscapes[0].label === 'mountains');

  /* ---------- Season reminders ---------- */
  r = await b('POST', '/reminders', { slug: 'jaisalmer', email: 'Meera@Example.com' });
  check('a reminder asks for confirmation first', r.data.status === 'confirm_sent' && r.data.month === 'October');
  m = lastMail('meera@example.com', 'Confirm your season reminder');
  const stop = param(m.stop, 'stop-reminder');
  check('nothing is sent before confirming', (await runReminders('2027-10-02T06:00:00Z')).sent === 0);
  r = await b('POST', '/reminders/confirm', { token: param(m.link, 'reminder') });
  check('reminder confirmed', r.status === 200 && r.data.place === 'Jaisalmer');
  check('no email outside a season start', (await runReminders('2027-08-15T06:00:00Z')).sent === 0);
  check('October: the Jaisalmer reminder goes out, once', (await runReminders('2027-10-02T06:00:00Z')).sent === 1 && (await runReminders('2027-10-20T06:00:00Z')).sent === 0);
  m = lastMail('meera@example.com', 'It’s the season for Jaisalmer');
  check('the reminder links to the planner and has a stop link', m && /\?plan=jaisalmer#consultant$/.test(m.link) && param(m.stop, 'stop-reminder') === stop);
  r = await b('POST', '/reminders/stop', { token: stop });
  check('the stop link works', r.status === 200 && (await runReminders('2028-10-03T06:00:00Z')).sent === 0);
  r = await fetch(API + '/cron/reminders', { method: 'POST' });
  check('the reminder run needs its token', r.status === 401);

  /* ---------- The consultant and place photos ---------- */
  const chat = await fetch(API + '/chat', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'quiet hills in Kerala' }] }] }) });
  const text = (await chat.text()).split('\n').filter(l => l.startsWith('data: {')).map(l => JSON.parse(l.slice(6))).filter(e => e.type === 'text-delta').map(e => e.delta).join('');
  check('the consultant streams an answer with a places list', chat.status === 200 && /Vattavada/.test(text) && /```places/.test(text));
  r = await (await fetch(API + '/place-info?title=Vattavada&q=Vattavada')).json();
  check('place photo from Wikimedia Commons, at 800 px', r.found && /800px-/.test(r.image) && /commons\.wikimedia\.org\/wiki\/File:/.test(r.file));
  r = await (await fetch(API + '/place-info?title=Paris&q=Paris')).json();
  check('places outside India are ignored', r.found === false);
  r = await (await fetch(API + '/place-info?title=Fair%20use%20place')).json();
  check('non-free (fair-use) images are left out', r.found && r.image === null);

  /* ---------- Real place details (NASA, OpenTopoData, OpenStreetMap, Wikivoyage stand-ins) ---------- */
  const SRC = 'http://127.0.0.1:9913';
  const asked = async () => (await fetch(SRC + '/requests')).json();
  const details = async (part, extra = '') => (await fetch(`${API}/place-details?part=${part}&lat=10.18&lon=77.25${extra}`)).json();
  r = await details('weather');
  check('weather: 12 months from NASA, with rain per month', r.found && r.months.length === 12 && r.months[6].rainMm === 496 && r.years === '2001–2025' && r.source.name === 'NASA POWER');
  check('weather: moved to the place’s own height (1,500 m, area 1,200 m)', r.adjusted && r.elevation === 1500 && r.areaElevation === 1200 && r.months[0].high === 24 && r.months[0].low === 10 && /1,500 m/.test(r.note));
  r = await details('around');
  check('getting there: nearest airports first, with IATA codes', r.found && r.airports.map(a => a.iata).join() === 'COK,CJB,IXM' && r.airports[0].km === 93);
  check('getting there: nearest railway station', r.stations[0].name === 'Bodinayakanur' && r.stations[0].km === 22);
  const gv = r.stay && r.stay[0];
  check('stay: a real listing with address, first phone and a full website link', gv && gv.name === 'Green Valley Homestay' && gv.kind === 'Guest house' && gv.phone === '+91 94000 00000' && gv.website === 'https://greenvalley.example.in' && gv.address === 'Vattavada, 685615' && gv.osm === 'https://www.openstreetmap.org/way/7');
  check('eat: English names when mapped, cuisine readable', r.eat.some(e => e.name === 'Hill View Restaurant') && r.eat.find(e => e.name === 'Garlic Cafe').cuisine === 'kerala, coffee shop');
  check('see: sights and peaks, each name once', r.see.filter(s => s.name === 'Top Station').length === 1 && r.see.find(s => s.name === 'Anamudi').elevation === 2695);
  check('OpenStreetMap is credited', r.source.name === 'OpenStreetMap' && r.source.license === 'ODbL');
  r = await details('guide', '&name=Vattavada');
  check('travel guide: nearest Wikivoyage article and its useful sections', r.found && r.title === 'Munnar' && r.sections.map(s => s.heading).join() === 'Understand,Get in,Sleep' && /By bus:\nKerala state buses/.test(r.sections[1].text) && r.url === 'https://en.wikivoyage.org/wiki/Munnar' && r.source.license === 'CC BY-SA 4.0');
  // A new spot each run, so nothing is kept from an earlier run.
  const lat2 = (10.15 + Math.random() * 0.02).toFixed(4);
  const fresh = (part, extra = '') => fetch(`${API}/place-details?part=${part}&lat=${lat2}&lon=77.25${extra}`).then(x => x.json());
  const before2 = await asked();
  await fresh('weather'); await fresh('around'); await fresh('guide', '&name=Somewhere');
  const after = await asked();
  check('a busy OpenStreetMap server is skipped for the next one', after['overpass-busy'] === (before2['overpass-busy'] || 0) + 1 && after.overpass === (before2.overpass || 0) + 1);
  await fresh('weather'); await fresh('around'); await fresh('guide', '&name=Somewhere');
  const again = await asked();
  check('each source is asked once, then the answer is kept', again.nasa === after.nasa && again.overpass === after.overpass && again.wikivoyage === after.wikivoyage && after.nasa === (before2.nasa || 0) + 1);
  check('kept in the database for 30 days', Number(sql(`select count(*) from hg.place_cache where key = 'around|${Number(lat2).toFixed(3)}|77.250'`)) === 1);
  check('places outside India and unknown parts are refused', (await fetch(`${API}/place-details?part=weather&lat=48.85&lon=2.35`)).status === 400 && (await fetch(`${API}/place-details?part=menu&lat=10.18&lon=77.25`)).status === 400);

  /* ---------- Day-by-day trip plans ---------- */
  const planChat = await fetch(API + '/chat', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'PLAN 2 days in Munnar' }] }] }) });
  const planText = (await planChat.text()).split('\n').filter(l => l.startsWith('data: {')).map(l => JSON.parse(l.slice(6))).filter(e => e.type === 'text-delta').map(e => e.delta).join('');
  check('the consultant answers a plan with a trip block', /```trip\n/.test(planText) && /Day 1/.test(planText));
  const plan = JSON.parse(planText.split('```trip\n')[1].split('\n```')[0]);
  const tb = browser();
  r = await tb('POST', '/trips', { plan });
  check('saving a trip needs an account', r.status === 401);
  await tb('POST', '/auth/signup', { name: 'Tara', email: 'tara@example.com', password: 'trip-planner-1' });
  r = await tb('POST', '/trips', { plan: { title: '', days: [] } });
  check('an empty plan is refused', r.status === 400 && r.data.error === 'bad_plan');
  r = await tb('POST', '/trips', { plan: { ...plan, extra: 'x'.repeat(50), days: [...plan.days, { title: 'Empty day', stops: [] }] } });
  const saved = r.data.trip;
  check('trip saved: days renumbered, empty days and unknown fields dropped', r.status === 201 && saved.title === '2 days around Munnar' && saved.plan.days.length === 2 && saved.plan.extra === undefined && saved.plan.days[1].day === 2);
  const paris = saved.plan.days[1].stops.find(s => s.name === 'Paris');
  check('a stop outside India keeps its name but loses its map position', paris && paris.lat === null && paris.lon === null && saved.plan.days[0].stops[0].lat === 10.0889);
  r = await tb('GET', '/trips');
  check('my trips list', r.status === 200 && r.data.trips.length === 1 && r.data.trips[0].shareToken === null);
  const other = browser();
  await other('POST', '/auth/signup', { name: 'Ravi', email: 'ravi@example.com', password: 'trip-planner-2' });
  check('nobody else sees or deletes my trips', (await other('GET', '/trips')).data.trips.length === 0 && (await other('DELETE', '/trips/' + saved.id)).status === 404 && (await other('POST', `/trips/${saved.id}/share`)).status === 404);
  r = await tb('POST', `/trips/${saved.id}/share`);
  const share = r.data.shareToken;
  check('share link made (and the same one again)', r.status === 200 && /^[A-Za-z0-9_-]{24}$/.test(share) && (await tb('POST', `/trips/${saved.id}/share`)).data.shareToken === share);
  r = await (await fetch(`${API}/v1/trips/shared/${share}`)).json();
  check('anyone with the link sees the plan, not who made it', r.trip && r.trip.title === '2 days around Munnar' && r.trip.plan.days.length === 2 && !JSON.stringify(r).includes('tara'));
  await tb('DELETE', `/trips/${saved.id}/share`);
  check('stopping sharing turns the old link off', (await fetch(`${API}/v1/trips/shared/${share}`)).status === 404);
  r = await tb('DELETE', '/trips/' + saved.id);
  check('trip deleted', r.status === 204 && (await tb('GET', '/trips')).data.trips.length === 0);

  /* ---------- Sign in with Google (Google's keys and tokens from the stand-in) ---------- */
  const CLIENT = 'test-client.apps.googleusercontent.com';
  const token = async (claims, forge = false) => (await (await fetch(SRC + '/google/sign', { method: 'POST', body: JSON.stringify({ claims, forge }) })).json()).token;
  const now = Math.floor(Date.now() / 1000);
  const claims = (extra = {}) => ({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '1000001', email: 'neha@gmail.com', email_verified: true, name: 'Neha Rao', iat: now, exp: now + 3600, ...extra });
  const gb = browser();
  r = await gb('GET', '/auth/me');
  check('the site learns the Google client id', r.data.googleClientId === CLIENT);
  r = await gb('POST', '/auth/google', { credential: await token(claims()) });
  check('Google: a new account, signed in, email already confirmed', r.status === 201 && r.data.created && r.data.user.email === 'neha@gmail.com' && r.data.user.name === 'Neha Rao' && r.data.user.emailVerified && !!r.token);
  check('Google: signed in on later visits too', (await gb('GET', '/auth/me')).data.user.email === 'neha@gmail.com');
  await gb('POST', '/auth/signout');
  r = await gb('POST', '/auth/google', { credential: await token(claims({ email: 'NEHA@gmail.com' })) });
  check('Google: the same Google account signs back in to the same account', r.status === 200 && !r.data.created && r.data.user.email === 'neha@gmail.com');
  r = await browser()('POST', '/auth/signin', { email: 'neha@gmail.com', password: 'anything-at-all' });
  check('a Google-made account has no password: told to use Google', r.status === 401 && r.data.error === 'use_google');
  r = await browser()('POST', '/auth/google', { credential: await token(claims({ sub: '2000002', email: 'tara@example.com', name: 'T' })) });
  check('Google with the email of an existing account joins that account', r.status === 200 && r.data.user.name === 'Tara' && sql(`select google_sub from hg.users where email = 'tara@example.com'`) === '2000002');
  r = await browser()('POST', '/auth/signin', { email: 'tara@example.com', password: 'trip-planner-1' });
  check('…and its password still works', r.status === 200);
  const refused = async (c, forge) => (await browser()('POST', '/auth/google', { credential: await token(c, forge) })).status;
  check('Google: a token for another site is refused', await refused(claims({ sub: '3', email: 'x1@gmail.com', aud: 'someone-else.apps.googleusercontent.com' })) === 401);
  check('Google: an expired token is refused', await refused(claims({ sub: '4', email: 'x2@gmail.com', exp: now - 600 })) === 401);
  check('Google: a token not signed by Google is refused', await refused(claims({ sub: '5', email: 'x3@gmail.com' }), true) === 401);
  check('Google: a token from another issuer is refused', await refused(claims({ sub: '6', email: 'x4@gmail.com', iss: 'https://evil.example' })) === 401);
  check('Google: an unconfirmed Google email is refused', await refused(claims({ sub: '7', email: 'x5@gmail.com', email_verified: false })) === 401);
  check('Google: rubbish is refused', (await browser()('POST', '/auth/google', { credential: 'not.a.token' })).status === 401);
  check('no account was made by any refused token', Number(sql(`select count(*) from hg.users where email like 'x_@gmail.com'`)) === 0);

  done();
})().catch(e => { console.error(e); process.exit(1); });
