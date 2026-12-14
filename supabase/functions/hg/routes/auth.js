/* Accounts: sign up, sign in, sign out, forgot and reset password, email confirmation, sign in with Google. */
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import express from 'express';
import config from '../config.js';
import db from '../db.js';
import mail from '../mail.js';
import sec from '../security.js';
import v from '../visitor.js';
import _m1 from '../http.js';
const { ah, fail, text, validEmail, normEmail, publicUser, siteOrigin } = _m1;

const router = express.Router();
const SESSION_DAYS = 30;
const LINK_HOURS = { reset: 1, verify: 48 };
const password = b => (typeof b.password === 'string' ? b.password : '');
const strongEnough = pw => pw.length >= 8 && pw.length <= 128;
const MAX_CODE_TRIES = 5;
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const codeHash = (userId, code) => sec.sha256(`${userId}:${code}`);
const cleanCode = v => String(v || '').replace(/\D/g, '');

// Everything this browser did before signing in (chats, place views, enquiries) joins the account.
async function linkVisitor(req, res, userId) {
  const vid = v.visitorId(req, res);
  const ua = v.parseUserAgent(req.get('user-agent')), geo = v.geoFrom(req);
  await db.query(
    `with vis as (
       insert into hg.visitors (id, user_id, country, region, city, device, browser, os)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set user_id = excluded.user_id returning id),
     c as (update hg.chats set user_id = $2 where visitor_id = $1 and user_id is null),
     p as (update hg.place_events set user_id = $2 where visitor_id = $1 and user_id is null),
     e as (update hg.enquiries set user_id = $2 where visitor_id = $1 and user_id is null)
     select 1`,
    [vid, userId, geo.country, geo.region, geo.city, ua.device, ua.browser, ua.os]);
  req.visitorSaved = true;
}

async function startSession(req, res, user) {
  const token = sec.newToken();
  await db.query(
    `insert into hg.sessions (token_hash, user_id, expires_at, user_agent)
     values ($1, $2, now() + make_interval(days => $3), $4)`,
    [sec.sha256(token), user.id, SESSION_DAYS, text(req.get('user-agent'), 300) || null]);
  res.locals.token = token; // the page keeps it and sends it as Authorization: Bearer …
  req.user = user;
  await linkVisitor(req, res, user.id);
}

// Email a one-time link (?reset=… or ?verify=…) and a 6-digit code (OTP) that does the same job.
// Older unused links and codes of the same kind stop working.
async function sendLink(req, user, purpose) {
  const token = sec.newToken(), code = newCode();
  await db.query(
    `with old as (update hg.tokens set used_at = now() where user_id = $2 and purpose = $3 and used_at is null)
     insert into hg.tokens (token_hash, user_id, purpose, expires_at, code_hash) values ($1, $2, $3, now() + make_interval(hours => $4), $5)`,
    [sec.sha256(token), user.id, purpose, LINK_HOURS[purpose], codeHash(user.id, code)]);
  const link = `${siteOrigin(req)}/?${purpose}=${token}`;
  if (purpose === 'reset') await mail.resetEmail(user.email, user.name, link, code);
  else await mail.verifyEmail(user.email, user.name, link, code);
}

// Check a typed code against the user's latest unused one. Wrong tries are counted; after
// MAX_CODE_TRIES the code is used up. Returns the token row, or an error name.
async function useCode(c, userId, purpose, code) {
  const t = (await c.query(
    `select token_hash, code_hash, attempts from hg.tokens
     where user_id = $1 and purpose = $2 and used_at is null and expires_at > now() and code_hash is not null
     order by created_at desc limit 1 for update`, [userId, purpose])).rows[0];
  if (!t || t.attempts >= MAX_CODE_TRIES) return { error: 'code_expired' };
  if (code.length !== 6 || t.code_hash !== codeHash(userId, code)) {
    const left = MAX_CODE_TRIES - t.attempts - 1;
    await c.query(`update hg.tokens set attempts = attempts + 1, used_at = case when $2 then now() else used_at end where token_hash = $1`,
      [t.token_hash, left <= 0]);
    return { error: left <= 0 ? 'code_expired' : 'invalid_code', left };
  }
  await c.query(`update hg.tokens set used_at = now() where token_hash = $1`, [t.token_hash]);
  return { ok: true };
}

router.get('/auth/me', (req, res) => res.json({ user: publicUser(req.user), mail: mail.configured(), googleClientId: config.googleClientId || null }));

router.post('/auth/signup', ah(async (req, res) => {
  const b = req.body || {};
  const name = text(b.name, 100), email = normEmail(b.email), pw = password(b);
  if (!name) return fail(res, 400, 'name_required');
  if (!validEmail(email)) return fail(res, 400, 'invalid_email');
  if (!strongEnough(pw)) return fail(res, 400, 'weak_password');
  if (await sec.limited([['signup-ip', v.clientIp(req), 20, 60]])) return fail(res, 429, 'too_many');
  const hash = await sec.hashPassword(pw);
  let user;
  try {
    user = await db.one(
      `insert into hg.users (name, email, password_hash, last_login_at) values ($1, $2, $3, now()) returning *`,
      [name, email, hash]);
  } catch (e) {
    if (e.code === '23505') return fail(res, 409, 'email_in_use');
    throw e;
  }
  await startSession(req, res, user);
  let verificationSent = false;
  if (mail.configured()) {
    try { await sendLink(req, user, 'verify'); verificationSent = true; } catch (e) { console.error('Confirmation email not sent:', e.message); }
  }
  res.status(201).json({ user: publicUser(user), verificationSent, token: res.locals.token });
}));

router.post('/auth/signin', ah(async (req, res) => {
  const b = req.body || {};
  const email = normEmail(b.email), pw = password(b);
  if (!validEmail(email) || !pw) return fail(res, 400, 'missing_fields');
  if (await sec.limited([['signin-ip', v.clientIp(req), 30, 15], ['signin-email', email, 10, 15]])) return fail(res, 429, 'too_many');
  const user = await db.one(`select * from hg.users where email = $1`, [email]);
  const ok = await sec.verifyPassword(pw, user && user.password_hash);
  if (user && !user.password_hash) return fail(res, 401, 'use_google'); // made with Google, no password yet
  if (!user || !ok) return fail(res, 401, 'invalid_credentials');
  await db.query(`update hg.users set last_login_at = now() where id = $1`, [user.id]);
  await startSession(req, res, user);
  res.json({ user: publicUser(user), token: res.locals.token });
}));

router.post('/auth/signout', ah(async (req, res) => {
  if (req.sessionToken) await db.query(`delete from hg.sessions where token_hash = $1`, [sec.sha256(req.sessionToken)]);
  res.json({ ok: true });
}));

// Always the same answer, so nobody can use this to find out who has an account.
router.post('/auth/forgot', ah(async (req, res) => {
  const email = normEmail((req.body || {}).email);
  if (!validEmail(email)) return fail(res, 400, 'invalid_email');
  if (!mail.configured()) return fail(res, 503, 'mail_not_configured');
  if (await sec.limited([['forgot-ip', v.clientIp(req), 20, 60], ['forgot-email', email, 5, 60]])) return fail(res, 429, 'too_many');
  const user = await db.one(`select * from hg.users where email = $1`, [email]);
  if (user) {
    try { await sendLink(req, user, 'reset'); } catch (e) { console.error('Reset email not sent:', e.message); }
  }
  res.json({ ok: true });
}));

// From the emailed link: choose a new password. Signs out every other device, then signs in here.
router.post('/auth/reset', ah(async (req, res) => {
  const b = req.body || {};
  const token = text(b.token, 200), pw = password(b), code = cleanCode(b.code), email = normEmail(b.email);
  if (!token && !(code && validEmail(email))) return fail(res, 400, 'invalid_token');
  if (!strongEnough(pw)) return fail(res, 400, 'weak_password');
  if (await sec.limited([['reset-ip', v.clientIp(req), 30, 60]])) return fail(res, 429, 'too_many');
  const hash = await sec.hashPassword(pw);
  let codeError = null;
  const user = await db.transaction(async c => {
    let t;
    if (token) {
      t = (await c.query(
        `update hg.tokens set used_at = now()
         where token_hash = $1 and purpose = 'reset' and used_at is null and expires_at > now() returning user_id`,
        [sec.sha256(token)])).rows[0];
    } else {
      // Typed code: same answer for an unknown email as for an expired code.
      const u = (await c.query(`select id from hg.users where email = $1`, [email])).rows[0];
      const r = u ? await useCode(c, u.id, 'reset', code) : { error: 'code_expired' };
      if (r.error) { codeError = r; return null; }
      t = { user_id: u.id };
    }
    if (!t) return null;
    // Opening the emailed link also proves the address, so it counts as confirmed.
    const u = (await c.query(
      `update hg.users set password_hash = $2, password_changed_at = now(), last_login_at = now(),
         email_verified_at = coalesce(email_verified_at, now())
       where id = $1 returning *`, [t.user_id, hash])).rows[0];
    await c.query(`delete from hg.sessions where user_id = $1`, [u.id]);
    return u;
  });
  if (codeError) return fail(res, 400, codeError.error, codeError.left > 0 ? { attemptsLeft: codeError.left } : {});
  if (!user) return fail(res, 400, 'invalid_token');
  await startSession(req, res, user);
  res.json({ user: publicUser(user), token: res.locals.token });
}));

// The 6-digit code from the confirmation email, typed in by the signed-in visitor.
router.post('/auth/verify-code', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  if (req.user.email_verified_at) return res.json({ verified: true, user: publicUser(req.user) });
  const code = cleanCode((req.body || {}).code);
  if (await sec.limited([['verify-code-ip', v.clientIp(req), 30, 60]])) return fail(res, 429, 'too_many');
  const r = await db.transaction(c => useCode(c, req.user.id, 'verify', code));
  if (r.error) return fail(res, 400, r.error, r.left > 0 ? { attemptsLeft: r.left } : {});
  const u = await db.one(`update hg.users set email_verified_at = coalesce(email_verified_at, now()) where id = $1 returning *`, [req.user.id]);
  res.json({ verified: true, user: publicUser(u) });
}));

router.post('/auth/verify', ah(async (req, res) => {
  const token = text((req.body || {}).token, 200);
  if (!token) return fail(res, 400, 'invalid_token');
  const t = await db.one(
    `update hg.tokens set used_at = now()
     where token_hash = $1 and purpose = 'verify' and used_at is null and expires_at > now() returning user_id`,
    [sec.sha256(token)]);
  if (!t) return fail(res, 400, 'invalid_token');
  const u = await db.one(`update hg.users set email_verified_at = coalesce(email_verified_at, now()) where id = $1 returning *`, [t.user_id]);
  const signedInAsThem = req.user && req.user.id === u.id;
  res.json({ verified: true, user: publicUser(signedInAsThem ? u : req.user) });
}));

router.post('/auth/resend-verification', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  if (req.user.email_verified_at) return res.json({ ok: true, alreadyVerified: true });
  if (!mail.configured()) return fail(res, 503, 'mail_not_configured');
  if (await sec.limited([['verify-user', req.user.id, 5, 60]])) return fail(res, 429, 'too_many');
  await sendLink(req, req.user, 'verify');
  res.json({ ok: true });
}));

/* ---------- Sign in with Google (Google Identity Services) ----------
   The page shows Google's button when GOOGLE_CLIENT_ID is set and sends the ID token Google gives it. The
   token's signature is checked against Google's published keys, and its audience, issuer and expiry too;
   only a Google-verified email is accepted. A Google account whose email already has an account here joins
   that account (Google has proved the email belongs to them). */
let googleKeys = { at: 0, ttl: 0, keys: [] };
async function googleKey(kid) {
  const fresh = () => Date.now() - googleKeys.at < googleKeys.ttl;
  if (!fresh() || !googleKeys.keys.some(k => k.kid === kid)) {
    const res = await fetch(config.googleCertsUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('Google keys: HTTP ' + res.status);
    const age = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
    googleKeys = { at: Date.now(), ttl: Math.min(Number(age ? age[1] : 3600), 86400) * 1000, keys: ((await res.json()).keys || []) };
  }
  return googleKeys.keys.find(k => k.kid === kid) || null;
}
const fromB64 = s => Buffer.from(String(s), 'base64url');
// Returns the token's claims when it is a valid Google ID token for this site, otherwise null.
async function verifyGoogle(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try { header = JSON.parse(fromB64(parts[0]).toString('utf8')); claims = JSON.parse(fromB64(parts[1]).toString('utf8')); } catch (e) { return null; }
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !claims) return null;
  const jwk = await googleKey(header.kid);
  if (!jwk || jwk.kty !== 'RSA') return null;
  const key = await globalThis.crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signed = await globalThis.crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!signed) return null;
  const now = Date.now() / 1000;
  if (!(Number(claims.exp) > now - 60) || (claims.iat && Number(claims.iat) > now + 300)) return null;
  if (claims.iss !== 'accounts.google.com' && claims.iss !== 'https://accounts.google.com') return null;
  if (claims.aud !== config.googleClientId) return null;
  return claims;
}

router.post('/auth/google', ah(async (req, res) => {
  if (!config.googleClientId) return fail(res, 503, 'google_not_configured');
  if (await sec.limited([['google-ip', v.clientIp(req), 30, 15]])) return fail(res, 429, 'too_many');
  let g;
  try { g = await verifyGoogle(text((req.body || {}).credential, 8192)); } catch (e) {
    console.error('Google sign-in: could not check the token:', e.message);
    return fail(res, 502, 'google_unavailable');
  }
  if (!g) return fail(res, 401, 'invalid_google_token');
  const email = normEmail(g.email), sub = text(String(g.sub || ''), 255);
  if (!sub || !validEmail(email) || (g.email_verified !== true && g.email_verified !== 'true')) return fail(res, 401, 'google_email_unverified');
  let user = await db.one(`select * from hg.users where google_sub = $1`, [sub]);
  if (!user) {
    user = await db.one(
      `update hg.users set google_sub = $2, email_verified_at = coalesce(email_verified_at, now())
       where email = $1 and google_sub is null returning *`, [email, sub]);
  }
  let created = false;
  if (!user) {
    const name = text(g.name, 100) || text(g.given_name, 100) || email.split('@')[0].slice(0, 100);
    try {
      user = await db.one(
        `insert into hg.users (name, email, password_hash, email_verified_at, google_sub, last_login_at)
         values ($1, $2, null, now(), $3, now()) returning *`, [name, email, sub]);
      created = true;
    } catch (e) {
      if (e.code === '23505') return fail(res, 409, 'email_in_use'); // that email is joined to another Google account
      throw e;
    }
  } else {
    user = await db.one(`update hg.users set last_login_at = now() where id = $1 returning *`, [user.id]);
  }
  await startSession(req, res, user);
  res.status(created ? 201 : 200).json({ user: publicUser(user), created, token: res.locals.token });
}));

export default router;
