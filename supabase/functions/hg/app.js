/* India's Hidden Gems backend: one Supabase Edge Function ("hg") running an Express app.
     https://<project>.supabase.co/functions/v1/hg/v1/…        accounts (email or Google), visitors, places,
                                                              chats, trip plans, Gem Finder, map searches,
                                                              traveller gems, reminders,
                                                              enquiries, admin
     https://<project>.supabase.co/functions/v1/hg/chat        the AI consultant (streams its answer)
     https://<project>.supabase.co/functions/v1/hg/place-info  photos and facts for places (Wikipedia)
     https://<project>.supabase.co/functions/v1/hg/place-details  weather by month (NASA POWER), getting there,
                                                              stays, food and sights (OpenStreetMap), travel
                                                              guide (Wikivoyage)
     https://<project>.supabase.co/functions/v1/hg/cron/reminders  the hourly season-reminder run (Supabase Cron)
   The website itself is plain files on any host (Hostinger). */
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import express from 'express';
import config from './config.js';
import db from './db.js';
import mail from './mail.js';
import sec from './security.js';
import visitor from './visitor.js';
import http from './http.js';
import reminders from './reminders.js';
import chat from './chat.js';
import placeinfo from './placeinfo.js';
import placedetails from './placedetails.js';
import auth from './routes/auth.js';
import visitors from './routes/visitors.js';
import features from './routes/features.js';
import trips from './routes/trips.js';
import admin from './routes/admin.js';

const { ah, fail } = http;

// The sites allowed to call this API: SITE_URL and ALLOWED_ORIGINS. Until SITE_URL is set, any site may.
const allowedOrigins = () => [config.siteUrl, ...config.allowedOrigins].filter(Boolean).map(o => o.toLowerCase());

function cors(req, res, next) {
  const origin = req.get('origin'), list = allowedOrigins();
  const ok = !origin || !list.length || list.includes(origin.toLowerCase());
  if (origin && ok) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Headers': 'authorization, content-type, x-hg-visitor',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Expose-Headers': 'x-hg-visitor',
      'Access-Control-Max-Age': '86400'
    });
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  // Sign-in travels in a header, not a cookie, so other sites can't act for a visitor; still, only
  // the site itself (or a non-browser caller such as Supabase Cron) may change anything.
  if (!ok && req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 403, 'bad_origin');
  next();
}

function apiRouter() {
  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  api.use(express.json({ limit: '64kb' }));

  // Health: the site uses this to decide which features to show. Add ?check=db to also try the database.
  api.get('/health', ah(async (req, res) => {
    const out = { ok: true, database: db.configured(), mail: mail.configured() };
    if (req.query.check === 'db' && db.configured()) {
      try {
        await Promise.race([db.query('select 1 from hg.users limit 1'), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), 8000))]);
        out.databaseReachable = true;
      } catch (e) {
        out.databaseReachable = false;
        out.databaseProblem = e.code === '42P01' ? 'connected, but the tables are missing: run supabase/schema.sql' : 'could not connect (' + (e.code || 'unknown') + ')';
      }
    }
    res.json(out);
  }));

  api.use((req, res, next) => (db.configured() ? next() : fail(res, 503, 'not_configured')));

  // Who is signed in (from the session token the page sends).
  api.use(ah(async (req, res, next) => {
    req.user = null;
    const token = visitor.sessionToken(req);
    if (token) {
      req.user = await db.one(
        `select u.* from hg.sessions s join hg.users u on u.id = s.user_id
         where s.token_hash = $1 and s.expires_at > now()`, [sec.sha256(token)]);
      req.sessionToken = req.user ? token : null;
    }
    next();
  }));

  api.use(auth);
  api.use(visitors);
  api.use(features);
  api.use(trips);
  api.use('/admin', admin);
  api.use((req, res) => fail(res, 404, 'not_found'));
  return api;
}

// Supabase Cron calls this every hour with the token kept in hg.app_settings (see supabase/schema.sql).
const cron = ah(async (req, res) => {
  if (!db.configured()) return fail(res, 503, 'not_configured');
  const row = await db.one(`select value from hg.app_settings where key = 'cron_token'`);
  const given = Buffer.from(String(req.get('x-cron-token') || ''));
  const want = Buffer.from(row ? row.value : '');
  if (!want.length || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return fail(res, 401, 'not_allowed');
  const at = config.testClock && req.query.at ? new Date(String(req.query.at)) : new Date();
  res.json(await reminders.runOnce(at));
});

export function createApp(base = '/hg') {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  const router = express.Router();
  router.use(cors);
  router.post('/cron/reminders', cron);
  router.use(chat);
  router.use(placeinfo);
  router.use(placedetails);
  router.use('/v1', apiRouter());
  app.use(base, router);
  app.use((req, res) => fail(res, 404, 'not_found'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return fail(res, 400, 'bad_request');
    console.error('API error:', err.message);
    return fail(res, 500, 'server_error');
  });
  return app;
}
