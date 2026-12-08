# Tests

Everything runs on one machine, the way it runs live: the site (`site/`, as on Hostinger) on one address and
the backend (the Supabase function in `supabase/functions/hg`, run with Deno) on another.

Needs: Node.js 18+, Python 3, Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`),
and a throwaway local Postgres with `supabase/schema.sql` applied and a login `hg_app` (password `local-test-only`).

```bash
tests/start-local.sh        # backend :8790, site :8787, stand-ins for Claude (:9911) and Wikipedia (:9912)
node tests/api.test.js       # every API route
node tests/browser.test.js   # the site and the admin in a real browser
node tests/claude-mode.test.js
python3 tests/check-motion.py   # the original animations are unchanged
```

The tests empty the local database. Emails are written to `/tmp/hg-tests/mail.log` instead of being sent.
Google Maps embeds are answered by a stand-in page, so the tests work offline.
