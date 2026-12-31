"use client";

export function RulesView() {
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Rules &amp; Scoring</h1>
          <p className="page-subtitle">How points and deadlines work in Ladsbet 26/27</p>
        </div>
      </div>

      <div className="grid-equal">
        <div className="surface surface-padded">
          <h2 className="surface-title" style={{ marginBottom: 14 }}>
            Match Scoring Breakdown
          </h2>
          <div className="stack" style={{ gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <strong>Correct Result (Home / Away / Draw)</strong>
                <div className="surface-caption">Right match outcome, wrong exact scoreline</div>
              </div>
              <span className="pts-pill pts-2">+2</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <strong>Exact Scoreline Bonus</strong>
                <div className="surface-caption">+3 bonus on top of the +2 outcome (5 pts total)</div>
              </div>
              <span className="pts-pill pts-5">+5</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <strong>Anytime Goalscorer</strong>
                <div className="surface-caption">
                  Your picked player scores a regular goal (own goals excluded)
                </div>
              </div>
              <span className="pts-pill pts-1">+1</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <strong>Maximum Match Haul (including 0-0 + NGS)</strong>
                <div className="surface-caption">
                  Exact score + correct anytime scorer, OR exact 0-0 with NGS (No Goal Scorer)
                </div>
              </div>
              <span className="pts-pill pts-6">+6</span>
            </div>
          </div>
        </div>

        <div className="surface surface-padded">
          <h2 className="surface-title" style={{ marginBottom: 14 }}>
            Deadlines &amp; League Rules
          </h2>
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              color: "var(--ink-secondary)",
              fontSize: 14,
            }}
          >
            <li>
              <strong>Before First Kickoff:</strong> All 10 predictions must be submitted before the first
              fixture of the gameweek kicks off.
            </li>
            <li>
              <strong>Hidden Picks:</strong> Nobody can see anyone else&apos;s picks until the gameweek
              deadline locks.
            </li>
            <li>
              <strong>Locked on Submission:</strong> Predictions cannot be changed once submitted (the league
              admin can unlock an entry in genuine emergencies).
            </li>
            <li>
              <strong>0-0 &amp; NGS Rule:</strong> Predicting <code>0-0</code> automatically selects{" "}
              <code>NGS</code> (No Goal Scorer). An exact 0-0 earns six points. In an own-goal-only 1-0, a 0-0
              prediction earns one NGS point. NGS may also be selected with other scores.
            </li>
            <li>
              <strong>Own Goals:</strong> Own goals count toward the final match scoreline, but do not award
              anytime goalscorer points.
            </li>
            <li>
              <strong>Season Import:</strong> Gameweeks 1–14 preserve the verified manual totals from the
              league spreadsheet; Gameweek 15 onward calculate dynamically.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
