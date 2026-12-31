import { useId } from "react";

export function Mark() {
  return (
    <svg viewBox="0 0 48 48" className="brand-mark" aria-hidden="true">
      <circle cx="24" cy="24" r="16" stroke="currentColor" strokeWidth="2.4" fill="none" />
      <path
        fill="currentColor"
        d="m24 17 7 5-3 8h-8l-3-8zM18 9l6 4 6-4M8 23l6-2 1-8M40 23l-6-2-1-8M12 34l7-1 3 7M36 34l-7-1-3 7"
      />
      <path stroke="currentColor" strokeWidth="1.8" d="M24 12v6m-11 2 6 3m10 0 6-3m-14 8-3 6m9-6 3 6" />
    </svg>
  );
}
const stripes: Record<string, string> = {
  Brentford: "white",
  Brighton: "white",
  Sunderland: "white",
  Newcastle: "white",
  Bournemouth: "#161618",
  Hull: "#171717",
  "Crystal Palace": "#f13243",
};
export function Kit({ team, color }: { team: string; color: string }) {
  const id = useId();
  const white = ["Tottenham", "Leeds", "Fulham"].includes(team);
  const sleeve = team === "Arsenal" ? "white" : team === "Aston Villa" ? "#89d3fa" : null;
  const shape = "M10 3 4 5 1 12l6 3 1-2v15h16V13l1 2 6-3-3-7-6-2-2-1q-4 5-8 0Z";
  return (
    <svg className="kit" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <clipPath id={id}>
          <path d={shape} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <path d={shape} fill={white ? "#fdfdff" : color} />
        {stripes[team] && <path d="M10 1v28M16 1v28M22 1v28" strokeWidth="3" stroke={stripes[team]} />}
        {sleeve && <path d="M10 3 7 18H0V3zm12 0 3 15h7V3z" fill={sleeve} />}
        <path d="M7 10 10 25H7m18-15-3 15h3" opacity=".14" />
        <path
          d="M11 2q5 8 10 0M1 11l6 3m18 0 6-3"
          stroke={white ? color : "#fff"}
          strokeWidth="1.7"
          fill="none"
        />
        <path d="M19 9h3v3h-3z" fill={white ? "#243056" : "white"} />
      </g>
      <path d={shape} stroke="#12172c" strokeOpacity=".16" fill="none" />
    </svg>
  );
}

export function Pitch({
  count,
  total,
  label,
  children,
}: {
  count: number;
  total?: number;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="pitch">
      <svg
        className="field"
        aria-hidden="true"
        viewBox="0 0 520 250"
        fill="none"
        stroke="white"
        strokeWidth="1.6"
      >
        <g transform="rotate(-23 260 125) skewX(14)">
          <path d="M32 6H482V244H32ZM257 6V244M32 46H109V204H32M32 90H62V160H32M482 46H405V204H482M482 90H452V160H482" />
          <circle cx="257" cy="125" r="48" />
          <circle cx="257" cy="125" r="3" fill="white" />
          <path d="M109 90Q144 125 109 160M405 90Q370 125 405 160" />
        </g>
      </svg>
      <div className="pitch-copy">{children}</div>
      <div className="meter">
        {total && (
          <svg viewBox="0 0 100 100" fill="none" strokeWidth="8" aria-hidden="true">
            <circle cx="50" cy="50" r="45" stroke="#ffffff40" />
            <circle
              cx="50"
              cy="50"
              r="45"
              stroke="#70ffe2"
              strokeLinecap="round"
              pathLength="100"
              strokeDasharray={`${(100 * count) / total} 100`}
            />
          </svg>
        )}
        <strong>
          {count}
          {total && <small>/{total}</small>}
        </strong>
        <span>{label}</span>
      </div>
    </section>
  );
}
