type Match = { id: number; homeTeam: string; awayTeam: string };

export function resultsPrompt(week: number, matches: Match[]) {
  return [
    `Check the official Premier League results for 2026/27 gameweek ${week} using up-to-date match reports.`,
    "Only include verified finished games. Omit live, postponed or uncertain games. Never guess.",
    "Return plain text only, one row per match, no headers or formatting. Use these six pipe-separated fields:",
    "Home team | Away team | FT | Home goals | Away goals | Scorers",
    "Copy the team names exactly as supplied. Use numbers for goals. List full scorer names separated by commas, once per goal, including penalties. Use OG for each own goal and - for a goalless draw.",
    ...matches.map((m) => m.homeTeam + " | " + m.awayTeam),
  ].join("\n");
}

export function parseResults(text: string, matches: Match[]) {
  const edits: Record<number, { score: string; scorers: string }> = {};
  const rows = text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (!rows.length || rows.length > matches.length) throw Error("Paste one row per outstanding match.");
  for (const [index, line] of rows.entries()) {
    const cells = line.split(line.includes("\t") ? "\t" : "|").map((s) => s.trim());
    const [home, away, status, h, a, names] = cells;
    const row = "Row " + (index + 1);
    if (cells.length !== 6 || status !== "FT" || ![h, a].every((n) => /^(0|[1-9]\d?)$/.test(n)))
      throw Error(row + " needs six columns, FT and two goal totals.");
    const fixture = matches.find((m) => m.homeTeam === home && m.awayTeam === away);
    if (!fixture || edits[fixture.id])
      throw Error(row + " must match one outstanding fixture exactly, once.");
    const goals = Number(h) + Number(a);
    const scorers = names === "-" ? [] : names.split(",").map((n) => n.trim());
    if (
      goals !== scorers.length ||
      scorers.some(
        (n) =>
          !/^\p{L}[\p{L}\p{M} .’'\-]*$/u.test(n) ||
          /^(ngs|unknown|none|own goal|no scorer|no goal scorer|n\/a)$/i.test(n),
      )
    )
      throw Error(row + " needs one name per goal, OG for each own goal or - for 0-0.");
    edits[fixture.id] = {
      score: h + "-" + a,
      scorers: scorers.filter((n) => n.toUpperCase() !== "OG").join(", "),
    };
  }
  return edits;
}
