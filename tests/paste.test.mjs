import test from "node:test";
import assert from "node:assert/strict";
import { parseResults, resultsPrompt } from "../src/lib/paste-results.ts";
const games = [
  { id: 1, homeTeam: "Man Utd", awayTeam: "Leeds", secret: "private" },
  { id: 2, homeTeam: "Hull", awayTeam: "Chelsea" },
];
test("copy public fixtures only and preview Sheets and Gemini rows in any order", () => {
  assert.ok(!resultsPrompt(20, games).includes("private"));
  assert.deepEqual(
    parseResults("Hull | Chelsea | FT | 0 | 0 | -\nMan Utd\tLeeds\tFT\t2\t1\tA, A, OG", games),
    { 1: { score: "2-1", scorers: "A, A" }, 2: { score: "0-0", scorers: "" } },
  );
  assert.equal(parseResults("Hull|Chelsea|FT|1|0|OG", games)[2].scorers, "");
});
test("reject unverified, mismatched, incomplete and duplicate rows", () => {
  const row = "Hull|Chelsea|FT|1|0|A";
  for (const bad of [
    row.replace("FT", "HT"),
    row.replace("Hull", "Leeds"),
    row.replace("1", "0"),
    row.replace("1", "2"),
    row,
    row.replace("A", "unknown"),
  ])
    assert.throws(() => parseResults(bad === row ? row + "\n" + row : bad, games));
});
