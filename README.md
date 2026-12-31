# Ladsbet 26/27 — Premier League Prediction League

Web app for the **Ladsbet 26/27** Premier League prediction league, imported directly from WK1–WK16 of the league spreadsheet.

## Review before deploying

**Open [GEMINI.md](GEMINI.md) for the pre-deployment review.** The four drafts build on each other. Use the [full comparison with main](https://github.com/mdjpcode/ladsbet/compare/main...admin/paste-results) to see them together.

Give Gemini access to the `admin/paste-results` branch and send this request.

> Read GEMINI.md and review the whole candidate against main. Reproduce the scorer-name case, run the available tests and report blockers with evidence. State what you could not verify. Give me a release recommendation without changing code, merging or deploying.

At handover on 31 December 2026, the standard checks passed. **Hold deployment** until the scorer-name example in GEMINI.md earns the correct six points and the staging checks below pass.

## Weekly results

**No API key is needed.** Run the league from Admin. Enter ten fixtures and the first kick-off deadline under **New week**. Check **Squads** for missing players. Keep the deadline current if kick-offs move.

1. After the round locks, select the gameweek in **Admin → Scores**. Open **Paste results from Gemini or Sheets**.
2. Choose **Copy question for Gemini**. Paste it into Gemini yourself. The request contains the season, week, outstanding fixtures and formatting instructions. Ladsbet has no direct connection to Gemini or Sheets.
3. Paste the reply, or copy six tab-separated columns from Sheets with no header. Use the exact team names and `FT`. Leave unfinished or uncertain games out. You can return later for the rest.
4. Click **Preview in score table**. Check the score and player identities against a match report. Correct the names to match the squad labels where needed. The app checks formatting and goal counts but cannot verify the facts.
5. **Save** the week, reload and check the points. Manually correct an existing result in the table. Mark the week complete once every fixture has a final result.

The columns are home team, away team, status, home goals, away goals and scorers. These are **invented examples** for a fresh week 16 test.

```text
Brentford | Newcastle | FT | 1 | 0 | Ajer
Bournemouth | Coventry | FT | 0 | 0 | -
Leeds | Fulham | FT | 2 | 1 | Calvert-Lewin, Calvert-Lewin, OG
```

Repeat the name for every goal. Use `OG` for each own goal and `-` for a goalless draw. The preview removes own goals from the scorer list. A blank scorer list on a non-zero result means **all goals were own goals**. Leave results pending if you do not know the scorers.

## Before deployment

- [ ] Review the cumulative diff and confirm the final commit passed [League checks](.github/workflows/check.yml) including PostgreSQL. Check for automatic deployment triggers before merging any draft.
- [ ] For an upgrade, back up the database and practise restoring it in isolation. Use a staging copy first. Startup migrates tables, clears reversible PIN copies and removes the stored signing secret when an external one is configured. Keep the old revision and matching backup available for recovery. Avoid mixed versions.
- [ ] Configure a persistent `DATABASE_URL` with verified TLS for remote connections and a stable `SESSION_SECRET` of at least 32 characters. A new production database also needs a strong six-digit `ADMIN_PIN`. Never paste secrets or private player details into a review.
- [ ] Check `/api/health` and `/api/ready` in staging. Readiness can initialise the database. Confirm sign-in, a second trusted admin for PIN recovery, private picks, saved results and the 2,039-point league total for weeks 1–14.
- [ ] Reconcile the spreadsheet before opening the next week. The seed has nine results for week 15 and fixtures for week 16. The original week 16 deadline has passed. Check each squad, fixture and deadline against the current league.
- [ ] For the manual workflow, leave `API_FOOTBALL_KEY` and `CRON_SECRET` unset. Skip Cloud Scheduler and leave the GitHub Actions secret `LADSBET_APP_URL` unset. The optional scheduled workflow exits without calling the app when the URL is absent.

## League rules and administration

- Players use six-digit PINs. Admins can issue a new PIN but cannot retrieve an existing one. A reset ends the old session.
- Players submit ten scores and select a scorer per fixture. Other players’ picks stay private until the gameweek locks.
- **Scoring per match**
  - `+2 pts` correct result (Home / Away / Draw)
  - `+3 pts` exact scoreline bonus (`5 pts` total)
  - `+1 pt` anytime goalscorer (own goals excluded)
  - **`0-0` + `NGS` (No Goal Scorer) = `6 pts`** when a match has no regular goalscorers
- The seed contains spreadsheet totals for weeks 1–14, week 15 picks and results, and week 16 fixtures.
- Admins manage fixtures, squads, results and PINs. They can withdraw a card before lock. The player must then resubmit it.

---

<details>
<summary>Owner only — Google Cloud deployment and optional automation</summary>

## Hosting on Google Cloud

Use Cloud Run and a persistent PostgreSQL database. Check costs and usage limits with your providers. The following steps are for the owner after review. Skip them during a code review.

### Step 1 — Set up PostgreSQL

Create a database on [Neon](https://neon.tech), [Supabase](https://supabase.com) or another PostgreSQL host. Store its connection string privately as `DATABASE_URL`.

### Step 2 — Deploy the reviewed revision

#### Option A — Cloud Shell

Use this example for a fresh manual installation only. Set the private variables before running it and replace all placeholders. For upgrades preserve the existing service configuration. Generate the signing secret once on first installation and store it securely. Reuse it for upgrades.

```bash
set -eu
# 1. Select your GCP project and enable required APIs
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com

# 2. Clone the repo and select the approved commit
git clone https://github.com/mdjpcode/ladsbet.git
cd ladsbet
git checkout --detach YOUR_REVIEWED_COMMIT_SHA || exit 1

# 3. Supply DATABASE_URL, SESSION_SECRET and ADMIN_PIN privately in this environment.
# Use the correct administrator name for a custom roster.

: "${DATABASE_URL:?Missing database URL}" "${SESSION_SECRET:?Missing session secret}" "${ADMIN_PIN:?Missing initial PIN}"
# 4. Build & deploy to Cloud Run (scales to 0 when idle -> usage dependent)
gcloud run deploy ladsbet \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 512Mi \
  --cpu 1 \
  --set-env-vars "DATABASE_URL=$DATABASE_URL,SESSION_SECRET=$SESSION_SECRET,ADMIN_PLAYER_NAME=Player 01,ADMIN_PIN=$ADMIN_PIN"
```

#### Option B — Continuous deployment from GitHub

Use this option only if every merge to main should trigger a release.

1. Go to **Google Cloud Console -> Cloud Run -> Deploy container -> Service**.
2. Choose **Continuously deploy from a repository** and connect `mdjpcode/ladsbet` (`main` branch, **Dockerfile** build type).
3. Region: **`europe-west1` (Belgium)**.
4. Choose **Allow public access** for the web sign-in page.
5. Use request-based billing, 0–2 instances and 512 MiB of memory.
6. Configure **Variables & Secrets** with the values below.
   - `DATABASE_URL` — your Neon or Supabase Postgres connection string
   - `SESSION_SECRET` — any random 32+ character string
   - `ADMIN_PLAYER_NAME` — `Player 01`
   - `ADMIN_PIN` — your chosen strong 6-digit Admin PIN
   - `API_FOOTBALL_KEY` — optional API-Football v3 key
   - `CRON_SECRET` — optional random secret for matchday polling
7. Click **Create**.

### Step 3 — Check running costs

Review build artefact retention, scaling limits and billing alerts in your project.

### Step 4 — Optional API-Football setup

**Skip this step for Gemini or Sheets.** Automatic imports require `API_FOOTBALL_KEY` and a separate `CRON_SECRET` configured on the service.

Use one scheduler only. The job checks the database every 15 minutes during the configured window. It checks fixtures once in the day before the deadline and looks for results from 105 minutes after scheduled kick-off. Missing kick-offs fall back to the deadline or a locked week. Only confirmed finished matches (FT, AET, PEN) count. The admin can also import final results on demand or enter them manually.

If using Cloud Scheduler, enable its API and replace `YOUR_CLOUD_RUN_URL` and `YOUR_CRON_SECRET`:

```bash
gcloud scheduler jobs create http ladsbet-sync-scores \
  --location europe-west1 \
  --schedule "*/15 11-23 * * *" \
  --time-zone "Europe/London" \
  --uri "YOUR_CLOUD_RUN_URL/api/cron/sync" \
  --http-method GET \
  --headers "Authorization=Bearer YOUR_CRON_SECRET"
```

*(Alternatively, you can use the included `.github/workflows/sync-scores.yml` workflow with `LADSBET_APP_URL` and `CRON_SECRET` in GitHub Secrets.)*

### Step 5 — First-time app setup

1. Open your `https://ladsbet-....run.app` URL — the database tables and **WK1–WK16** seed automatically on first visit.
2. Sign in as the configured administrator (default **Player 01**) using your `ADMIN_PIN`.
3. Check **Admin → Squads** and add missing players before opening predictions.
4. Issue each other player a replacement PIN in Admin. Share it privately when displayed. Existing PINs cannot be retrieved. To reset your own PIN, first appoint another trusted administrator.
5. Confirm outstanding results and enter the next round. The original WK16 deadline has passed.

</details>

## Existing data

The public seed uses numbered aliases in original roster order. For a new private install set LEAGUE_PLAYERS_JSON to a JSON array of ten distinct names in that same order and ADMIN_PLAYER_NAME to the intended member. Existing databases ignore the bootstrap list. Never commit the mapping. Older Git history retains names. Review repository visibility and historical data separately.

Published rounds need ten fixtures, twenty distinct teams and a deadline. A revealed round stays locked. Withdrawing an entry before the deadline removes its points unless it is resubmitted. Weeks 1–14 are read only. Manual results take precedence over automatic sync. Check fixture changes before kick-off. Reconcile delayed or disputed events manually.

Use Node 22. The [review instructions](GEMINI.md) include the test sequence and expected results.

---

## Local development

```bash
npm ci
npm run dev
```

When `DATABASE_URL` is unset locally, the app automatically runs an embedded local PostgreSQL database in `./data/ladsbet-pg` and writes the initially generated 6-digit PINs to `./data/initial-pins.txt` (gitignored).
