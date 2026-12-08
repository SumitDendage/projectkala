# India's Hidden Gems

An AI travel consultant for India's quieter places. It has:
- a scrolling site in the style of the best Framer templates, in a warm light palette;
- an AI consultant answered by Claude, which shows a photo, a Google Map and directions for every place it suggests;
- a "Find any place" map search;
- Gem Finder, a four-question match;
- traveller gems: places shared by visitors, shown once you approve them;
- season reminders by email;
- an FAQ;
- accounts with email codes;
- a React admin dashboard.

**How it runs:**
- The **website** is plain files, so any **Hostinger** plan works, including Single and Premium.
- The **backend** is one **Supabase Edge Function**, `hg`.
- The **database** is Supabase Postgres.
- There is no Node.js server to run.

## Files

| Path | What it is |
|---|---|
| `src/page.html` | The website's source you edit |
| `src/config.js` | Where the backend lives (`HG_API`) and an optional Google Maps key (`HG_MAPS_KEY`) |
| `site/` | **The finished website: upload its contents to Hostinger.** Made by `build.py`; don't edit it by hand. |
| `site/places/*.jpg`, `site/bg-video.mp4`, `site/poster.jpg` | The 9 place photos, the hero video and its poster frame |
| `site/admin/` | The React admin dashboard, at `/admin/` on your site (built from `admin/`) |
| `admin/` | The React source of the admin dashboard (Vite) |
| `supabase/functions/hg/` | The backend: accounts, visitors, questions, saved places, enquiries, Gem Finder, map searches, traveller gems, season reminders (`reminders.js`), place photos (`placeinfo.js`) and the AI chat (`chat.js`). Express, running on Supabase Edge Functions (Deno). |
| `supabase/schema.sql` | The database tables, in schema `hg` (already created in Supabase) |
| `supabase/cron.sql` | The hourly season-reminder job (already scheduled in Supabase) |
| `tests/` | Automated tests for the backend, the site, the admin and the Claude version (see `tests/README.md`) |
| `vendor/`, `fonts/` | Self-hosted libraries and fonts (SIL Open Font License), so the site never waits on a CDN |
| `build.py` | Rebuilds `site/` |

## Put it online

### 1. The website on Hostinger (any plan)

1. In hPanel, open **File Manager** and go to `public_html`.
2. Upload the zip (`indias-hidden-gems-site.zip`) and **Extract** it there.
   - The zip holds the contents of `site/`, so `index.html` must sit directly in `public_html`, not in a subfolder.
3. Turn on **SSL** for your domain: hPanel → Security → SSL. Then switch on **Force HTTPS**.

The admin dashboard is then at `https://yourdomain.com/admin/`.

### 2. The backend on Supabase (already deployed)

The function `hg` is live at `https://liaqgyskuhnxmlvmrnrl.supabase.co/functions/v1/hg`. The site reads this address from `config.js`.

It gets its database connection from Supabase automatically (`SUPABASE_DB_URL`), so there is no database password to set. Its other settings are **secrets**: Supabase dashboard → Edge Functions → Secrets.

| Secret | Value | Needed for |
|---|---|---|
| `ANTHROPIC_API_KEY` | An API key from console.anthropic.com (API keys) | The AI consultant |
| `ADMIN_EMAILS` | Your email (for several, separate them with commas) | The admin dashboard |
| `BREVO_API_KEY` | Brevo → SMTP & API → API keys | Email codes, password reset, enquiry alerts, season reminders |
| `MAIL_FROM` | A sender verified in Brevo (defaults to the first `ADMIN_EMAILS` address) | Emails |
| `SITE_URL` | Your address, e.g. `https://yourdomain.com` | Links in emails, season reminders, and which site may use the backend |
| `ALLOWED_ORIGINS` | Other addresses of the same site, comma separated, e.g. `https://www.yourdomain.com` | Only if visitors can reach the site at a second address |

**`SITE_URL` must match your site exactly:** `https`, with or without `www`, and no `/` at the end. Only that site, and those in `ALLOWED_ORIGINS`, may use the backend. Until `SITE_URL` is set, any site may.

**Optional secrets:**
- `CHAT_MODEL`: default `claude-opus-5-5`. `claude-sonnet-5-5` or `claude-haiku-5-5` cost less per question.
- `CHAT_EFFORT`: default `low`.
- `REPORT_TZ`: the time zone for months and reports. Default `Asia/Kolkata`.
- `MAIL_FROM_NAME`: the sender's name on emails.

A new secret takes effect within a minute or so; there is nothing to restart.

**Check it:** open `https://liaqgyskuhnxmlvmrnrl.supabase.co/functions/v1/hg/v1/health?check=db`. It should say `"databaseReachable":true`.

**Season reminders:** Supabase Cron calls the function every hour (job `hg-season-reminders`, see `supabase/cron.sql`). It sends a secret token that the database keeps in `hg.app_settings`, so nobody else can start the run.

### Keep your keys safe

- **Replace any key that was pasted into a chat, email or file.** That includes the Supabase secret key (`sb_secret_…`) and the Brevo key.
  - Supabase: Project Settings → API Keys. Make a new secret key, then delete the old one.
  - Brevo: SMTP & API → API keys. Then update `BREVO_API_KEY` in the function's secrets.
- The site never needs a secret key. `config.js` holds only the backend's public address.
- Never commit keys to GitHub.

## Edit

**The site or the dashboard:**
1. Change `src/page.html` (the site) or `admin/src/` (the dashboard).
   - The FAQ answers are the `#faq` section of `src/page.html`. Its `application/ld+json` block must say the same thing.
2. Run `python3 build.py` (needs Node.js 18 or newer).
3. Upload the changed files from `site/` to `public_html`, or upload a new zip.

**The backend:**
1. Change `supabase/functions/hg/`.
2. Deploy it with the Supabase CLI, from the repository folder:

```bash
supabase functions deploy hg --project-ref liaqgyskuhnxmlvmrnrl --no-verify-jwt
```

`--no-verify-jwt` is needed because the function checks sign-in itself, with its own accounts.

**Before you push:** run the tests (`tests/README.md`), then commit and push to `main`.

## The AI consultant

The chat sends each question, with the conversation so far, to the function's `/chat` route. The function asks Claude through the official Anthropic SDK and streams the answer back word by word.

**Its brief:** quieter places in India only, with practical details (best months, getting there, permits, a budget in rupees), in under 250 words.

**Limits and safety:**
- Each IP address can ask 40 questions an hour.
- If Claude's safety filters decline a question, the server-side fallback retries it on another Claude model. Anything still declined gets a polite reply.
- Without `ANTHROPIC_API_KEY`, the chat says the consultant didn't answer. Everything else keeps working.

**Photos and maps.** When the consultant suggests places, it ends its answer with a small hidden list of them: name, state, coordinates and Wikipedia title. Under the answer, the page shows one tab per place, with:
- **a photo:** the site's own photo for the nine places in the Places gallery; otherwise a freely licensed photo from Wikimedia Commons, credited and linked;
- **a short description** from the site or Wikipedia;
- **a Google Map of the place**, with "Directions", "Open in Google Maps" and the Wikipedia article;
- **"Remind me in season"**, for the gallery places.

The function looks places up on Wikipedia (`/place-info`, cached for a day) and ignores anything outside India, so a wrong match never shows a wrong photo. Saved chats show the photos and maps again. The admin shows answers without the hidden list.

Every question costs a little on your Anthropic account, so set a monthly spend limit in the Anthropic Console.

## Find any place on the map

The **Map** section (after Gem Finder; also in the top menu and the footer) shows a Google Map.

- **Visitors can search any place:** a village, trek, temple or town. The search assumes India unless they name another country.
- **Quick picks** show the site's nine places.
- Each place gets **Directions**, **Open in Google Maps** and **Ask the consultant about it**, which starts a chat about that place.
- **It opens on Ajanta and the area around it** (Maharashtra), using the map you supplied.

**How the map works:**
- It uses Google's free map embed, so it works **without a Google key**.
- For the official Maps Embed API, which is also free, set `HG_MAPS_KEY` in `src/config.js` and rebuild.
  - Make the key in Google Cloud → APIs & Services, with "Maps Embed API" enabled.
  - Restrict it to your domain under "Website restrictions". It is visible in the page by design.
- Searches are saved, so the admin can show what people look for (Questions tab → "Searched on the map").

## Backend, database and admin dashboard

**The backend** is one Supabase Edge Function, `hg`, running an Express app. It has four routes:
- `/v1/*`: the API;
- `/chat`: the consultant;
- `/place-info`: photos;
- `/cron/reminders`: the hourly reminder run.

It keeps everything in a private schema, `hg`, in the Supabase Postgres database. Supabase's public keys can't reach that schema: it isn't exposed, and row level security is on.

The site and the backend are on different domains, so nothing uses cookies:
- the page keeps its sign-in token and an anonymous browser id in the browser's storage;
- it sends them with each request as headers.

**What it records:**

| What | Where | Notes |
|---|---|---|
| Accounts | `hg.users`, `hg.sessions` | Name, email, sign-up date, last sign-in, whether the email is confirmed. Passwords are stored only as scrypt hashes, sign-in tokens only as SHA-256 hashes. |
| Visitors and visits | `hg.visitors`, `hg.visits` | One anonymous id per browser. For each visit: time, country, device, browser, system, language and the referring page. The country comes from a Cloudflare header when present, otherwise the browser's time zone; there's never an exact location, and no IP is stored. Reloads within 30 minutes count as one visit. Bots are marked and left out of the numbers. |
| What they ask | `hg.chats`, `hg.chat_messages` | Every question to the AI consultant, with its answer. Visitors can reopen their own chats ("Your chats"). |
| Map searches | `hg.map_searches` | What people searched or picked on the map. |
| Places viewed and saved | `hg.place_events`, `hg.saved_places` | A view counts once a place card stays at least 60% on screen for 1.5 seconds. Saving (the heart on each card) needs an account. |
| Trip enquiries | `hg.enquiries` | From the form at the bottom of the site. The first admin gets an email for each new one. |
| Gem Finder | `hg.finder_runs` | Each use: the month, landscape, effort and budget picked, and the three places it suggested. |
| Traveller gems | `hg.gems`, `hg.gem_votes` | Places visitors share: place, state, why it's special, best months, a first name, and an optional email that's never shown. They appear on the site only after you approve them. "Want to go" marks: one per browser. The first admin gets an email for each new gem. |
| Season reminders | `hg.season_alerts` | Email, place, and when it was confirmed, stopped and last sent. Only a hash of the confirmation link is kept. |

**Accounts on the site.** The window opens after the loading animation. Visitors can also open it with Sign in at the top right, or with Save on a place.
- **After loading:** visitors who aren't signed in see the window once per visit. A new device shows Create account; one that has signed in before shows Sign in. "Continue without an account" closes it, so the site and the AI chat stay open to everyone.
- **Create account:** name, email and a password of at least 8 characters.
  - Brevo emails a **6-digit code (OTP)**, and the window asks for it ("Check your email"). The link in the same email works too.
  - Visitors can confirm later: the account menu shows a reminder that opens the code step, with "Send a new code".
- **Sign in** with email and password. Ten wrong tries in 15 minutes pause that email for a while.
- **Forgot password?** emails a 6-digit code and a link, both valid for one hour.
  - Visitors type the code with a new password ("Enter your code"), or open the link.
  - The answer is the same whether or not the email has an account.
  - Choosing a new password signs out every other device.
- **Codes are safe to type:** only a hash is stored, a new code replaces the old one, and after 5 wrong tries a code stops working.
- **Change password**, in the account menu, emails the same kind of code and link.
- Chats from before signing up stay with the new account.

**The admin dashboard** is at `https://yourdomain.com/admin/` (React). Sign in with an account whose email is in `ADMIN_EMAILS` and has been confirmed. It shows:
- **Overview:** visitors, visits in the last 24 hours, accounts, questions and map searches, saved places, new enquiries, visits per day, countries, devices, latest questions and most viewed places.
- **Visitors:** every browser, with location and device. Open one to see each visit, every question with its answer, and every place viewed or saved.
- **Accounts.**
- **Questions:** searchable, with the answers, plus what people search on the map.
- **Places:** with season reminders per place.
- **Enquiries:** mark each one new, contacted or closed.
- **Gem Finder:** how often it's used, the months, landscapes, effort and budgets people pick, the best matches it gave, and the latest runs.
- **Traveller gems:** approve, reject, take down or delete shared places. The tab shows how many are waiting.

## Gem Finder, traveller gems and season reminders

- **Gem Finder** (after Places) asks four questions: when, what landscape, how active, and the daily budget.
  - It ranks the places in the gallery by best months, landscape, effort and a rough budget.
  - It shows the top three with the reasons, "Plan it with the consultant" (which asks with the answers filled in) and "Remind me".
  - It works on the Claude version too.
- **Traveller gems** (after Travel well): visitors share a quiet place through "Share a hidden gem".
  - Once you approve it in the admin, it shows on the site with "Want to go" and "Ask about it".
  - At most 5 shares an hour from one connection.
- **Season reminders:** "Remind me" (the bell) appears on every place card, on Gem Finder matches and under the consultant's photos.
  - The visitor confirms by email, or straight away if they're signed in with that confirmed email.
  - Then the hourly job emails them once a year as the place's best months begin. The email has a link that plans the trip and a link that stops the reminders.
  - At most 5 confirmation emails a day go to one address.

If the backend is ever unreachable, the page keeps working without accounts, saving, the map search history or the enquiry form.

## The Claude version

The same page also runs on claude.ai: https://claude.ai/artifact/DQeCi7JuR84A7sQxmZxRUY (private until you share it from its Share menu).

- **It's the same file.** `src/page.html` notices when it runs inside Claude and switches over by itself. To update it, publish `src/page.html` again with the photos (`site/places/*.jpg`), `site/poster.jpg` and `site/bg-video.mp4` as files.
- **The AI consultant is Claude.** Each visitor's questions use their own Claude account; the first question asks them to allow it.
- **Accounts are Claude accounts.** There's no sign-up window, password or email code there. You, and anyone you give Contributor or Editor access, can save places and keep chats; they're private to each person. Visitors with view-only or public-link access can still read the site and chat with Claude, but can't save.
- **Not on the Claude version:** the enquiry form, visitor tracking, the map search, traveller gems, season reminders, embedded maps (the photo cards link to Google Maps instead) and the admin dashboard. Those need the Hostinger site. Gem Finder works there.

## What changed from the original

- **Structure.** The site was one fixed screen. It's now eleven sections, each with one job: hero, why it exists, places, Gem Finder, the map, how it works, when to go, the consultant, travel well, traveller gems, and questions. A floating nav bar steps aside while you scroll down and comes back when you scroll up; on phones it opens a full-screen menu.
- **Colours and type.** Warm paper (#F4F1EA) with near-black ink bands, and a marigold accent. Inter Tight for text, with Instrument Serif italic for accent words. Every text colour passes WCAG AA contrast (4.5:1).
- **The consultant shows places.** The static trip ideas were replaced by the consultant itself: every answer that suggests places now comes with photos, Google Maps and directions (see "The AI consultant").
- **A map for any place.** Visitors search any place in India on a Google Map (see "Find any place on the map").
- **Questions.** An FAQ on cost, accuracy, permits, seasons, the monsoon, accounts, season reminders, sharing a place, enquiries and data, with matching FAQPage structured data for search engines. Answers about accounts, reminders, sharing, enquiries and data are hidden on the Claude version, where they don't apply.
- **Motion.** See "Motion" below. Smooth scrolling uses Lenis, choreography uses GSAP ScrollTrigger.
- **Chat.** Stop, New chat and Try again, and markdown that's sanitised before it renders. Suggestion chips, place cards and calendar months all start a conversation.
- **Fixes.** One `<h1>` instead of two, real meta and Open Graph tags, a labelled textarea and send button, a skip link, a pause control for the video, `prefers-reduced-motion` support (static layout, video paused) and no horizontal scroll on phones.

## Motion (in the style of top Framer templates)

The design is original: it uses the kind of components and motion common to the best Framer templates, but no template's code, layout or art was copied.

- **Buttons.** Pill buttons fill from the bottom on hover, the label rolls up to a second copy, and the arrow circle turns. The main buttons lean toward the mouse.
- **Intro.** Words (Villages, Valleys, Coves, Trails, Hidden Gems) roll by while a counter runs to 100, then the curtain lifts onto the hero. It plays once per browser tab session.
- **Hero.** The headline rises out of a mask; the film opens from a rounded card to the full width as you scroll.
- **Marquee** of regions that turns with your scroll direction and speeds up with your scroll.
- **Statement.** Words light up as you read, and small photos open between them.
- **Places gallery.** On wide screens the section pins and the row of cards moves sideways as you scroll, with a counter and progress bar; the photos drift inside their frames. On phones you swipe the row.
- **How it works.** Three step cards stack on top of each other as you scroll.
- **Consultant.** The chat window rises and settles into place.
- **Travel well** is a bento grid; **Questions** are cards that open smoothly; the **footer** wordmark's letters rise.
- **Cursor label.** With a mouse, photos and icon buttons show a small label next to the pointer ("Plan this trip", "Save").
- **Reduced motion.** With reduced motion turned on (or if the animation library can't load), every section is simply visible, the places row scrolls sideways by itself, and the video is paused.

## Libraries

Site: gsap 3.12.5, lenis 1.1.13, marked 12.0.2, dompurify 3.1.6 (self-hosted in `vendor/`). Backend (Supabase Edge Function, Deno): express 4.22.3, pg 8.23.1, @anthropic-ai/sdk 1.6.0. Dashboard: react 19.3.1 and react-dom 19.3.1 (built with vite 8.3.6).

**Old setup:** the Node.js server is gone; the backend is the Supabase function. Firebase and Netlify are no longer used. The old `hidden_gems_places` table in Supabase isn't used by the site; it's kept as a backup until you ask for it to be deleted.
