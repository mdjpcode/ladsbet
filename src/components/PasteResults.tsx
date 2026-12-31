import { useState } from "react";
import { parseResults, resultsPrompt } from "@/lib/paste-results";
import type { GameweekDetail } from "./types";

type Edits = ReturnType<typeof parseResults>;

export function PasteResults({
  week,
  edits,
  apply,
  busy,
}: {
  week: GameweekDetail;
  edits: Edits;
  apply: (rows: Edits) => void;
  busy: boolean;
}) {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [manual, setManual] = useState(false);
  const pending = week.fixtures.filter((f) => !f.actualScore && !edits[f.id]?.score && !edits[f.id]?.scorers);
  const prompt = resultsPrompt(week.gameweek.weekNumber, pending);
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setNote("Copied. Ask Gemini, then paste its reply here.");
    } catch {
      setManual(true);
      setNote("Select and copy the request below.");
    }
  }
  function preview() {
    try {
      const rows = parseResults(text, pending);
      apply(rows);
      setNote(
        `${Object.keys(rows).length} added below. Check the scores and names, then save the week. Nothing is saved yet.`,
      );
      setText("");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Check the pasted rows.");
    }
  }
  return (
    <details className="surface surface-padded">
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Paste results from Gemini or Sheets</summary>
      <div className="stack" style={{ marginTop: 14, gap: 12 }}>
        {pending.length ? (
          <>
            <p className="surface-caption">
              Copy the question for the {pending.length} outstanding fixtures and paste it into Gemini. Only
              team names, the season and week are included with the instructions.
            </p>
            <button className="btn btn-secondary" type="button" onClick={copy}>
              Copy question for Gemini
            </button>
            {manual && (
              <textarea
                aria-label="Question for Gemini"
                readOnly
                rows={6}
                value={prompt}
                onFocus={(e) => e.target.select()}
              />
            )}
            <label className="field-label" htmlFor="paste-ft">
              Paste the reply or six columns from Sheets
            </label>
            <div className="surface-caption">
              Home | Away | FT | Home goals | Away goals | Scorers
              <br />
              Repeat names for multiple goals. Use OG for own goals and <code>-</code> for 0-0.
            </div>
            <textarea
              id="paste-ft"
              className="input"
              rows={4}
              style={{ height: "auto", padding: 12, fontSize: 16 }}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNote("");
              }}
              placeholder="Arsenal | Chelsea | FT | 1 | 0 | Bukayo Saka"
            />
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy || !text.trim()}
              onClick={preview}
            >
              Preview in score table
            </button>
          </>
        ) : (
          <div>All fixtures have scores. Check the table below.</div>
        )}
        <div role="status">{note}</div>
      </div>
    </details>
  );
}
