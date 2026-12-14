/* Trip plans: day-by-day plans made with the consultant, saved to an account, and shared by link if the
   owner wants (anyone with the link can see the plan, not who made it). */
import crypto from 'node:crypto';
import express from 'express';
import db from '../db.js';
import sec from '../security.js';
import _m1 from '../http.js';
const { ah, fail, text, UUID } = _m1;

const router = express.Router();
const MAX_TRIPS = 100, MAX_DAYS = 21, MAX_STOPS = 8;
const SHARE = /^[A-Za-z0-9_-]{20,80}$/;
const inIndia = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 5 && lat < 38 && lon > 67 && lon < 99;

// Keep only what a plan can hold, within limits. Returns null when there is no plan to keep.
function cleanPlan(p) {
  if (!p || typeof p !== 'object') return null;
  const title = text(p.title, 120);
  const days = (Array.isArray(p.days) ? p.days : []).slice(0, MAX_DAYS).map(d => {
    const stops = (Array.isArray(d && d.stops) ? d.stops : []).slice(0, MAX_STOPS).map(s => {
      const name = s && typeof s === 'object' ? text(s.name, 80) : '';
      if (!name) return null;
      const lat = Number(s.lat), lon = Number(s.lon), here = typeof s.lat === 'number' && typeof s.lon === 'number' && inIndia(lat, lon);
      return { name, state: text(s.state, 60) || null, lat: here ? lat : null, lon: here ? lon : null, wiki: text(s.wiki, 120) || null, note: text(s.note, 300) || null };
    }).filter(Boolean);
    return { title: text(d && d.title, 120), stops };
  }).filter(d => d.stops.length).map((d, i) => ({ day: i + 1, title: d.title || `Day ${i + 1}`, stops: d.stops }));
  if (!title || !days.length) return null;
  return { title, summary: text(p.summary, 400) || null, days };
}
const out = r => ({ id: r.id, title: r.title, plan: r.plan, shareToken: r.share_token, createdAt: r.created_at, updatedAt: r.updated_at });

router.get('/trips', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  const rows = await db.many(`select * from hg.trips where user_id = $1 order by updated_at desc limit $2`, [req.user.id, MAX_TRIPS]);
  res.json({ trips: rows.map(out) });
}));

router.post('/trips', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  const plan = cleanPlan((req.body || {}).plan);
  if (!plan) return fail(res, 400, 'bad_plan');
  if (await sec.limited([['trip-user', req.user.id, 60, 60]])) return fail(res, 429, 'too_many');
  const n = await db.one(`select count(*)::int as n from hg.trips where user_id = $1`, [req.user.id]);
  if (n.n >= MAX_TRIPS) return fail(res, 409, 'too_many_trips');
  const row = await db.one(`insert into hg.trips (user_id, title, plan) values ($1, $2, $3) returning *`, [req.user.id, plan.title, plan]);
  res.status(201).json({ trip: out(row) });
}));

router.delete('/trips/:id', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  if (!UUID.test(req.params.id)) return fail(res, 404, 'not_found');
  const row = await db.one(`delete from hg.trips where id = $1 and user_id = $2 returning id`, [req.params.id, req.user.id]);
  if (!row) return fail(res, 404, 'not_found');
  res.status(204).end();
}));

// Make (or keep) a share link for a trip; DELETE stops sharing, so the old link no longer works.
router.post('/trips/:id/share', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  if (!UUID.test(req.params.id)) return fail(res, 404, 'not_found');
  const row = await db.one(
    `update hg.trips set share_token = coalesce(share_token, $3), updated_at = now() where id = $1 and user_id = $2 returning share_token`,
    [req.params.id, req.user.id, crypto.randomBytes(18).toString('base64url')]);
  if (!row) return fail(res, 404, 'not_found');
  res.json({ shareToken: row.share_token });
}));
router.delete('/trips/:id/share', ah(async (req, res) => {
  if (!req.user) return fail(res, 401, 'sign_in');
  if (!UUID.test(req.params.id)) return fail(res, 404, 'not_found');
  const row = await db.one(`update hg.trips set share_token = null, updated_at = now() where id = $1 and user_id = $2 returning id`, [req.params.id, req.user.id]);
  if (!row) return fail(res, 404, 'not_found');
  res.status(204).end();
}));

router.get('/trips/shared/:token', ah(async (req, res) => {
  if (!SHARE.test(req.params.token)) return fail(res, 404, 'not_found');
  const row = await db.one(`select title, plan, created_at from hg.trips where share_token = $1`, [req.params.token]);
  if (!row) return fail(res, 404, 'not_found');
  res.json({ trip: { title: row.title, plan: row.plan, createdAt: row.created_at } });
}));

export default router;
export { cleanPlan };
