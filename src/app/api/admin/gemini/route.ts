import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  fetchClubSquadWithGemini,
  fetchFixturesWithGemini,
  fetchResultsWithGemini,
  type GeminiImageInput,
} from "@/lib/gemini-football";
import { getTeamsAndSquads } from "@/lib/league-data";
import { requireAdmin } from "@/lib/route-auth";
import { DEFAULT_SEASON } from "@/lib/teams";

const MAX_IMAGE_BASE64_BYTES = 8 * 1024 * 1024; // ~6MB raw image

function validateImageInput(raw: unknown): GeminiImageInput | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as { mimeType?: unknown; base64Data?: unknown };
  const mimeType = typeof obj.mimeType === "string" ? obj.mimeType.trim() : "";
  const base64Data = typeof obj.base64Data === "string" ? obj.base64Data.trim() : "";
  if (!base64Data) return undefined;
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType)) {
    throw new Error("Unsupported image type. Use PNG, JPEG, or WebP screenshots.");
  }
  if (base64Data.length > MAX_IMAGE_BASE64_BYTES) {
    throw new Error("Screenshot is too large (max ~6 MB).");
  }
  return { mimeType, base64Data };
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      task?: "fixtures" | "results" | "squad";
      weekNumber?: number;
      teamId?: number;
      rawText?: string;
      image?: { mimeType: string; base64Data: string } | null;
    };

    const rawText = typeof body.rawText === "string" ? body.rawText.slice(0, 40000) : undefined;
    const image = validateImageInput(body.image);

    if (body.task === "fixtures") {
      const weekNumber = Number(body.weekNumber);
      if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
        return NextResponse.json({ error: "Week number must be between 1 and 38." }, { status: 400 });
      }
      const { teams } = await getTeamsAndSquads();
      const draft = await fetchFixturesWithGemini({
        weekNumber,
        season: DEFAULT_SEASON,
        knownTeams: teams.map((t) => t.name),
        rawText,
        image,
      });
      return NextResponse.json({ ok: true, ...draft });
    }

    if (body.task === "results") {
      const weekNumber = Number(body.weekNumber);
      if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
        return NextResponse.json({ error: "Invalid week number." }, { status: 400 });
      }

      const db = await getDb();
      const [gwRes, fxRes, teamsData] = await Promise.all([
        db.query<{ season: number }>(`SELECT season FROM gameweeks WHERE week_number = $1`, [
          weekNumber,
        ]),
        db.query<{
          id: number;
          home_team: string;
          away_team: string;
          kickoff_at: string | Date | null;
          status: string;
        }>(
          `SELECT id, home_team, away_team, kickoff_at, status
           FROM fixtures
           WHERE week_number = $1
           ORDER BY match_index ASC`,
          [weekNumber]
        ),
        getTeamsAndSquads(),
      ]);

      if (fxRes.rows.length === 0) {
        return NextResponse.json({ error: `No fixtures found for WK${weekNumber}.` }, { status: 404 });
      }

      const draft = await fetchResultsWithGemini({
        weekNumber,
        season: gwRes.rows[0]?.season || DEFAULT_SEASON,
        fixtures: fxRes.rows.map((f) => ({
          id: f.id,
          homeTeam: f.home_team,
          awayTeam: f.away_team,
          kickoffAt: f.kickoff_at ? new Date(f.kickoff_at).toISOString() : null,
          status: f.status,
        })),
        squadsByTeam: teamsData.squadsByTeam,
        rawText,
        image,
      });

      return NextResponse.json({ ok: true, ...draft });
    }

    if (body.task === "squad") {
      const teamId = Number(body.teamId);
      if (!teamId) {
        return NextResponse.json({ error: "teamId is required." }, { status: 400 });
      }

      const { teams, squadsByTeam } = await getTeamsAndSquads();
      const team = teams.find((t) => t.id === teamId);
      if (!team) {
        return NextResponse.json({ error: "Team not found." }, { status: 404 });
      }

      const draft = await fetchClubSquadWithGemini({
        teamName: team.name,
        season: DEFAULT_SEASON,
        currentSquad: squadsByTeam[team.name] || [],
        rawText,
        image,
      });

      return NextResponse.json({ ok: true, teamId: team.id, ...draft });
    }

    return NextResponse.json({ error: "Unknown Gemini task." }, { status: 400 });
  } catch (err) {
    console.error("POST /api/admin/gemini error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gemini request failed." },
      { status: 500 }
    );
  }
}
