# Ladsbet | Review before deployment

The owner wants a small, private Premier League prediction league. The admin uses Gemini or Google Sheets manually after matches finish. Keep one Next.js app and one database. No Google account connection, paid feed, live scores or extra service is needed for this workflow.

## Start here

> Review the complete Ladsbet candidate against main. Verify the branch and commit, read the actual diff, reproduce the scoring example below and run the checks you can. Report blockers first, with file and line, impact, reproduction and smallest recommended fix. Separate failed checks from untested ones. Finish with a release recommendation. Review only. Do not edit, merge, deploy or connect to production.

At handover on 31 December 2026, `admin/paste-results` contains all four draft pull requests. [Compare the full change](https://github.com/mdjpcode/ladsbet/compare/main...admin/paste-results). The **Files changed** view on #4 alone covers just the last layer. The original base was `9aa04d3` and the last application change was `13763ea`. Later documentation commits are expected.

To get a fresh copy, use `git clone --branch admin/paste-results https://github.com/mdjpcode/ladsbet.git` and then `cd ladsbet`. With both branches available, run the following read-only checks. Use the full SHA in the report. If the base has moved, identify any changes to review again.

```sh
git branch --show-current
git rev-parse HEAD origin/main origin/admin/paste-results
git log --oneline origin/main..origin/admin/paste-results
git diff --stat origin/main...origin/admin/paste-results
git diff origin/main...origin/admin/paste-results
```

Run tests only from the candidate checkout. If the checkout is on main, open the [candidate branch](https://github.com/mdjpcode/ladsbet/tree/admin/paste-results) first. With a ZIP or partial repository, state what is missing and use the comparison link if available. Do not claim to have reviewed code you cannot access. Read [AGENTS.md](AGENTS.md) for this project's Next.js guidance.

## What changed

| Draft | Main changes | Where to check |
| --- | --- | --- |
| [#1](https://github.com/mdjpcode/ladsbet/pull/1) | Atomic submissions and edits, deadline enforcement, private picks, historical points, PIN resets, session invalidation and CI | `src/app/api/gameweeks/`, `src/app/api/admin/pins/`, `src/lib/{db,auth,league-data,scoring}.ts`, `tests/league.mjs` |
| [#2](https://github.com/mdjpcode/ladsbet/pull/2) | Apple-inspired responsive web UI, mobile tabs, matchday progress, light and dark themes | `src/app/globals.css`, `src/components/{LadsbetApp,GameweekView,Sports,StandingsView}.tsx` |
| [#3](https://github.com/mdjpcode/ladsbet/pull/3) | Final results only. Optional provider ignores in-progress scores and protects manual results | `src/lib/api-football.ts`, `src/app/api/cron/sync/route.ts`, `tests/football-stub.mjs` |
| [#4](https://github.com/mdjpcode/ladsbet/pull/4) | Copy a fixture question, paste results, review locally, save through the existing admin route. Hide provider buttons without a key | `src/components/{PasteResults,AdminView}.tsx`, `src/lib/paste-results.ts`, `tests/paste.test.mjs` |

## First check — scorer names

The Gemini question asks for full names. The seeded N Forest squad includes `Gibbs-White`. The following **synthetic** week 16 example returned **5 instead of 6** at `13763ea`. Run it separately from the passing test suite. No database or internet access is required.

```sh
node --experimental-strip-types --input-type=module <<'JS'
import assert from "node:assert/strict";
import { parseResults } from "./src/lib/paste-results.ts";
import { scorePrediction } from "./src/lib/scoring.ts";
const fixture = { id: 7, homeTeam: "N Forest", awayTeam: "Everton" };
const [result] = Object.values(parseResults("N Forest | Everton | FT | 1 | 0 | Morgan Gibbs-White", [fixture]));
const points = scorePrediction({
  predictedScore: "1-0", predictedScorer: "Gibbs-White",
  actualScore: result.score, actualScorers: [result.scorers]
}).points;
assert.equal(points, 6, "Exact score and correct scorer should earn six points");
JS
```

Trace hyphen normalisation and surname matching in `didScorerHit`. Check that a correction would distinguish unrelated names and preserve player ID matching. As a control, replace `Morgan Gibbs-White` with `Gibbs-White` in the example. That returned six points. Until resolved, verify the identity and use the exact squad label in the preview. Do not change historical overrides.

## Verify the whole app

Use a clean disposable checkout, Node 22 as in [League checks](.github/workflows/check.yml), no real credentials and no production database. Do not share PINs, tokens, private player lists or database URLs in reports.

```sh
npm ci
npm run lint -- --max-warnings=0
npm run build
npm test
```

Build first because the lifecycle test starts the standalone build. The local test uses a temporary PGlite database and a simulated football feed. The [last app run at handover](https://github.com/mdjpcode/ladsbet/actions/runs/52976630985) passed both database paths, including 3,888 scoring combinations and the league lifecycle. A separate mobile Chromium check exercised paste, preview, save and reload without a provider key. Check the **PostgreSQL transaction path** step in GitHub Actions for the same revision. CI is separate from staging and the scorer example above.

| Check | Expected behaviour |
| --- | --- |
| Cards and privacy | Ten different fixtures per card. Duplicate or concurrent submissions leave one complete card. Other players' picks stay hidden until lock, including from the admin. A withdrawn card must be resubmitted before kick-off. |
| No-key admin flow | Follow [the walkthrough](README.md#weekly-results). Try a partial round, a duplicate, an incorrect home team and an HT row. Preview must leave the database unchanged. Save and reload. Saved fixtures stay out of the copied question. Replaying their rows must be rejected. Check a stale edit in a second tab. |
| Points | Correct outcome +2, exact score another +3, scorer +1. A 0-0 pick with no goal scorer (NGS) earns 6 for 0-0 and 1 for a 1-0 own goal. Unknown scorers must never be treated as confirmed own goals. Check manual edits separately because a blank list can currently award NGS. |
| History and access | Weeks 1–14 are read-only and total 2,039 across the league. Weeks 15 onward use calculated results. Confirm a PIN reset revokes the old session and ordinary players cannot perform admin actions. |
| Mobile | Check narrow screens, Safari, dark mode, clipboard fallback and keyboard navigation. Switch tabs with a draft and change weeks. Confirm no picks move between weeks. |
| Simplicity | Check the repeated session read on startup in `LadsbetApp` and minute refreshes in `GameweekView` and `StandingsView`. These read Ladsbet data. Treat reductions as optional unless they affect correctness or cost materially. |

## Release decision

Report **hold** for unresolved scoring, access or data-loss problems. List unverified staging checks separately. The owner should confirm the [release checklist](README.md#before-deployment), including a tested restore, before deploying. All four drafts depend on each other in order. Verify the final candidate against main after any merges or rebases. Check whether a main-branch push triggers deployment before merging anything.
