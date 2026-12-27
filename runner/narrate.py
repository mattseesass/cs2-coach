"""Narration script for the video, written by Claude from the match review (subscription route, no API cost).
Never print the text: so the player can react to the finished video without spoilers."""
from __future__ import annotations

import json

from common import COACH, ask_claude

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["title", "intro", "clips", "outro"],
    "properties": {
        "title": {"type": "string", "description": "Video title card, max 7 words."},
        "intro": {"type": "string", "description": "Spoken intro, 20-40 words."},
        "clips": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["round", "setup", "freeze", "caption"],
                "properties": {
                    "round": {"type": "integer"},
                    "setup": {"type": "string", "description": "Spoken while the clip plays up to the pause, 8-22 words. Sets up what is about to happen without giving it away."},
                    "freeze": {"type": "string", "description": "Spoken on the frozen frame, 15-40 words: what went wrong (or right), the joke, then the fix."},
                    "caption": {"type": "string", "description": "Big on-screen text on the freeze frame, max 6 words."},
                },
            },
        },
        "outro": {"type": "string", "description": "Spoken outro, 20-40 words: the one thing to work on, and a short sign-off."},
    },
}

SYSTEM = """You write the voice-over for a short YouTube breakdown of one Counter-Strike 2 match.
The voice is the player's own (their cloned voice, or a stock voice, reads your script). Write in the FIRST PERSON:
they roast their own gameplay and read what their AI coach found. Deadpan, short sentences, self-aware.

Rules:
- Roast the play, never the person. Aim, crosshair, decisions, utility, economy. Nothing about looks, money, country, gender.
- Every joke comes from a real fact or number in the data. Never invent kills, callouts, weapons or numbers.
- Each freeze line ends with something useful (what to do next time).
- Spoken English: no emojis, no hashtags, no stage directions, no brackets, no lists. Numbers as a speaker says them.
- Keep to the word limits: the timing of the edit depends on them.
- Running gags you may use once each at most: Gold Nova; "it was never the settings"; the teammate who has to trade me; "the AI has seen enough".
- One clip per round given, same order, using the round numbers given."""


def write_script(detail: dict, review: dict, rounds: list[int]) -> dict:
    p = detail["player"]
    summary = {
        "map": detail.get("map"),
        "score": detail.get("score"),
        "player": {k: p.get(k) for k in ("name", "kills", "deaths", "adr", "hs_pct", "reaction_ms")},
        "top_problems": [
            {"detector": d.get("key") or d.get("id"), "value": d.get("value"), "severity": d.get("severity")}
            for d in sorted(detail.get("detectors", []), key=lambda d: -(d.get("severity") or 0))[:3]
        ] if isinstance(detail.get("detectors"), list) else detail.get("detectors"),
    }
    picked = [r for r in review["rounds"] if r["round"] in rounds]
    tone = (COACH / "TONE.md").read_text(encoding="utf-8")[:3000]
    prompt = (
        f"Tone guide of the site (for flavour):\n{tone}\n\n"
        f"Match summary:\n{json.dumps(summary, ensure_ascii=False)}\n\n"
        f"Coach review (headline, patterns, focus):\n{json.dumps({k: review.get(k) for k in ('headline', 'patterns', 'focus')}, ensure_ascii=False)}\n\n"
        f"Rounds to narrate, in this order (round, title, verdict, what happened, mistake, fix, coach roast):\n"
        f"{json.dumps([{k: r.get(k) for k in ('round', 'title', 'verdict', 'what_happened', 'mistake', 'fix', 'roast')} for r in picked], ensure_ascii=False)}\n\n"
        "Write the script."
    )
    out = ask_claude(SYSTEM, prompt, SCHEMA)
    by_round = {c["round"]: c for c in out["clips"]}
    missing = [r for r in rounds if r not in by_round]
    if missing:
        raise RuntimeError(f"script misses rounds {missing}")
    out["clips"] = [by_round[r] for r in rounds]
    return out
