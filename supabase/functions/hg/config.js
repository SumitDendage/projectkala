import process from 'node:process';
// Settings come from the function's secrets (Supabase → Edge Functions → Secrets).
const env = process.env;
const list = v => String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const adminEmails = list(env.ADMIN_EMAILS);

export default {
  // Supabase gives every function SUPABASE_DB_URL; DATABASE_URL overrides it (local testing).
  databaseUrl: env.DATABASE_URL || env.SUPABASE_DB_URL || '',
  // Encrypted connection. Set DATABASE_SSL=off only for a local test database.
  databaseSsl: env.DATABASE_SSL !== 'off',
  // Accounts that can open /admin (they must also confirm their email).
  adminEmails,
  // Brevo → SMTP & API → API keys. Used for password reset and confirmation emails.
  brevoKey: env.BREVO_API_KEY || '',
  // Sender address; must be a verified sender in Brevo. Defaults to the first admin email.
  mailFrom: (env.MAIL_FROM || adminEmails[0] || '').trim(),
  mailFromName: env.MAIL_FROM_NAME || 'India’s Hidden Gems',
  // Local testing only: write emails to this file instead of sending them.
  mailLog: env.MAIL_LOG || '',
  // Your site's address, e.g. https://yourdomain.com: links in emails, and the site allowed to call this API.
  siteUrl: String(env.SITE_URL || '').replace(/\/+$/, ''),
  // Extra sites allowed to call the API (comma separated), e.g. https://www.yourdomain.com.
  allowedOrigins: list(env.ALLOWED_ORIGINS),
  // Google Cloud → APIs & Services → Credentials → OAuth client ID (Web application). Turns on "Continue with
  // Google". It is a public id, not a secret. GOOGLE_CERTS_URL is only for local tests.
  googleClientId: String(env.GOOGLE_CLIENT_ID || '').trim(),
  googleCertsUrl: env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs',
  // Local tests only: lets the reminder job run "as if" on another date.
  testClock: env.ALLOW_TEST_CLOCK === '1'
};
