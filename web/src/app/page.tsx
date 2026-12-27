import Link from "next/link";
import { currentSteamId } from "@/lib/session";
import { planState, type PlanState } from "@/lib/plan";
import { Header } from "./Header";

export const dynamic = "force-dynamic";

// The plan: Claude (1) finds your settings, (2) reads your stats and trains your mistakes,
// (3) watches your demos like a coach, then (4) shows before/after. Logged in: status + the next button per step.

type Action = { label: string; href: string };
type Step = { n: number; title: string; text: string; done: boolean; status: string; main: Action; extra?: Action };

/** Animated scope for the hero: decoration only. */
function HeroScope() {
  return (
    <div className="scope" aria-hidden="true">
      <div className="scope-sweep" />
      <svg viewBox="0 0 200 200" className="scope-svg">
        <circle cx="100" cy="100" r="92" className="scope-ring" />
        <circle cx="100" cy="100" r="64" className="scope-ring dim" />
        <circle cx="100" cy="100" r="34" className="scope-ring dim" />
        <g className="scope-ticks">
          {Array.from({ length: 36 }, (_, i) => (
            <line key={i} x1="100" y1="4" x2="100" y2={i % 3 ? 9 : 14} transform={`rotate(${i * 10} 100 100)`} />
          ))}
        </g>
        <path d="M100 40v40M100 120v40M40 100h40M120 100h40" className="scope-cross" />
        <circle cx="100" cy="100" r="3" className="scope-dot" />
        <circle cx="138" cy="62" r="4" className="scope-blip b1" />
        <circle cx="58" cy="128" r="4" className="scope-blip b2" />
        <circle cx="150" cy="140" r="4" className="scope-blip b3" />
      </svg>
      <span className="scope-chip c1">8 checks per match</span>
      <span className="scope-chip c2">Top 3 mistakes</span>
      <span className="scope-chip c3">Coach video</span>
    </div>
  );
}

function steps(p: PlanState | null): Step[] {
  const s = p ?? { sensTests: 0, matchesDone: 0, matchesWaiting: 0, reviews: 0, trainerRuns: 0, autoConnected: false, firstReviewedMatch: null, challenge: "none" as const };
  return [
    {
      n: 1,
      title: "Find my best settings",
      text: "Your sens from a blind aim test, like at the eye doctor, so you can't lie to yourself. Crosshair and viewmodel from the pros.",
      done: s.sensTests > 0,
      status: s.sensTests > 0 ? `Done · ${s.sensTests} ${s.sensTests === 1 ? "test" : "tests"}` : "Not started · about 8 min",
      main: s.sensTests > 0 ? { label: "Get my config", href: "/config" } : { label: "Start the setup test", href: "/setup" },
      extra: s.sensTests > 0 ? { label: "Test again", href: "/setup" } : { label: "Just give me a config", href: "/config" },
    },
    {
      n: 2,
      title: "Read my stats, train my mistakes",
      text: "Your matches go through 8 checks. You get your top 3 problems and the drills that train them.",
      done: s.matchesDone > 0,
      status:
        s.matchesDone > 0
          ? `Done · ${s.matchesDone} ${s.matchesDone === 1 ? "match" : "matches"} read${s.trainerRuns ? ` · ${s.trainerRuns} drills played` : ""}`
          : s.matchesWaiting > 0
            ? `Reading ${s.matchesWaiting} ${s.matchesWaiting === 1 ? "match" : "matches"}…`
            : s.autoConnected
              ? "Connected · waiting for your next match"
              : "Needs a match · upload a demo or connect auto-fetch",
      main: { label: s.matchesDone > 0 ? "See my top 3 problems" : "Add a match", href: "/matches" },
      extra: { label: "Aim trainer", href: "/train" },
    },
    {
      n: 3,
      title: "Watch my demos like a coach",
      text: "Claude watches the whole match and pauses on the rounds a real coach would point at. Then it makes the video.",
      done: s.reviews > 0,
      status: s.reviews > 0 ? `Done · ${s.reviews} ${s.reviews === 1 ? "review" : "reviews"}` : s.matchesDone > 0 ? "Ready · open a match" : "After step 2",
      main: s.firstReviewedMatch
        ? { label: "Open my last review", href: `/matches/${s.firstReviewedMatch}` }
        : { label: "Pick a match to review", href: "/matches" },
    },
    {
      n: 4,
      title: "The challenge: before / after",
      text: "Your matches so far are the before. Train, play more, then reveal if your stats got better: yes or no.",
      done: s.challenge === "revealed",
      status:
        s.challenge === "revealed" ? "Revealed" : s.challenge === "running" ? "Running · result hidden" : s.matchesDone > 0 ? "Ready to start" : "Needs a match",
      main: { label: s.challenge === "running" ? "Open the challenge" : s.challenge === "revealed" ? "See my progress" : "Start the challenge", href: "/progress" },
    },
  ];
}

export default async function Home({ searchParams }: { searchParams: Promise<{ login?: string }> }) {
  const steamid = await currentSteamId();
  const { login } = await searchParams;
  const plan = steps(steamid ? planState(steamid) : null);
  const next = plan.find((s) => !s.done)?.n ?? null;
  return (
    <>
      <Header steamid={steamid} />
      <main className="page">
        <div className="hero-grid">
        <section className="hero">
          <p className="kicker">An AI coach for people who blame their settings</p>
          <h1>
            Your teammates already know.
            <br />
            <span className="hl">Now the AI does too.</span>
          </h1>
          <p>Find your real settings. Find your real mistakes. Find out it was never the settings.</p>
          {login === "failed" ? <p className="error">Steam login didn&apos;t work. Even the login whiffed. Try again.</p> : null}
          {steamid ? null : (
            <div className="row">
              <a className="steam-btn" href="/api/auth/steam">
                Log in with Steam
              </a>
              <Link className="linkbtn big-link" href="/config">
                Just give me a config
              </Link>
            </div>
          )}
          <p className="note">
            {steamid ? "Your plan is below. Results are saved to your Steam account." : "We only see your public Steam ID. We won't tell your teammates."}
          </p>
        </section>
        <HeroScope />
        </div>

        <h2 className="plan-h">{steamid ? "Your plan" : "The plan"}</h2>
        <ol className="plan">
          {plan.map((s) => (
            <li key={s.n} style={{ "--i": s.n } as React.CSSProperties} className={`plan-step${s.done && steamid ? " done" : ""}${steamid && s.n === next ? " next" : ""}`}>
              <span className="plan-n" aria-hidden="true">
                {s.done && steamid ? "✓" : s.n}
              </span>
              <div className="plan-body">
                <div className="plan-top">
                  <b>{s.title}</b>
                  {steamid ? <span className="plan-status">{s.n === next ? `Next · ${s.status}` : s.status}</span> : null}
                </div>
                <p>{s.text}</p>
                {steamid ? (
                  <div className="row">
                    <Link className={s.n === next ? "steam-btn" : "linkbtn big-link"} href={s.main.href}>
                      {s.main.label}
                    </Link>
                    {s.extra ? (
                      <Link className="plan-extra" href={s.extra.href}>
                        {s.extra.label}
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
        <p className="note foot">
          Nothing runs next to CS2. Everything happens before or after your match. VAC has nothing to say to you. Your teammates might.
        </p>
      </main>
    </>
  );
}
