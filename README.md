# LifeLamp

Smart, AI-built knowledge companion for Pi Network: theory-backed lessons, a six-role companion chat,
same-country goods & help matching, and a lifetime development plan. **See `CLAUDE.md` for the full spec.**

Monorepo: `server/` (Node 20+ · Express · Supabase · Gemini · Pi U2A) · `client/` (React 18 · Vite · Tailwind ·
TanStack Query · react-i18next) · `supabase/` (SQL migrations + seeds).

## Build status

| Milestone                                       | Status  |
| ----------------------------------------------- | ------- |
| M0 Scaffold, schema, seeds                      | ✅ done |
| M1 Landing, Pi auth, onboarding, categories     | ✅ done |
| M2 Companion chat, reminders, privacy screen    | ✅ done |
| M3 Knowledge feed, review queue, pre-generation | ✅ done |
| M4 Pi payments & points wallet, weekly billing  | ✅ done |
| M5 Life flowchart & weekly reflection           | ✅ done |
| M6 Goods & help matching                        | ✅ done |
| M7 Admin panel & hardening                      | ✅      |
| M8 Deploy (see `DEPLOY.md`)                     | started |

## Setup

1. **Install** (Node 20+): `npm install`
2. **Database**: create a Supabase project, then build one SQL file and run it in the Supabase SQL editor:
   ```bash
   npm run db:bundle        # → supabase/dist/setup.sql (all migrations + seeds, idempotent)
   ```
   Create a private Storage bucket named `intent-photos` (used from M6).
3. **Env files**:
   ```bash
   cp server/.env.example server/.env   # fill SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET (32+ chars)
   cp client/.env.example client/.env
   ```
   Gemini and Pi keys are optional in development (needed from M2/M4) and required in production.
4. **Run**: `npm run dev` → API on http://localhost:8080, app on http://localhost:5173

### Signing in during development

Pi sign-in works only inside the Pi Browser (or the Pi sandbox). With `NODE_ENV=development` and
`PI_SANDBOX=true` (server) and `VITE_PI_SANDBOX=true` (client), the landing page shows a **Developer sign-in**
panel that uses a mock Pi user via `POST /api/auth/dev`. That route and panel do not exist in production builds.

To make yourself super admin, put your `pi_uid` in `ADMIN_PI_UIDS` (dev users have uid `dev-<username>`).

**Content studio** (`/admin/studio`): bulk-generate draft articles with a progress bar and cost, chat with Gemini to plan new categories and topics, and paste/import lists. Give someone article-review access for chosen categories in Article review → Reviewers (they must sign in with Pi once first). Run `supabase/migrations/0011_content_studio.sql` first.

## Scripts

| Command                                  | What it does                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run dev`                            | server + client with reload                                                                    |
| `npm test`                               | server (API + SQL on in-memory Postgres via PGlite) and client tests                           |
| `npm run lint`                           | ESLint                                                                                         |
| `npm run db:bundle`                      | bundle migrations + seeds into `supabase/dist/setup.sql`                                       |
| `npm run i18n:check -w client`           | translation coverage + placeholder check                                                       |
| `npm run i18n:translate -w client`       | machine-translate missing UI strings (uses the server Gemini key; never overwrites)            |
| `npm run eval:prompts`                   | prompt regression: 21 saved chat cases against the real Gemini API (manual, costs a few calls) |
| `npm run db:explain -w server`           | query plan check on bulk test data (no real database)                                          |
| `npm run i18n:translate -w client`       | machine-translate missing UI strings with Gemini (uses `server/.env`)                          |
| `node scripts/generateCountriesSeed.mjs` | regenerate the all-countries seed                                                              |

## Before launch (from CLAUDE.md)

- Verify every helpline number (`helplines.verified_at` is null for all seeded rows).
- Native-speaker review of `si`/`ta` UI strings; run `i18n:translate` for the other 17 languages.
- Confirm the `pi://` deep link used in the "Open in Pi Browser" panel against current Pi docs.
