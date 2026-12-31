import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { parseScore, normalizePlayerName } from "@/lib/scoring";
import { canonicalTeamName, DEFAULT_SEASON, formatSeasonLabel } from "@/lib/teams";

export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-helium";

export interface GroundingSource {
  title: string;
  url: string;
}

export interface GeminiImageInput {
  mimeType: string;
  base64Data: string;
}

export interface GeminiFixtureDraft {
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string | null;
}

export interface GeminiResultDraft {
  fixtureId: number;
  homeTeam: string;
  awayTeam: string;
  actualScore: string;
  regularScorers: string[];
  ownGoals: string[];
  status: "NS" | "LIVE" | "HT" | "FT" | "PST";
  kickoffAt: string | null;
  notes?: string;
}

export interface GeminiSquadPlayerDraft {
  name: string;
  position: "Goalkeeper" | "Defender" | "Midfielder" | "Attacker" | null;
  shirtNumber: number | null;
}

export interface SquadDiffSummary {
  added: string[];
  removed: string[];
  kept: number;
}

const FixturesResponseSchema = z.object({
  fixtures: z.array(
    z.object({
      homeTeam: z.string(),
      awayTeam: z.string(),
      kickoffAt: z.string().nullable().optional(),
    })
  ),
  notes: z.string().optional(),
});

const ResultsResponseSchema = z.object({
  results: z.array(
    z.object({
      homeTeam: z.string(),
      awayTeam: z.string(),
      status: z.enum(["NS", "LIVE", "HT", "FT", "PST"]),
      homeGoals: z.number().int().min(0).max(20).nullable().optional(),
      awayGoals: z.number().int().min(0).max(20).nullable().optional(),
      regularScorers: z.array(z.string()).default([]),
      ownGoals: z.array(z.string()).default([]),
      kickoffAt: z.string().nullable().optional(),
      notes: z.string().optional(),
    })
  ),
});

const SquadResponseSchema = z.object({
  players: z.array(
    z.object({
      name: z.string(),
      position: z.enum(["Goalkeeper", "Defender", "Midfielder", "Attacker"]).nullable().optional(),
      shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
    })
  ),
});

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add a Gemini API key from Google AI Studio to your environment variables."
    );
  }
  return new GoogleGenAI({ apiKey });
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function extractGroundingMetadata(response: GenerateContentResponse): {
  sources: GroundingSource[];
  searchQueries: string[];
} {
  const meta = response.candidates?.[0]?.groundingMetadata;
  const seenUrls = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of meta?.groundingChunks || []) {
    const uri = chunk.web?.uri?.trim();
    if (!uri || seenUrls.has(uri)) continue;
    seenUrls.add(uri);
    sources.push({
      title: chunk.web?.title?.trim() || uri,
      url: uri,
    });
  }

  const searchQueries = (meta?.webSearchQueries || []).filter(Boolean);
  return { sources, searchQueries };
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Gemini returned an empty response.");
  }

  // Strip optional markdown code fences
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Try slicing from the first '{' to the last '}'
    const first = candidate.indexOf("{");
    const last = candidate.lastIndexOf("}");
    if (first !== -1 && last > first) {
      return JSON.parse(candidate.slice(first, last + 1));
    }
    throw new Error("Gemini returned a response that could not be parsed as JSON.");
  }
}

function toIsoOrNull(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatGeminiError(err: unknown, usedSearch: boolean): Error {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (
    usedSearch &&
    (lower.includes("grounding") ||
      lower.includes("google_search") ||
      lower.includes("google search") ||
      lower.includes("quota") ||
      lower.includes("resource_exhausted") ||
      lower.includes("billing"))
  ) {
    return new Error(
      `Gemini Search Grounding error: ${rawMsg}. Tip: Google Search Grounding on ${DEFAULT_GEMINI_MODEL} requires a Paid Tier Gemini API key (includes 5,000 free search queries/month), or use the Paste Text / Screenshot importer which works on the Free Tier.`
    );
  }

  if (lower.includes("not found") || lower.includes("404") || lower.includes("model")) {
    return new Error(
      `Gemini model error (${DEFAULT_GEMINI_MODEL}): ${rawMsg}. You can override the model with the GEMINI_MODEL environment variable.`
    );
  }

  return new Error(`Gemini request failed: ${rawMsg}`);
}

async function runGeminiStructured<T extends z.ZodTypeAny>(params: {
  prompt: string;
  schema: T;
  useGoogleSearch: boolean;
  image?: GeminiImageInput;
}): Promise<{
  data: z.infer<T>;
  sources: GroundingSource[];
  searchQueries: string[];
  model: string;
}> {
  const ai = getGeminiClient();
  const model = DEFAULT_GEMINI_MODEL;
  const jsonSchema = z.toJSONSchema(params.schema);

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [{ text: params.prompt }];

  if (params.image?.base64Data) {
    parts.push({
      inlineData: {
        mimeType: params.image.mimeType || "image/png",
        data: params.image.base64Data,
      },
    });
  }

  try {
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: {
        tools: params.useGoogleSearch ? [{ googleSearch: {} }] : undefined,
        responseMimeType: "application/json",
        responseJsonSchema: jsonSchema,
        thinkingConfig: {
          thinkingLevel: params.useGoogleSearch ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
        },
      },
    });

    const text = response.text || "";
    const parsedJson = extractJsonObject(text);
    const validated = params.schema.parse(parsedJson);
    const { sources, searchQueries } = extractGroundingMetadata(response);

    return {
      data: validated,
      sources,
      searchQueries,
      model,
    };
  } catch (err) {
    throw formatGeminiError(err, params.useGoogleSearch);
  }
}

function dedupeNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = normalizePlayerName(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Fetch or parse Premier League fixtures for a given gameweek.
 * - With rawText or image: parses directly (no web search required).
 * - Without rawText/image: uses Gemini Google Search Grounding.
 */
export async function fetchFixturesWithGemini(params: {
  weekNumber: number;
  knownTeams: string[];
  season?: number;
  rawText?: string;
  image?: GeminiImageInput;
}): Promise<{
  fixtures: GeminiFixtureDraft[];
  earliestKickoff: string | null;
  sources: GroundingSource[];
  searchQueries: string[];
  warnings: string[];
  model: string;
  mode: "search" | "paste" | "image";
}> {
  const season = params.season || DEFAULT_SEASON;
  const seasonLabel = formatSeasonLabel(season);
  const mode: "search" | "paste" | "image" = params.image
    ? "image"
    : params.rawText?.trim()
      ? "paste"
      : "search";

  const teamList = params.knownTeams.join(", ");
  const promptLines = [
    `Today's date is ${getTodayIsoDate()}.`,
    `Task: Extract the English Premier League ${seasonLabel} Matchweek ${params.weekNumber} fixtures.`,
    `Use ONLY these exact canonical club names when matching Premier League clubs: ${teamList}.`,
    `For every fixture, return:`,
    `- homeTeam: canonical home club name`,
    `- awayTeam: canonical away club name`,
    `- kickoffAt: ISO-8601 UTC timestamp (e.g. "2027-01-02T12:30:00Z") if the date/time is known, otherwise null. Convert UK GMT/BST times accurately to UTC.`,
    `Order fixtures chronologically by kickoff time.`,
  ];

  if (mode === "search") {
    promptLines.push(
      `Search Google for the official Premier League ${seasonLabel} Matchweek ${params.weekNumber} (Round ${params.weekNumber}) fixture schedule and kickoff times (e.g. BBC Sport, premierleague.com, Sky Sports).`,
      `Only return confirmed Matchweek ${params.weekNumber} fixtures. Do not invent fixtures.`
    );
  } else if (mode === "paste") {
    promptLines.push(
      `Parse the fixtures strictly from the pasted text below. Do not invent fixtures not present in the text.`,
      `--- PASTED TEXT ---`,
      params.rawText!.trim()
    );
  } else {
    promptLines.push(
      `Parse all Premier League fixtures visible in the attached screenshot. Do not invent fixtures not shown in the image.`
    );
  }

  const res = await runGeminiStructured({
    prompt: promptLines.join("\n"),
    schema: FixturesResponseSchema,
    useGoogleSearch: mode === "search",
    image: params.image,
  });

  const warnings: string[] = [];
  if (res.data.notes) {
    warnings.push(res.data.notes);
  }

  const knownSet = new Set(params.knownTeams);
  const fixtures: GeminiFixtureDraft[] = [];
  const seenPairs = new Set<string>();
  const teamCounts = new Map<string, number>();

  for (const fx of res.data.fixtures) {
    const homeTeam = canonicalTeamName(fx.homeTeam, params.knownTeams);
    const awayTeam = canonicalTeamName(fx.awayTeam, params.knownTeams);
    if (!homeTeam || !awayTeam || homeTeam === awayTeam) continue;

    const pairKey = `${homeTeam}::${awayTeam}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    if (params.knownTeams.length > 0) {
      if (!knownSet.has(homeTeam)) {
        warnings.push(`Unrecognized home team "${fx.homeTeam}" (normalized to "${homeTeam}").`);
      }
      if (!knownSet.has(awayTeam)) {
        warnings.push(`Unrecognized away team "${fx.awayTeam}" (normalized to "${awayTeam}").`);
      }
    }

    teamCounts.set(homeTeam, (teamCounts.get(homeTeam) || 0) + 1);
    teamCounts.set(awayTeam, (teamCounts.get(awayTeam) || 0) + 1);

    fixtures.push({
      homeTeam,
      awayTeam,
      kickoffAt: toIsoOrNull(fx.kickoffAt),
    });
  }

  fixtures.sort((a, b) => {
    if (a.kickoffAt && b.kickoffAt) {
      return new Date(a.kickoffAt).getTime() - new Date(b.kickoffAt).getTime();
    }
    if (a.kickoffAt) return -1;
    if (b.kickoffAt) return 1;
    return 0;
  });

  for (const [team, count] of teamCounts.entries()) {
    if (count > 1) {
      warnings.push(`${team} appears ${count} times (check for double gameweek or duplicate).`);
    }
  }

  if (fixtures.length !== 10) {
    warnings.push(
      `Found ${fixtures.length} fixtures (a standard Premier League round has 10; verify before saving).`
    );
  }

  const kickoffs = fixtures
    .map((f) => f.kickoffAt)
    .filter((k): k is string => Boolean(k))
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

  if (kickoffs.length === 0 && fixtures.length > 0) {
    warnings.push("No kickoff timestamps found — set the First Kickoff Deadline manually.");
  }

  return {
    fixtures,
    earliestKickoff: kickoffs[0] || null,
    sources: res.sources,
    searchQueries: res.searchQueries,
    warnings,
    model: res.model,
    mode,
  };
}

/**
 * Fetch or parse actual scores and goalscorers for existing gameweek fixtures.
 * Passes each club's current squad names to Gemini so scorer names match dropdown entries.
 */
export async function fetchResultsWithGemini(params: {
  weekNumber: number;
  fixtures: Array<{
    id: number;
    homeTeam: string;
    awayTeam: string;
    kickoffAt: string | null;
    status: string;
  }>;
  squadsByTeam: Record<string, Array<{ name: string }>>;
  season?: number;
  rawText?: string;
  image?: GeminiImageInput;
}): Promise<{
  results: GeminiResultDraft[];
  sources: GroundingSource[];
  searchQueries: string[];
  warnings: string[];
  model: string;
  mode: "search" | "paste" | "image";
}> {
  const season = params.season || DEFAULT_SEASON;
  const seasonLabel = formatSeasonLabel(season);
  const mode: "search" | "paste" | "image" = params.image
    ? "image"
    : params.rawText?.trim()
      ? "paste"
      : "search";

  const knownTeams = Array.from(
    new Set(params.fixtures.flatMap((f) => [f.homeTeam, f.awayTeam]))
  );

  const fixturePromptBlock = params.fixtures
    .map((fx, i) => {
      const homeSquad = (params.squadsByTeam[fx.homeTeam] || []).map((p) => p.name).join(", ");
      const awaySquad = (params.squadsByTeam[fx.awayTeam] || []).map((p) => p.name).join(", ");
      const ko = fx.kickoffAt ? ` (kickoff UTC: ${fx.kickoffAt})` : "";
      return [
        `${i + 1}. ${fx.homeTeam} vs ${fx.awayTeam}${ko}`,
        homeSquad ? `   ${fx.homeTeam} squad names: ${homeSquad}` : "",
        awaySquad ? `   ${fx.awayTeam} squad names: ${awaySquad}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const promptLines = [
    `Today's date is ${getTodayIsoDate()}.`,
    `Task: Return verified match results and goalscorers for these English Premier League ${seasonLabel} Matchweek ${params.weekNumber} fixtures:`,
    fixturePromptBlock,
    ``,
    `CRITICAL RULES:`,
    `1. Use the exact homeTeam and awayTeam names from the list above.`,
    `2. status must be one of: "NS" (not started), "LIVE" (in play), "HT" (half time), "FT" (full time), "PST" (postponed).`,
    `3. If a match has NOT kicked off yet or was postponed, set status to "NS" or "PST", homeGoals: null, awayGoals: null, regularScorers: [], ownGoals: []. NEVER guess or predict scores.`,
    `4. regularScorers MUST contain ONLY players who scored regular goals or converted penalties (deduplicated — list a player once even if they scored a brace/hat-trick).`,
    `5. ownGoals MUST contain any own-goal scorers (e.g. "Tarkowski") — NEVER put own goals or missed penalties in regularScorers!`,
    `6. Whenever a goalscorer appears in the club squad names listed above, use that EXACT spelling from the squad list. Otherwise use their standard full name (e.g. "Erling Haaland").`,
    `7. Include kickoffAt as an ISO-8601 UTC timestamp if known, otherwise null.`,
  ];

  if (mode === "search") {
    promptLines.push(
      `Search Google (BBC Sport, Premier League official site, Sky Sports, ESPN) for the actual ${seasonLabel} Premier League Matchweek ${params.weekNumber} scores and goalscorers.`
    );
  } else if (mode === "paste") {
    promptLines.push(
      `Extract the scores and goalscorers strictly from the pasted text below. For any fixture in the list not mentioned in the pasted text, return status "NS" with null goals.`,
      `--- PASTED TEXT ---`,
      params.rawText!.trim()
    );
  } else {
    promptLines.push(
      `Extract the scores and goalscorers visible in the attached screenshot for the fixtures listed above. For any fixture not visible, return status "NS" with null goals.`
    );
  }

  const res = await runGeminiStructured({
    prompt: promptLines.join("\n"),
    schema: ResultsResponseSchema,
    useGoogleSearch: mode === "search",
    image: params.image,
  });

  const warnings: string[] = [];
  const results: GeminiResultDraft[] = [];

  for (const fx of params.fixtures) {
    const matched = res.data.results.find(
      (r) =>
        canonicalTeamName(r.homeTeam, knownTeams) === fx.homeTeam &&
        canonicalTeamName(r.awayTeam, knownTeams) === fx.awayTeam
    );

    if (!matched) continue;

    const hasNumericScore =
      matched.status !== "NS" &&
      matched.status !== "PST" &&
      matched.homeGoals !== null &&
      matched.homeGoals !== undefined &&
      matched.awayGoals !== null &&
      matched.awayGoals !== undefined;

    const actualScore = hasNumericScore ? `${matched.homeGoals}-${matched.awayGoals}` : "";
    const parsedScore = parseScore(actualScore);

    // Strip any accidental "(OG)" tags from regularScorers and move to ownGoals
    const extraOgs: string[] = [];
    const cleanedRegular: string[] = [];
    for (const s of matched.regularScorers || []) {
      const trimmed = s.trim();
      if (!trimmed) continue;
      if (/\(og\)|\bown goal\b/i.test(trimmed)) {
        extraOgs.push(trimmed.replace(/\(og\)|\bown goal\b/gi, "").trim());
      } else {
        cleanedRegular.push(trimmed);
      }
    }

    const ownGoals = dedupeNames([...(matched.ownGoals || []), ...extraOgs]);
    const ownGoalKeys = new Set(ownGoals.map((g) => normalizePlayerName(g)));
    const regularScorers = dedupeNames(cleanedRegular).filter(
      (s) => !ownGoalKeys.has(normalizePlayerName(s))
    );

    if (parsedScore) {
      const totalGoals = parsedScore.home + parsedScore.away;
      if (totalGoals === 0 && regularScorers.length > 0) {
        warnings.push(
          `${fx.homeTeam} vs ${fx.awayTeam}: score is 0-0 but scorers were listed — cleared scorers.`
        );
        regularScorers.length = 0;
      } else if (totalGoals > 0 && regularScorers.length === 0 && ownGoals.length === 0) {
        warnings.push(
          `${fx.homeTeam} vs ${fx.awayTeam} (${actualScore}): no goalscorers returned — please check before saving.`
        );
      }
    }

    results.push({
      fixtureId: fx.id,
      homeTeam: fx.homeTeam,
      awayTeam: fx.awayTeam,
      actualScore,
      regularScorers,
      ownGoals,
      status: matched.status,
      kickoffAt: toIsoOrNull(matched.kickoffAt) || fx.kickoffAt,
      notes: matched.notes,
    });
  }

  return {
    results,
    sources: res.sources,
    searchQueries: res.searchQueries,
    warnings,
    model: res.model,
    mode,
  };
}

/**
 * Fetch or parse a single Premier League club's current first-team squad.
 * Returns a preview + diff against the existing squad so Admin can review before applying.
 */
export async function fetchClubSquadWithGemini(params: {
  teamName: string;
  currentSquad: Array<{ name: string; position: string | null }>;
  season?: number;
  rawText?: string;
  image?: GeminiImageInput;
}): Promise<{
  teamName: string;
  players: GeminiSquadPlayerDraft[];
  diff: SquadDiffSummary;
  sources: GroundingSource[];
  searchQueries: string[];
  warnings: string[];
  model: string;
  mode: "search" | "paste" | "image";
}> {
  const season = params.season || DEFAULT_SEASON;
  const seasonLabel = formatSeasonLabel(season);
  const mode: "search" | "paste" | "image" = params.image
    ? "image"
    : params.rawText?.trim()
      ? "paste"
      : "search";

  const promptLines = [
    `Today's date is ${getTodayIsoDate()}.`,
    `Task: Return the current English Premier League ${seasonLabel} first-team squad for ${params.teamName}.`,
    `Rules:`,
    `1. Include first-team players currently registered with ${params.teamName} (attackers, midfielders, defenders, goalkeepers — focus on senior squad players who make matchday squads).`,
    `2. Exclude players who were sold, released, or loaned out to another club.`,
    `3. Use clean, commonly recognized full names (e.g. "Bukayo Saka", "Erling Haaland", "Morgan Gibbs-White", "Bruno Guimaraes"). Avoid duplicate entries.`,
    `4. Classify position as one of: "Goalkeeper", "Defender", "Midfielder", "Attacker".`,
    `5. Include shirtNumber if known, otherwise null.`,
  ];

  if (mode === "search") {
    promptLines.push(
      `Search Google (official club site, premierleague.com, BBC Sport, Transfermarkt) for ${params.teamName}'s current ${seasonLabel} first-team squad as of ${getTodayIsoDate()}.`
    );
  } else if (mode === "paste") {
    promptLines.push(
      `Extract the squad players strictly from the pasted text below.`,
      `--- PASTED TEXT ---`,
      params.rawText!.trim()
    );
  } else {
    promptLines.push(`Extract all squad players visible in the attached screenshot.`);
  }

  const res = await runGeminiStructured({
    prompt: promptLines.join("\n"),
    schema: SquadResponseSchema,
    useGoogleSearch: mode === "search",
    image: params.image,
  });

  const warnings: string[] = [];
  const seen = new Set<string>();
  const players: GeminiSquadPlayerDraft[] = [];

  for (const p of res.data.players) {
    const clean = p.name.trim();
    const key = normalizePlayerName(clean);
    if (!clean || !key || seen.has(key)) continue;
    seen.add(key);
    players.push({
      name: clean,
      position: p.position ?? null,
      shirtNumber: p.shirtNumber ?? null,
    });
  }

  players.sort((a, b) => a.name.localeCompare(b.name));

  if (players.length < 15) {
    warnings.push(
      `Only ${players.length} players returned for ${params.teamName} — consider using "Merge" rather than "Replace" so existing players aren't lost.`
    );
  }

  const currentNormMap = new Map<string, string>();
  for (const cur of params.currentSquad) {
    currentNormMap.set(normalizePlayerName(cur.name), cur.name);
  }
  const incomingNormSet = new Set(players.map((p) => normalizePlayerName(p.name)));

  const added: string[] = [];
  let kept = 0;
  for (const p of players) {
    const key = normalizePlayerName(p.name);
    if (currentNormMap.has(key)) {
      kept += 1;
    } else {
      added.push(p.name);
    }
  }

  const removed: string[] = [];
  for (const [key, origName] of currentNormMap.entries()) {
    if (!incomingNormSet.has(key)) {
      removed.push(origName);
    }
  }

  return {
    teamName: params.teamName,
    players,
    diff: { added, removed, kept },
    sources: res.sources,
    searchQueries: res.searchQueries,
    warnings,
    model: res.model,
    mode,
  };
}

/**
 * Automated matchday sync used by /api/cron/sync.
 * - Skips fixtures already FT/AET/PEN or manually overridden by Admin.
 * - Only queries fixtures whose kickoff (or gameweek deadline fallback) was >= 95 minutes ago,
 *   avoiding wasteful mid-match search calls and stale VAR scores.
 * - Never auto-marks gameweeks.is_completed = TRUE (admin verifies and finalizes).
 */
export async function syncFinishedScoresWithGemini(
  weekNumber: number,
  options?: { forceAllUnfinished?: boolean }
): Promise<{
  checkedCount: number;
  updatedCount: number;
  skippedReason?: string;
  syncedFixtures: Array<{
    home: string;
    away: string;
    score: string;
    status: string;
    scorers: string[];
    ownGoals: string[];
  }>;
  sources: GroundingSource[];
  warnings: string[];
}> {
  const db = await getDb();

  const gwRes = await db.query<{
    week_number: number;
    season: number;
    deadline_at: string | Date | null;
  }>(`SELECT week_number, season, deadline_at FROM gameweeks WHERE week_number = $1`, [weekNumber]);

  if (gwRes.rows.length === 0) {
    throw new Error(`Gameweek ${weekNumber} not found.`);
  }
  const gw = gwRes.rows[0];

  const fxRes = await db.query<{
    id: number;
    home_team: string;
    away_team: string;
    kickoff_at: string | Date | null;
    status: string;
    manual_override: boolean;
  }>(
    `SELECT id, home_team, away_team, kickoff_at, status, manual_override
     FROM fixtures
     WHERE week_number = $1
     ORDER BY match_index ASC`,
    [weekNumber]
  );

  const nowMs = Date.now();
  const POST_MATCH_MS = 95 * 60 * 1000;
  const deadlineMs = gw.deadline_at ? new Date(gw.deadline_at).getTime() : null;

  const eligible = fxRes.rows.filter((fx) => {
    if (fx.manual_override) return false;
    if (["FT", "AET", "PEN"].includes(fx.status)) return false;
    if (options?.forceAllUnfinished) return true;

    if (fx.kickoff_at) {
      const koMs = new Date(fx.kickoff_at).getTime();
      return !Number.isNaN(koMs) && nowMs - koMs >= POST_MATCH_MS;
    }

    // Fallback if per-fixture kickoff_at wasn't populated yet: gate by gameweek deadline
    if (deadlineMs !== null && !Number.isNaN(deadlineMs)) {
      return nowMs - deadlineMs >= POST_MATCH_MS;
    }
    return false;
  });

  if (eligible.length === 0) {
    return {
      checkedCount: 0,
      updatedCount: 0,
      skippedReason: "No unfinished fixtures past full-time window.",
      syncedFixtures: [],
      sources: [],
      warnings: [],
    };
  }

  // Load squads for eligible teams so Gemini uses canonical scorer names
  const teamNames = Array.from(new Set(eligible.flatMap((f) => [f.home_team, f.away_team])));
  const squadRes = await db.query<{ team_name: string; name: string }>(
    `SELECT t.name AS team_name, sp.name
     FROM squad_players sp
     JOIN teams t ON t.id = sp.team_id
     WHERE t.name = ANY($1::text[])
     ORDER BY sp.name ASC`,
    [teamNames]
  );

  const squadsByTeam: Record<string, Array<{ name: string }>> = {};
  for (const row of squadRes.rows) {
    if (!squadsByTeam[row.team_name]) squadsByTeam[row.team_name] = [];
    squadsByTeam[row.team_name].push({ name: row.name });
  }

  const aiRes = await fetchResultsWithGemini({
    weekNumber,
    season: gw.season,
    fixtures: eligible.map((fx) => ({
      id: fx.id,
      homeTeam: fx.home_team,
      awayTeam: fx.away_team,
      kickoffAt: fx.kickoff_at ? new Date(fx.kickoff_at).toISOString() : null,
      status: fx.status,
    })),
    squadsByTeam,
  });

  let updatedCount = 0;
  const syncedFixtures: Array<{
    home: string;
    away: string;
    score: string;
    status: string;
    scorers: string[];
    ownGoals: string[];
  }> = [];

  for (const item of aiRes.results) {
    // Only persist matches that have started/finished with a valid numeric score
    if (item.status === "NS" || item.status === "PST") {
      if (item.kickoffAt || item.status === "PST") {
        await db.query(
          `UPDATE fixtures
           SET kickoff_at = COALESCE($1, kickoff_at),
               status = $2
           WHERE id = $3 AND manual_override = FALSE`,
          [item.kickoffAt, item.status, item.fixtureId]
        );
      }
      continue;
    }

    if (!item.actualScore || !parseScore(item.actualScore)) continue;

    await db.query(
      `UPDATE fixtures
       SET kickoff_at = COALESCE($1, kickoff_at),
           status = $2,
           actual_score = $3,
           actual_scorers = $4::jsonb,
           own_goals = $5::jsonb,
           result_source = 'gemini'
       WHERE id = $6 AND manual_override = FALSE`,
      [
        item.kickoffAt,
        item.status,
        item.actualScore,
        JSON.stringify(item.regularScorers),
        JSON.stringify(item.ownGoals),
        item.fixtureId,
      ]
    );

    updatedCount += 1;
    syncedFixtures.push({
      home: item.homeTeam,
      away: item.awayTeam,
      score: item.actualScore,
      status: item.status,
      scorers: item.regularScorers,
      ownGoals: item.ownGoals,
    });
  }

  await db.query(
    `UPDATE gameweeks SET last_synced_at = NOW() WHERE week_number = $1`,
    [weekNumber]
  );

  return {
    checkedCount: eligible.length,
    updatedCount,
    syncedFixtures,
    sources: aiRes.sources,
    warnings: aiRes.warnings,
  };
}
