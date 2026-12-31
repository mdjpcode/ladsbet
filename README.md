# Ladsbet 26/27 — Premier League Prediction League

Web app for the **Ladsbet 26/27** Premier League prediction league, imported directly from WK1–WK16 of the league spreadsheet.

## Key Features

- **Reset-only six-digit PINs** with salted scrypt hashes, shared login limits and session invalidation on reset.
- **Hidden picks until first kickoff:** Players submit their 10 scores and anytime goalscorers via club squad dropdowns; everyone else's picks stay hidden server-side until the gameweek locks.
- **Official scoring rules:**
  - `+2 pts` correct result (Home / Away / Draw)
  - `+3 pts` exact scoreline bonus (`5 pts` total)
  - `+1 pt` anytime goalscorer (own goals excluded)
  - **`0-0` + `NGS` (No Goal Scorer) = `6 pts`** when a match has no regular goalscorers
- **Imported 26/27 History:** WK1–WK14 spreadsheet totals and WK15 picks/results pre-loaded, with WK16 fixtures ready to go.
- **Admin Console:** Paste finished results from Gemini or Sheets, maintain club squads manually, create upcoming gameweeks, withdraw cards before lock, and issue replacement PINs.

---

## Free Hosting Setup on Google Cloud (GCP) — usage dependent

Uses **GCP Cloud Run (Always Free)** for the web app + **Neon** or **Supabase (Free Tier)** for PostgreSQL. Cloud Scheduler is optional for API-Football users.

### Step 1: Create a Free PostgreSQL Database (Neon or Supabase)
1. Sign up free at [neon.tech](https://neon.tech) (choose an **EU** region like `eu-central-1` or `eu-west-2`) or [supabase.com](https://supabase.com).
2. Create a project named `ladsbet` and copy your PostgreSQL connection string (`DATABASE_URL`, e.g. `postgresql://user:pass@ep-...neon.tech/neondb?sslmode=require`).

### Step 2: Deploy to GCP Cloud Run (Always Free Tier)
Use **`europe-west1` (Belgium)** or **`europe-west4` (Netherlands)** — both are right next to the UK and qualify for **Tier 1 Always Free** pricing (plus custom domain mapping if you ever add a domain).

#### Option A — Quickest: Deploy from Google Cloud Shell
Open [Cloud Shell](https://shell.cloud.google.com/) in your GCP project and run:

```bash
# 1. Select your GCP project & enable required APIs
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com

# 2. Clone the repo
git clone https://github.com/mdjpcode/ladsbet.git
cd ladsbet

# 3. Generate random secrets
SESSION_SECRET=$(openssl rand -hex 32)

# 4. Build & deploy to Cloud Run (scales to 0 when idle -> usage dependent)
gcloud run deploy ladsbet \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 512Mi \
  --cpu 1 \
  --set-env-vars "DATABASE_URL=YOUR_NEON_OR_SUPABASE_URL,SESSION_SECRET=$SESSION_SECRET,ADMIN_PLAYER_NAME=Player 01,ADMIN_PIN=YOUR_6_DIGIT_ADMIN_PIN"
```

#### Option B — Continuous Auto-Deploy from GitHub (Cloud Console)
1. Go to **Google Cloud Console -> Cloud Run -> Deploy container -> Service**.
2. Choose **Continuously deploy from a repository** and connect `mdjpcode/ladsbet` (`main` branch, **Dockerfile** build type).
3. Region: **`europe-west1` (Belgium)** (Tier 1 Always Free).
4. Authentication: **Allow public access**.
5. Billing / Scaling: **Request-based billing**, Minimum instances **`0`**, Maximum instances **`2`**, Memory **`512 MiB`**.
6. Under **Variables & Secrets**, add:
   - `DATABASE_URL` — your Neon or Supabase Postgres connection string
   - `SESSION_SECRET` — any random 32+ character string
   - `ADMIN_PLAYER_NAME` — `Player 01`
   - `ADMIN_PIN` — your chosen strong 6-digit Admin PIN
   - `API_FOOTBALL_KEY` — optional API-Football v3 key
   - `CRON_SECRET` — optional random secret for matchday polling
7. Click **Create**.

### Step 3: Keep Artifact Registry Under the 0.5 GB Free Tier
Every deploy stores a container image (~150 MB). Set a cleanup policy once so old images auto-delete and never incur storage fees:
1. In GCP Console, open **Artifact Registry -> `cloud-run-source-deploy` -> Edit repository -> Cleanup policies**.
2. Add a policy to **Keep most recent versions: `2`** (and delete older ones).
3. Optional peace of mind: set a **£1 monthly budget alert** under **Billing -> Budgets & alerts**.

### Manual results (default)

After lock, open Admin → Scores → Paste results from Gemini or Sheets. Copy the question into Gemini and paste back the reply or six spreadsheet columns without headers. Use home team, away team, FT, home goals, away goals and a comma-separated scorer list. Repeat names for each goal, use OG per own goal and - for 0-0. Check the preview against match reports before saving. No API key or scheduler is needed.

### Step 4: Schedule full-time results (optional)

Use one scheduler only. The job checks the database every 15 minutes during the configured window. It checks fixtures once in the day before the deadline and looks for results from 105 minutes after scheduled kick-off. Missing kick-offs fall back to the deadline or a locked week. Only confirmed finished matches (FT, AET, PEN) count. The admin can also import final results on demand or enter them manually.

GCP gives you **3 Always Free Cloud Scheduler jobs/month**. In Cloud Shell, replace `YOUR_CLOUD_RUN_URL` and `YOUR_CRON_SECRET`:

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

### Step 5: First-Time App Setup
1. Open your `https://ladsbet-....run.app` URL — the database tables and **WK1–WK16** seed automatically on first visit.
2. Sign in as **Player 01** using your `ADMIN_PIN`.
3. Check **Admin → Squads** and add missing players before opening predictions.
4. Issue each other player a replacement PIN in Admin. Share it privately when displayed. Existing PINs cannot be retrieved. To reset your own PIN, first appoint another trusted administrator.
5. Confirm outstanding results and import the next round. The original WK16 deadline has passed.

## Upgrade and operational checks

Back up the database and test restoration in staging before switching revisions. Avoid mixed old and new instances. First startup migrates tables, removes reversible PIN copies and removes the database signing secret when an external one is configured. Existing PIN hashes and names remain. Users must sign in again. Keep SESSION_SECRET stable and at least 32 characters. Remote PostgreSQL requires verified TLS. Supply a strong ADMIN_PIN for a new production install.

The public seed uses numbered aliases in original roster order. For a new private install set LEAGUE_PLAYERS_JSON to a JSON array of ten distinct names in that same order and ADMIN_PLAYER_NAME to the intended member. Existing databases ignore the bootstrap list. Never commit the mapping. Older Git history retains names. Review repository visibility and historical data separately.

Published rounds need ten fixtures, twenty distinct teams and a deadline. A revealed round stays locked. Withdrawing an entry before the deadline removes its points unless it is resubmitted. Weeks 1–14 are read only. Manual results take precedence over automatic sync. Run only one scheduler, monitor non-success responses and check fixture changes before kickoff. Reconcile delayed or disputed events manually.

Run npm ci, npm run lint, npm run build and npm test on Node 22. The integration test uses a disposable standalone server and PGlite. Verify the staging totals of 2,039 for WK1–14 before enabling imports.

---

## Alternative: Local Development

```bash
npm install
npm run dev
```

When `DATABASE_URL` is unset locally, the app automatically runs an embedded local PostgreSQL database in `./data/ladsbet-pg` and writes the initially generated 6-digit PINs to `./data/initial-pins.txt` (gitignored).


The GitHub check runs the same lifecycle against a disposable PostgreSQL 16 service. Use /api/health for liveness and /api/ready for database readiness. The latter can trigger initialisation. Allow time for the first import and check for 503 responses before routing traffic.
