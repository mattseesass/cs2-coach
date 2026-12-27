# CS2 Coach

An AI coach for Counter-Strike 2 that roasts you with your own numbers, then tells you what to train.

It runs on your own PC. You log in with Steam, test your aim in the browser, and upload a match demo. The parser finds your mistakes, Claude writes a review, and the site gives you drills for your worst problems.

**It never touches the game while you play.** It works with demo files after the match. It does not read game memory or your screen.

## What it does

| Page | What you get |
|---|---|
| `/setup` | A blind sensitivity test: you play drills without seeing which sens you are on, and it picks the one you were best with |
| `/config` | Your settings as a console line or an `autoexec.cfg`, plus pro crosshairs |
| `/train` | A 3D aim trainer in the browser (three.js) with your real CS2 sens |
| `/matches` | Upload a demo: top 3 problems, all 8 checks, an AI review of the key rounds and a 2D replay |
| `/progress` | What to train today, and before/after numbers |

## How it works

```
demo file ──> parser (Python) ──> 8 mistake checks + round events + 2D replay
                                        │
                                        ├──> top 3 problems ──> matching drills in the aim trainer
                                        ├──> Claude ──> review of the key rounds
                                        └──> video runner (optional) ──> narrated MP4
```

- `web/`: the site. Next.js 15, React 19, SQLite through Node's built-in `node:sqlite`.
- `web/src/components/aim-trainer/`: the aim trainer, one React component.
- `parser/`: the demo parser. Python and [demoparser2](https://github.com/LaihoE/demoparser).
- `runner/`: optional, Windows only. Makes a narrated video of your match with CS2, ffmpeg and a voice model. See [runner/README.md](runner/README.md).
- `TONE.md`: how the coach talks. Change this first if you want another personality for the video voice-over. The site's own jokes are in `web/src/lib/roast.ts`, and the review prompt is in `web/src/lib/review.ts`.

Claude gets a list of events from the demo (positions, kills, utility, money), not the demo itself.

## Run it

You need Node 22.13 or newer, and Python 3.12.

**1. Parser** (Windows commands; on Mac or Linux use `.venv/bin/python`)

```
cd parser
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

**2. Site**

```
cd web
npm install
```

Copy `web/.env.example` to `web/.env.local`. Set `SESSION_SECRET` to a random string of 32 characters or more. This makes one:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**3. Start**

```
npm run dev
```

Open http://localhost:3100 and log in with Steam.

**4. AI review (optional).** Use one of these:

- Set `ANTHROPIC_API_KEY` in `web/.env.local`. This costs money per review. `COACH_CLAUDE_MONTHLY_USD` is the monthly limit that the app enforces.
- On Windows, install [Claude Code](https://claude.com/claude-code) with npm and log in. Local runs then use your own login.

Everything else works without it.

## Get a demo

In CS2, open **Watch > Your Matches**, download the match, then drag the `.dem` file onto `/matches`. `.dem.bz2` and `.dem.gz` also work.

## What is not included

- **Map meshes.** Crosshair placement and reaction time need to know when an enemy becomes visible, so they need the map's collision mesh. That geometry is Valve's, so it is not in this repo. Without it, those checks show no data and the others still work. To add them, put one `<map>.npz` per map (for example `de_mirage.npz`) in `parser/maps/`, with the arrays `vertices` (N x 3, game units) and `faces` (M x 3).
- **Auto-fetch of new matches.** This needs a separate match engine. Without it, upload demos by hand.
- **Voices.** Bring your own recording for the video runner, or use the stock voice.

## Good to know

- `web/data/` holds your database and demos, and `web/.env.local` holds your keys. Git ignores both. Keep it that way in your fork.
- The project was built to run on your own PC. Review the security and the upload limits before you put it on a public server.
- The thresholds for the 8 checks are rules of thumb, calibrated on a small number of demos.

## License

[MIT](LICENSE). You can use, change and share the code, also in commercial projects. Keep the copyright notice.

The map images in `web/public/radar/` belong to Valve and are not covered by this license.

## Credits

Not affiliated with Valve. Counter-Strike 2 and its map images belong to Valve. Aim trainer originally made for [cs2dle.net](https://cs2dle.net). Built with Claude Code.
