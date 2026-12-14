// Shared helpers for the tests. They expect tests/start-local.sh to be running: the backend on :8790,
// the site on :8787, and a throwaway local Postgres (PGURL) that the tests may empty.
const fs = require('fs');
const crypto = require('crypto');
const { execSync } = require('child_process');

const API = process.env.HG_API || 'http://127.0.0.1:8790/hg';
const SITE = process.env.SITE || 'http://127.0.0.1:8787';
const PGURL = process.env.PGURL || 'postgres://postgres@127.0.0.1:54329/postgres';
const MAIL = process.env.MAIL_LOG || '/tmp/hg-tests/mail.log';

const sql = q => execSync(`psql "${PGURL}" -Atc "${q.replace(/"/g, '\\"')}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const reset = () => sql('truncate hg.users, hg.visitors, hg.auth_attempts, hg.enquiries, hg.gems, hg.season_alerts, hg.map_searches, hg.place_cache cascade');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? '  — ' + detail : '')); };
const done = () => { const passed = results.filter(Boolean).length; console.log(`${passed}/${results.length} passed`); process.exitCode = passed === results.length ? 0 : 1; };

const mails = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const lastMail = (to, part = '') => mails().filter(m => m.to === to && (m.subject.includes(part) || (m.link || '').includes(part))).pop();
const param = (link, k) => link && new URL(link).searchParams.get(k);

// A tiny API client that behaves like the page: keeps the sign-in token and a browser id, sends Origin.
function browser(ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', origin = SITE) {
  const state = { token: null, vid: crypto.randomUUID() };
  async function call(method, path, body, extra = {}) {
    const headers = { 'user-agent': ua, origin, 'x-hg-visitor': state.vid, ...extra };
    if (state.token) headers.authorization = 'Bearer ' + state.token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(API + '/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = null; const t = await r.text(); try { data = JSON.parse(t); } catch (e) { data = t; }
    if (data && typeof data.token === 'string') state.token = data.token;
    if (path === '/auth/signout') state.token = null;
    return { status: r.status, data, token: state.token, vid: state.vid, headers: r.headers };
  }
  call.state = state;
  return call;
}

// Runs the hourly reminder job once, as if it were `date` (the local backend allows a test clock).
async function runReminders(date) {
  const r = await fetch(`${API}/cron/reminders?at=${encodeURIComponent(date)}`, { method: 'POST', headers: { 'x-cron-token': sql(`select value from hg.app_settings where key = 'cron_token'`) } });
  return r.json();
}

// Signs up admin@example.com (ADMIN_EMAILS in start-local.sh) and confirms the email.
async function makeAdmin() {
  const a = browser('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15');
  await a('POST', '/auth/signup', { name: 'Site Admin', email: 'admin@example.com', password: 'admin-pass-1' });
  await a('POST', '/auth/verify', { token: param(lastMail('admin@example.com', '?verify=').link, 'verify') });
  return a;
}

module.exports = { API, SITE, MAIL, sql, reset, sleep, check, done, mails, lastMail, param, browser, runReminders, makeAdmin };
