/**
 * All the jokes live here (see TONE.md). Rule: roast the play, never the person; every joke rests on a real number.
 * Shared by server and client: no Date.now / Math.random here, pick lines with a seed.
 */

export function pick<T>(lines: readonly T[], seed: number | string): T {
  const s = typeof seed === "number" ? seed : [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return lines[Math.abs(Math.floor(s)) % lines.length];
}

export const RANKS = [
  { id: "silver", label: "Silver", line: "Respect for showing up. Genuinely." },
  { id: "gold-nova", label: "Gold Nova", line: "Ah. A Gold Nova. The natural habitat of 'my sens is off today'." },
  { id: "mg", label: "Master Guardian", line: "Master Guardian. Mastered nothing, guarding even less." },
  { id: "le", label: "Legendary Eagle", line: "Legendary Eagle. The legend is mostly about your excuses." },
  { id: "smfc", label: "Supreme / Global", line: "You're Supreme or Global and you're still here. Something is wrong and you know it." },
  { id: "premier-low", label: "Premier under 10k", line: "Under 10k. The numbers are low but the confidence is high." },
  { id: "premier-mid", label: "Premier 10k-20k", line: "10k to 20k. Good enough to blame teammates, not good enough to be right." },
  { id: "premier-high", label: "Premier 20k+", line: "20k+? Then why are you on a website made for Gold Novas? Are you lost?" },
  { id: "unranked", label: "Unranked / no idea", line: "Unranked. Schrödinger's Gold Nova." },
] as const;
export type RankId = (typeof RANKS)[number]["id"];

export const SENS_REACTIONS = {
  veryLow: "Under 0.8? You need a mousepad the size of a dining table. Respect.",
  low: "Low sens. Big arm movements. Your desk has seen things.",
  mid: "A normal sens. Suspiciously normal. We'll see.",
  high: "Above 2.5? Your crosshair has more caffeine than you do.",
  veryHigh: "That is not a sensitivity. That is a cry for help.",
} as const;

export function sensReaction(sens: number) {
  if (sens < 0.8) return SENS_REACTIONS.veryLow;
  if (sens < 1.4) return SENS_REACTIONS.low;
  if (sens <= 2.5) return SENS_REACTIONS.mid;
  if (sens <= 4) return SENS_REACTIONS.high;
  return SENS_REACTIONS.veryHigh;
}

export const LOADING = [
  "Reloading the AWP. Nobody here can use it, but still.",
  "Telling your teammates you're 'warming up'.",
  "Checking if it was the settings. (It's never the settings.)",
  "Calibrating disappointment.",
  "Counting your whiffs. This could take a while.",
  "Asking the bots to go easy on you.",
] as const;

/** Reaction after one test, from how it did compared with the player's other tests (ratio = score / their average). */
export function testReaction(drill: "flicks" | "tracking", ratio: number, accuracy: number, seed: number): string {
  const acc = Math.round(accuracy * 100);
  if (drill === "flicks") {
    if (ratio >= 1.12) return pick([`That was your best flick run. The bots felt it. ${acc}% accuracy.`, `Okay, that one was clean. Don't get used to it.`], seed);
    if (ratio <= 0.88) return pick([`${acc}% accuracy. The other ${100 - acc}% are still flying.`, `That was rough. The targets didn't even move and you still argued with them.`, `If this was a match, your teammate is already typing.`], seed);
    return pick([`${acc}% accuracy. Thoroughly average. Like a Gold Nova Tuesday.`, `Fine. Not good, not bad. Very 'I'll play one more'.`], seed);
  }
  if (ratio >= 1.12) return pick([`You stayed on target ${acc}% of the time. Your crosshair was in a committed relationship.`, `Smooth. Suspiciously smooth.`], seed);
  if (ratio <= 0.88) return pick([`On target ${acc}% of the time. The bot strafed once and you lost it emotionally.`, `That tracking looked like a shopping trolley with one bad wheel.`], seed);
  return pick([`On target ${acc}% of the time. You followed it like a fan, not a stalker. Fine.`, `Average tracking. The bot barely noticed you.`], seed);
}

/** Headline on the result screen. */
export function sensVerdict(o: { oldSens: number; newSens: number; spread: number }): { title: string; body: string } {
  const diff = Math.abs(o.newSens - o.oldSens) / o.oldSens;
  if (o.spread < 0.06) {
    return {
      title: "It was never the settings.",
      body: `All your tests scored within ${Math.max(1, Math.round(o.spread * 100))}% of each other. Your sens is fine. Your aim is the part that needs work. Sorry, we checked.`,
    };
  }
  if (diff < 0.04) {
    return {
      title: "Your sens was already right.",
      body: "We moved it a tiny bit so you feel like something happened. The excuse is gone now. Good luck.",
    };
  }
  const dir = o.newSens > o.oldSens ? "higher" : "lower";
  return {
    title: `Go ${Math.round(diff * 100)}% ${dir}.`,
    body: `You aimed best around ${o.newSens.toFixed(2)}. That ${Math.abs(o.newSens - o.oldSens).toFixed(2)} difference was definitely why you lost every aim duel since 2019. (It wasn't. But it helps a bit.)`,
  };
}

export const CONFIG_LINES = {
  intro: "Paste this into the console. Yes, the ~ key. No, it won't make you good by itself.",
  autoexec: "Or download it as a file, so it survives the next CS2 update that resets everything.",
  crosshair: "Every pro crosshair we could find. Pick one. It copies their crosshair, not their aim.",
  viewmodel: "Where your gun sits on screen. It changes nothing about your aim. CS2 default is fine, or copy a pro.",
  audio: "Turn the useless sounds off, so you can hear the footsteps you'll ignore anyway.",
  video: "We can't set these for you. Valve keeps video settings in the menu.",
} as const;

/**
 * Match report lines, one set per detector. Placeholders: {v} the formatted value, {n} the count, {s} the sample,
 * {k} = s - n (the other part). Pattern per TONE.md: number → joke. The fix is separate (problems.ts).
 */
export const PROBLEM_LINES: Record<string, readonly string[]> = {
  crosshair_placement: [
    "When an enemy shows up, your crosshair is {v} away from their head. They walk in, you go find them.",
    "{v} off the head on first sight. Your crosshair isn't placed. It's parked.",
    "Your crosshair starts {v} from where the enemy appears. The enemy appreciates the head start.",
  ],
  time_to_damage: [
    "{v} from seeing an enemy to hurting them. They have time to check their phone.",
    "First damage takes {v}. In CS2 that is a long time to stare at someone.",
    "You need {v} to land damage. The enemy needed less. That's the whole story.",
  ],
  moving_shots: [
    "{v} of your bullets were fired while running. CS2 is not that kind of shooter.",
    "{v} of your shots happened mid-run. Those bullets had no intention of hitting anything.",
    "You shot while moving {v} of the time. Counter-strafing called. You let it go to voicemail.",
  ],
  spray: [
    "After bullet 5 you hit {v} of your spray. The rest decorated the wall.",
    "Long sprays: {v} hit. The pattern goes up. Your mouse didn't get the message.",
    "Your spray after the first 5 bullets lands {v} of the time. That's not a spray, that's a rumour.",
  ],
  untraded_deaths: [
    "{n} of your {s} deaths were never traded. Nobody was close enough to care.",
    "{v} of your deaths went untraded. You keep dying in places your team can't reach.",
    "{n} deaths, no trade. Your teammates heard about it on the scoreboard.",
  ],
  dry_deaths: [
    "{n} of {s} deaths happened with no flash, smoke or molly from you or your team nearby. Dry peeks.",
    "{v} of your deaths came without any utility in the area. Brave. Not smart, but brave.",
    "You took {n} fights with zero utility around. The grenades stayed in the backpack, safe and warm.",
  ],
  wasted_utility: [
    "{n} of your {s} grenades did nothing. No blind, no damage. Pure atmosphere.",
    "{v} of your flashes, HEs and mollies hit nobody. Expensive fireworks.",
    "{n} grenades thrown, nothing hit. The enemy didn't even notice.",
  ],
  economy: [
    "{n} rounds where your buy didn't match the team. Five players, two economies.",
    "In {n} rounds you bought alone or saved while the team bought. Economy is a team sport.",
    "{n} rounds out of sync with your team's money. The AWP can wait. It won't.",
  ],
};

export const REPORT_LINES = {
  clean: "Nothing here is a disaster. Which is suspicious. Upload another one.",
  thin: "Short match, few numbers. The AI wants more evidence before it judges you. Upload a full match.",
  parsing: [
    "Reading your demo. Every round. Even that one.",
    "Counting the bullets that missed. This takes a while.",
    "Checking where your teammates were when you died. Nowhere near, probably.",
    "Looking for the utility you threw. Still looking.",
  ],
  not_in_demo: "You're not in this demo. Upload a match you actually played. Watching others doesn't count.",
  failed: "This demo broke the parser. Not your fault. This time.",
  busy: "The server is busy. Try again in a minute.",
} as const;

export const REVIEW_LINES = {
  cta: "Let the AI watch your key rounds. It will be honest. You were warned.",
  running: [
    "The AI is watching your rounds. It paused twice already.",
    "Reviewing your decisions. Some of them were decisions.",
    "Rewinding the round where you peeked alone. Again.",
    "Writing notes. Using small words.",
  ],
  failed: "The review broke. Try again in a minute.",
  budget: "The AI coach is out of budget this month. It needs a break from watching demos too.",
  limit: "That's enough reviews for today. Play a match, then come back.",
} as const;
