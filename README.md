# Ladsbet 26/27 — Premier League Prediction League

Web app for the **Ladsbet 26/27** Premier League prediction league, imported directly from WK1–WK16 of the league spreadsheet.

## Key Features

- **Non-guessable 6-digit PIN login** per player (`scrypt`-hashed + rate-limited) with Admin PIN regeneration & WhatsApp copy links.
- **Hidden picks until first kickoff:** Players submit their 10 scores and anytime goalscorers via club squad dropdowns; everyone else's picks stay hidden until the gameweek locks.
- **Official scoring rules:**
  - `+2 pts` correct result (Home / Away / Draw)
  - `+3 pts` exact scoreline bonus (`5 pts` total)
  - `+1 pt` anytime goalscorer (own goals excluded)
  - **`0-0` + `NGS` (No Goal Scorer) = `6 pts`** when a match has no regular goalscorers
- **Imported 26/27 History:** WK1–WK14 manual totals and WK15 live picks/results pre-loaded, with WK16 fixtures ready to go.
- **Admin Console:** Sync live/final scores from API-Football, refresh all 20 Premier League squads for the scorer dropdowns (plus manual player add/remove), create upcoming gameweeks, override locked cards, and rotate player PINs.

---

## Free Hosting Setup (£0/month)

### 1. Deploy to Vercel + Free Postgres (Neon or Supabase)
1. Push this repo to GitHub (`mdjpcode/ladsbet`).
2. Import the repo at [vercel.com/new](https://vercel.com/new).
3. In Vercel Project Settings -> **Storage**, add a free **Neon** or **Supabase** PostgreSQL database (this automatically injects `DATABASE_URL`).
4. In Vercel Project Settings -> **Environment Variables**, set:
   - `SESSION_SECRET` — any random 32+ char string (`openssl rand -hex 32`)
   - `ADMIN_PLAYER_NAME` — your name from the league (e.g. `Michael Power`, `Martin Shipp`, etc.)
   - `ADMIN_PIN` — a strong 6-digit PIN you'll use to sign in as Admin on first deploy
   - `API_FOOTBALL_KEY` — your API-Football v3 key (for live score sync & Refresh Squads)
   - `CRON_SECRET` — any random secret string for automated polling
5. Redeploy! The database schema and **WK1–WK16** season data seed automatically on first request.
6. Sign in with your Admin player + `ADMIN_PIN`, open **Admin -> Players & PINs**, click **Regenerate All 10 PINs**, and DM each lad their private PIN.

### 2. Free 15-Minute Matchday Score Polling (GitHub Actions)
In your GitHub repo -> **Settings -> Secrets and variables -> Actions**, add:
- `LADSBET_APP_URL` — your Vercel URL (e.g. `https://ladsbet.vercel.app`)
- `CRON_SECRET` — the exact same secret you set in Vercel

The included `.github/workflows/sync-scores.yml` workflow will automatically poll `/api/cron/sync` every 15 minutes during Premier League matchdays at £0 cost.

---

## Local Development

```bash
npm install
npm run dev
```

When `DATABASE_URL` is unset locally, the app automatically runs an embedded local PostgreSQL database in `./data/ladsbet-pg` and writes the initially generated 6-digit PINs to `./data/initial-pins.txt` (gitignored).
