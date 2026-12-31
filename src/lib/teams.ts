export const DEFAULT_SEASON = Number(process.env.LADSBET_SEASON || 2026);

export function formatSeasonLabel(season = DEFAULT_SEASON): string {
  const nextShort = String((season + 1) % 100).padStart(2, "0");
  return `${season}/${nextShort}`;
}

export const TEAM_ALIASES: Record<string, string> = {
  arsenal: "Arsenal",
  "arsenal fc": "Arsenal",
  "aston villa": "Aston Villa",
  "aston villa fc": "Aston Villa",
  villa: "Aston Villa",
  bournemouth: "Bournemouth",
  "afc bournemouth": "Bournemouth",
  brentford: "Brentford",
  "brentford fc": "Brentford",
  brighton: "Brighton",
  "brighton & hove albion": "Brighton",
  "brighton and hove albion": "Brighton",
  "brighton hove albion": "Brighton",
  chelsea: "Chelsea",
  "chelsea fc": "Chelsea",
  coventry: "Coventry",
  "coventry city": "Coventry",
  "coventry city fc": "Coventry",
  "crystal palace": "Crystal Palace",
  "crystal palace fc": "Crystal Palace",
  "c palace": "Crystal Palace",
  palace: "Crystal Palace",
  everton: "Everton",
  "everton fc": "Everton",
  fulham: "Fulham",
  "fulham fc": "Fulham",
  hull: "Hull",
  "hull city": "Hull",
  "hull city afc": "Hull",
  ipswich: "Ipswich",
  "ipswich town": "Ipswich",
  "ipswich town fc": "Ipswich",
  leeds: "Leeds",
  "leeds united": "Leeds",
  "leeds utd": "Leeds",
  "leeds united fc": "Leeds",
  liverpool: "Liverpool",
  "liverpool fc": "Liverpool",
  "manchester city": "Man City",
  "manchester city fc": "Man City",
  "man city": "Man City",
  "man. city": "Man City",
  "manchester united": "Man Utd",
  "manchester united fc": "Man Utd",
  "manchester utd": "Man Utd",
  "man united": "Man Utd",
  "man utd": "Man Utd",
  "man. united": "Man Utd",
  "man. utd": "Man Utd",
  nottingham: "N Forest",
  "nottingham forest": "N Forest",
  "nottingham forest fc": "N Forest",
  "nottm forest": "N Forest",
  "nott'm forest": "N Forest",
  "notts forest": "N Forest",
  "notts f": "N Forest",
  "n forest": "N Forest",
  forest: "N Forest",
  newcastle: "Newcastle",
  "newcastle united": "Newcastle",
  "newcastle utd": "Newcastle",
  "newcastle united fc": "Newcastle",
  sunderland: "Sunderland",
  "sunderland afc": "Sunderland",
  tottenham: "Tottenham",
  "tottenham hotspur": "Tottenham",
  "tottenham hotspur fc": "Tottenham",
  spurs: "Tottenham",
};

function cleanTeamKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/\s+/g, " ");
}

export function canonicalTeamName(rawName: string, knownTeams?: string[]): string {
  const trimmed = rawName.trim();
  if (!trimmed) return "";

  const key = cleanTeamKey(trimmed);
  if (TEAM_ALIASES[key]) {
    const mapped = TEAM_ALIASES[key];
    if (!knownTeams || knownTeams.length === 0) return mapped;
    const exactKnown = knownTeams.find((t) => t.toLowerCase() === mapped.toLowerCase());
    if (exactKnown) return exactKnown;
    return mapped;
  }

  // Strip common football club suffixes and retry alias lookup
  const stripped = key
    .replace(/\b(a\.?f\.?c\.?|f\.?c\.?)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (TEAM_ALIASES[stripped]) {
    return TEAM_ALIASES[stripped];
  }

  if (knownTeams && knownTeams.length > 0) {
    const exact = knownTeams.find((t) => cleanTeamKey(t) === key || cleanTeamKey(t) === stripped);
    if (exact) return exact;

    // Fallback substring match for unambiguous club names (e.g. "West Ham United" -> "West Ham")
    const fuzzy = knownTeams.filter((t) => {
      const tk = cleanTeamKey(t);
      return stripped.includes(tk) || tk.includes(stripped);
    });
    if (fuzzy.length === 1) return fuzzy[0];
  }

  return trimmed;
}
