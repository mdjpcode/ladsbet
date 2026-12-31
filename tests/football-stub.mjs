// Loaded only by the disposable standalone server. Never contact the provider.
import seed from "../src/data/seed-season-2627.json" with { type: "json" };

const original = globalThis.fetch;
let attempt = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url ?? input);
  if (url.hostname !== "v3.football.api-sports.io") return original(input, init);
  if (url.pathname !== "/fixtures") throw new Error("Unexpected goal event request");
  attempt++;
  return Response.json({
    response: seed.weeks[15].fixtures.map((f, index) => ({
      fixture: { id: index + 1, status: { short: attempt === 2 ? "FT" : "2H" } },
      teams: { home: { name: f.homeTeam }, away: { name: f.awayTeam } },
      goals: { home: attempt === 2 ? 0 : 1, away: 0 },
    })),
  });
};
