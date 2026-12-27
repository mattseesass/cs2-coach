# CS2 Coach web app

Next.js 15, React 19, SQLite through Node's built-in `node:sqlite` (Node 22.13+). Setup is in the [main README](../README.md).

| Path | What |
|---|---|
| `src/app/` | Pages and API routes |
| `src/components/aim-trainer/` | The aim trainer component |
| `src/lib/matches.ts` | Upload queue; starts the Python parser |
| `src/lib/problems.ts` | Ranks the 8 checks into your top 3 |
| `src/lib/review.ts` | Picks key rounds and builds the Claude prompt |
| `src/lib/claude.ts` | Every Claude call, with the monthly cap |
| `src/lib/roast.ts` | The jokes |
| `src/lib/db.ts` | Database tables |
