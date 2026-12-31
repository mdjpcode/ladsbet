export const NGS_VALUE = "NGS";

export interface ParsedScore {
  home: number;
  away: number;
}

export interface ScoreBreakdown {
  points: number;
  outcomePoints: number;
  exactBonus: number;
  scorerPoints: number;
  outcomeHit: boolean;
  exactHit: boolean;
  scorerHit: boolean;
  isOverride: boolean;
}

export function parseScore(raw: string | null | undefined): ParsedScore | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, "");
  const match = cleaned.match(/^(\d+)-(\d+)$/);
  if (!match) return null;
  return {
    home: Number.parseInt(match[1], 10),
    away: Number.parseInt(match[2], 10),
  };
}

export function normalizePlayerName(name: string): string {
  return name
    .replace(/[Øø]/g, "o")
    .replace(/[Łł]/g, "l")
    .replace(/[ĐđÐð]/g, "d")
    .replace(/[ß]/g, "ss")
    .replace(/[Ææ]/g, "ae")
    .replace(/[Œœ]/g, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`.]/g, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractSurname(normalized: string): string {
  const parts = normalized.split(" ").filter(Boolean);
  if (parts.length === 0) return "";
  return parts[parts.length - 1];
}

export function isNgsSelection(scorer: string | null | undefined): boolean {
  if (!scorer) return false;
  const norm = normalizePlayerName(scorer);
  return norm === "ngs" || norm === "no goal scorer" || norm === "no scorer";
}

/**
 * Checks whether a predicted anytime scorer hit against a match's regular (non-OG) goalscorers.
 * - If predicted scorer is NGS (or blank when predicting 0-0), it scores +1 when there are NO regular goalscorers.
 * - Otherwise, matches exact normalized name, substring token match for abbreviated API names (e.g. "E. Haaland" vs "Haaland"),
 *   or exact surname match.
 */
export function didScorerHit(
  predictedScorer: string | null | undefined,
  predictedScore: string | null | undefined,
  actualScorers: string[]
): boolean {
  const cleanActuals = (actualScorers || [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/\(og\)/i.test(s) && !/\bown goal\b/i.test(s));

  const trimmedPred = (predictedScorer || "").trim();
  const parsedPred = parseScore(predictedScore);

  // If the player chose NGS (or left scorer blank on a 0-0 prediction),
  // award +1 when there are no regular goalscorers (0-0 or own-goal-only match -> 6 pts on exact 0-0).
  if (
    isNgsSelection(trimmedPred) ||
    (trimmedPred === "" && parsedPred !== null && parsedPred.home === 0 && parsedPred.away === 0)
  ) {
    return cleanActuals.length === 0;
  }

  if (!trimmedPred || cleanActuals.length === 0) {
    return false;
  }

  const predNorm = normalizePlayerName(trimmedPred);
  const predTokens = predNorm.split(" ").filter(Boolean);
  const predSortedKey = [...predTokens].sort().join(" ");

  for (const actual of cleanActuals) {
    const actNorm = normalizePlayerName(actual);
    if (!actNorm) continue;
    if (actNorm === predNorm) return true;

    const actTokens = actNorm.split(" ").filter(Boolean);
    if (actTokens.length === 0 || predTokens.length === 0) continue;

    // Reversed name order (e.g. "Son Heung-Min" <-> "Heung-Min Son")
    if (
      predTokens.length >= 2 &&
      predTokens.length === actTokens.length &&
      [...actTokens].sort().join(" ") === predSortedKey
    ) {
      return true;
    }

    // Trailing surname / compound-surname match (e.g. "Haaland" <-> "Erling Haaland",
    // "Gibbs-White" <-> "Morgan Gibbs-White", "Strand Larsen" <-> "Jorgen Strand Larsen")
    if (predTokens.length < actTokens.length) {
      const actTail = actTokens.slice(actTokens.length - predTokens.length).join(" ");
      if (actTail === predNorm) return true;
    }
    if (actTokens.length < predTokens.length) {
      const predTail = predTokens.slice(predTokens.length - actTokens.length).join(" ");
      if (predTail === actNorm) return true;
    }

    // First initial + surname(s): "M. Gibbs-White" <-> "Morgan Gibbs-White", "E. Haaland" <-> "Erling Haaland"
    if (
      predTokens.length >= 2 &&
      actTokens.length >= 2 &&
      predTokens.slice(1).join(" ") === actTokens.slice(1).join(" ") &&
      (predTokens[0].length === 1 || actTokens[0].length === 1) &&
      predTokens[0][0] === actTokens[0][0]
    ) {
      return true;
    }

    // First name + last initial: "Bruno G" <-> "Bruno Guimaraes"
    if (
      predTokens.length === 2 &&
      actTokens.length === 2 &&
      predTokens[0] === actTokens[0] &&
      (predTokens[1].length === 1 || actTokens[1].length === 1) &&
      predTokens[1][0] === actTokens[1][0]
    ) {
      return true;
    }
  }

  return false;
}

export function scorePrediction(input: {
  predictedScore: string | null | undefined;
  predictedScorer: string | null | undefined;
  actualScore: string | null | undefined;
  actualScorers: string[];
  overridePoints?: number | null;
}): ScoreBreakdown | null {
  const actual = parseScore(input.actualScore);
  const predicted = parseScore(input.predictedScore);

  if (input.overridePoints !== null && input.overridePoints !== undefined) {
    const outcomeHit =
      actual !== null &&
      predicted !== null &&
      Math.sign(predicted.home - predicted.away) === Math.sign(actual.home - actual.away);
    const exactHit =
      actual !== null &&
      predicted !== null &&
      predicted.home === actual.home &&
      predicted.away === actual.away;
    const scorerHit =
      actual !== null
        ? didScorerHit(input.predictedScorer, input.predictedScore, input.actualScorers)
        : false;

    return {
      points: input.overridePoints,
      outcomePoints: outcomeHit ? 2 : 0,
      exactBonus: exactHit ? 3 : 0,
      scorerPoints: scorerHit ? 1 : 0,
      outcomeHit,
      exactHit,
      scorerHit,
      isOverride: true,
    };
  }

  if (!actual) return null;

  let outcomePoints = 0;
  let exactBonus = 0;
  let outcomeHit = false;
  let exactHit = false;

  if (predicted) {
    if (predicted.home === actual.home && predicted.away === actual.away) {
      outcomeHit = true;
      exactHit = true;
      outcomePoints = 2;
      exactBonus = 3;
    } else if (Math.sign(predicted.home - predicted.away) === Math.sign(actual.home - actual.away)) {
      outcomeHit = true;
      outcomePoints = 2;
    }
  }

  const scorerHit = didScorerHit(input.predictedScorer, input.predictedScore, input.actualScorers);
  const scorerPoints = scorerHit ? 1 : 0;

  return {
    points: outcomePoints + exactBonus + scorerPoints,
    outcomePoints,
    exactBonus,
    scorerPoints,
    outcomeHit,
    exactHit,
    scorerHit,
    isOverride: false,
  };
}
