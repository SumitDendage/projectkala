// Calls the backend: the Supabase Edge Function at window.HG_API (set in /config.js). The site and the
// API are on different domains, so there are no cookies: the sign-in token is kept in localStorage
// (shared with the site) and sent as "Authorization: Bearer …", with the anonymous browser id.
const keep = (k, v) => {
  try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* storage blocked */ }
  return null;
};
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function visitorId() {
  let id = keep('hg-vid');
  if (!UUID4.test(id || '')) { id = crypto.randomUUID(); keep('hg-vid', id); }
  return id;
}

export async function api(path, { method = 'GET', body } = {}) {
  if (!window.HG_API) throw Object.assign(new Error('not_configured'), { code: 'not_configured', status: 0 });
  const headers = { 'X-HG-Visitor': visitorId() };
  const token = keep('hg-token');
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(window.HG_API + '/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw Object.assign(new Error('network'), { code: 'network', status: 0 });
  }
  if (path === '/auth/signout') keep('hg-token', null);
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty or not JSON */ }
  if (!res.ok) {
    const code = (data && data.error) || 'server_error';
    throw Object.assign(new Error(code), { code, status: res.status });
  }
  if (data && typeof data.token === 'string') keep('hg-token', data.token);
  return data;
}

export const ERRORS = {
  invalid_credentials: 'That email and password don’t match.',
  missing_fields: 'Enter your email and password.',
  invalid_email: 'Enter a valid email address.',
  too_many: 'Too many attempts. Wait a few minutes and try again.',
  mail_not_configured: 'Emails aren’t switched on yet (add BREVO_API_KEY in Supabase → Edge Functions → Secrets).',
  not_configured: 'The backend isn’t connected yet (check config.js and the Supabase function).',
  network: 'No connection. Check your internet and try again.'
};
export const errorText = e => ERRORS[e && e.code] || 'Something went wrong. Please try again.';
