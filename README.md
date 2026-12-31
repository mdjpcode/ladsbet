# Ladsbet 26/27 — Premier League Prediction League

Web app for the **Ladsbet 26/27** Premier League prediction league, imported directly from WK1–WK18 of the league spreadsheet and powered by **Gemini** for populating fixtures, club squads, and match results/goalscorers — no paid sports data API required.

## Key Features

- **Non-guessable 6-digit PIN login** per player (`scrypt`-hashed for login + AES-256-GCM encrypted at rest so Admins can view/copy all 10 PINs anytime).
- **Hidden picks until first kickoff:** Players submit their 10 scores and anytime goalscorers via club squad dropdowns (with a custom-player fallback for new signings/debutants); everyone else's picks stay hidden server-side until the gameweek locks.
- **Official scoring rules:**
  - `+2 pts` correct result (Home / Away / Draw)
  - `+3 pts` exact scoreline bonus (`5 pts` total)
  - `+1 pt` anytime goalscorer (own goals excluded)
  - **`0-0` + `NGS` (No Goal Scorer) = `6 pts`** when a match has no regular goalscorers
- **Imported 26/27 History:** WK1–WK14 spreadsheet totals and WK15–WK18 live picks/results pre-loaded with kickoff timestamps and own goals separated, plus WK19 open for predictions (kickoff 01/01/2027 20:00).
- **Gemini-Powered Admin Console (Draft → Review → Save):**
  - **Fixtures:** Fetch upcoming gameweeks via Gemini Google Search Grounding (`gemini-helium`), or paste BBC Sport / Premier League text / screenshots to pre-fill the fixture list and deadline before saving.
  - **Results & Scorers:** Fetch verified scores and regular goalscorers (with own goals separated and excluded) into an editable draft with source citations; manual admin edits are protected from automated cron overwrites.
  - **Squads:** Refresh individual clubs with an `+ Added / - Removed` preview diff (Merge or Replace), or run a batched refresh across all 20 clubs without timeouts.
  - **Overrides & PINs:** Unlock submitted cards before kickoff, enter/fix any player's card as Admin, and view/rotate 6-digit player PINs.

---

## Gemini API Setup

1. Create an API key in [Google AI Studio](https://aistudio.google.com/apikey) and set `GEMINI_API_KEY`.
2. By default the app uses `GEMINI_MODEL=gemini-helium` (override anytime via environment variable).
3. **Free vs Paid Tier notes:**
   - **Paste Text / Screenshot parsing** works on the **Free Tier** with zero search grounding needed.
   - **Web Search Grounding** (one-click "Fetch (Web)" buttons & automated `/api/cron/sync`) requires a Paid Tier Gemini API key, which includes **5,000 free Google Search queries/month** — plenty to keep a 10-player league effectively £0/month.

---

## Free Hosting Setup on Google Cloud (GCP) — £0/month

Uses **GCP Cloud Run (Always Free)** for the web app + **Neon** or **Supabase (Free Tier)** for PostgreSQL + **GCP Cloud Scheduler (Always Free)** for hourly post-match score sync.

### Step 1: Create a Free PostgreSQL Database (Neon or Supabase)
1. Sign up free at [neon.tech](https://neon.tech) (choose an **EU** region like `eu-central-1` or `eu-west-2`) or [supabase.com](https://supabase.com).
2. Create a project named `ladsbet` and copy your PostgreSQL connection string (`DATABASE_URL`, e.g. `postgresql://user:pass@ep-...neon.tech/neondb?sslmode=require`).

### Step 2: Deploy to GCP Cloud Run (Always Free Tier)
Use **`europe-west1` (Belgium)** or **`europe-west4` (Netherlands)** — both are right next to the UK and qualify for **Tier 1 Always Free** pricing.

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
CRON_SECRET=$(openssl rand -hex 24)
echo "Save your CRON_SECRET for Step 4: $CRON_SECRET"

# 4. Build & deploy to Cloud Run (scales to 0 when idle -> £0/month)
gcloud run deploy ladsbet \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 512Mi \
  --cpu 1 \
  --set-env-vars "DATABASE_URL=YOUR_NEON_OR_SUPABASE_URL,SESSION_SECRET=$SESSION_SECRET,ADMIN_PLAYER_NAME=Michael Power,ADMIN_PIN=YOUR_6_DIGIT_ADMIN_PIN,GEMINI_API_KEY=YOUR_GEMINI_API_KEY,GEMINI_MODEL=gemini-helium,CRON_SECRET=$CRON_SECRET"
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
   - `ADMIN_PLAYER_NAME` — `Michael Power`
   - `ADMIN_PIN` — your chosen strong 6-digit Admin PIN
   - `GEMINI_API_KEY` — your Google AI Studio Gemini API key
   - `GEMINI_MODEL` — `gemini-helium` (optional, default)
   - `CRON_SECRET` — any random string for post-match polling (required for `/api/cron/sync`)
7. Click **Create**.

### Step 3: Keep Artifact Registry Under the 0.5 GB Free Tier
Every deploy stores a container image (~150 MB). Set a cleanup policy once so old images auto-delete and never incur storage fees:
1. In GCP Console, open **Artifact Registry -> `cloud-run-source-deploy` -> Edit repository -> Cleanup policies**.
2. Add a policy to **Keep most recent versions: `2`** (and delete older ones).
3. Optional peace of mind: set a **£1 monthly budget alert** under **Billing -> Budgets & alerts**.

### Step 4: Enable Free Post-Match Score Polling (Cloud Scheduler)
GCP gives you **3 Always Free Cloud Scheduler jobs/month**. `/api/cron/sync` only calls Gemini for unfinished fixtures that are at least 95 minutes past kickoff and have not been manually overridden. In Cloud Shell, replace `YOUR_CLOUD_RUN_URL` and `YOUR_CRON_SECRET`:

```bash
gcloud scheduler jobs create http ladsbet-sync-scores \
  --location europe-west1 \
  --schedule "0 14-23 * * 5,6,0,1" \
  --time-zone "Europe/London" \
  --uri "YOUR_CLOUD_RUN_URL/api/cron/sync" \
  --http-method GET \
  --headers "Authorization=Bearer YOUR_CRON_SECRET"
```

*(Alternatively, use the included `.github/workflows/sync-scores.yml` workflow with `LADSBET_APP_URL` and `CRON_SECRET` in GitHub Secrets.)*

### Step 5: First-Time App Setup
1. Open your `https://ladsbet-....run.app` URL — the database tables and **WK1–WK18** seed automatically on first visit.
2. Sign in as **Michael Power** using your `ADMIN_PIN`.
3. Open **Admin -> Squads** and use **Refresh All 20 Clubs (Gemini)** (in `Replace` mode once to clean up the initial spreadsheet seed) or refresh individual clubs with preview diffs.
4. Open **Admin -> Players & PINs** to see all 10 generated PINs and use **Copy DM** to WhatsApp each lad theirs.

---

## Alternative: Local Development

```bash
npm install
npm run dev
```

When `DATABASE_URL` is unset locally, the app automatically runs an embedded local PostgreSQL database in `./data/ladsbet-pg` and writes the initially generated 6-digit PINs to `./data/initial-pins.txt` (gitignored).
