"""CS2 Coach demo parser ("coach mode"): one player's mistakes, per-round events and a 2D replay track.

Usage: python -m coach.parse <demo.dem|.dem.bz2> --steamid <SteamID64> --out <result.json>
       python -m coach.parse <demo> --list-players      (prints the players in the demo as JSON)

Detector numbers are compared with rules of thumb (THRESHOLDS), not with other players yet.
"""
from __future__ import annotations

import argparse
import copy
import bz2
import gzip
import json
import math
import os
import shutil
import sys
import tempfile
import time
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path

import numpy as np
from demoparser2 import DemoParser

from .vendor import aim

PARSER_VERSION = 3  # 2: z in replay frames, killer_pos in deaths; 3: player rank (Premier rating etc.)
TICKRATE = 64
TRADE_TICKS = 3 * TICKRATE          # spec: a teammate kills your killer within ~3 s
UTILITY_WINDOW = 3 * TICKRATE       # utility counted as "support" for a death if it went off in the 3 s before
UTILITY_RADIUS = 1500.0             # ... and within ~29 m of the player
FLASH_MIN_BLIND = 1.0               # a flash "worked" if it blinded an enemy for at least 1 s
BURST_GAP_TICKS = 10                # shots closer than ~156 ms belong to one spray
SPRAY_FROM_BULLET = 6               # spec: hits per burst beyond bullet 5
REPLAY_STEP = 16                    # 4 positions per second for the 2D replay
ECON_SAMPLE_DELAY = 3 * TICKRATE    # read money/equipment 3 s after the freeze time ends

# Max running speed per weapon (u/s). Shots are accurate below ~34% of it (CS2 rule of thumb).
MAX_SPEED = {"ak47": 215, "galilar": 215, "sg556": 210, "aug": 220, "famas": 220, "m4a1": 225, "m4a1_silencer": 225,
             "awp": 200, "ssg08": 230, "g3sg1": 215, "scar20": 215, "deagle": 230, "revolver": 180,
             "m249": 195, "negev": 150, "nova": 220, "xm1014": 215, "mag7": 225, "sawedoff": 210,
             "mp9": 240, "mac10": 240, "mp7": 220, "mp5sd": 235, "ump45": 230, "p90": 230, "bizon": 240}
DEFAULT_SPEED = 240  # pistols
ACCURATE_FRACTION = 0.34
AUTO_WEAPONS = {"ak47", "galilar", "sg556", "aug", "famas", "m4a1", "m4a1_silencer", "m249", "negev",
                "mp9", "mac10", "mp7", "mp5sd", "ump45", "p90", "bizon", "cz75a"}
NOT_GUNS = {"knife", "knife_t", "bayonet", "hegrenade", "flashbang", "smokegrenade", "molotov", "incgrenade",
            "decoy", "c4", "taser", "healthshot", "inferno", "world"}

# Rules of thumb: value at "fine" (severity 0) and at "this is costing you" (severity 1).
# (good, bad) per detector. Calibrated 21 Nov 2026 on 50 players in 5 demos (10 pros, 40 MM/FACEIT), see
# calibration_report.py: "good" sits near the pro median, "bad" near the worst 10%. Trades, dry deaths and
# utility are high for everyone (pros included), so their limits are high too.
THRESHOLDS = {
    "crosshair_placement": (2.3, 5.5),      # degrees off the head when an enemy appears (median)
    "time_to_damage": (400.0, 800.0),       # ms from enemy visible to first damage (median)
    "moving_shots": (0.18, 0.38),           # share of gun shots fired while too fast to be accurate
    "spray": (0.20, 0.06),                  # hit rate of bullets 6+ in sprays at a real target (higher is better)
    "untraded_deaths": (0.80, 1.00),        # share of deaths nobody traded within 3 s
    "dry_deaths": (0.70, 1.00),             # share of deaths with no team utility nearby just before
    "wasted_utility": (0.65, 0.95),         # share of flashes / HE / molotovs that blinded or hurt no enemy
    "economy": (0.0, 0.15),                 # share of rounds with a buy that broke the team's buy
}
UTILITY_KIND = {"flashbang_detonate": "flash", "smokegrenade_detonate": "smoke", "hegrenade_detonate": "he",
                "inferno_startburn": "molotov"}
MIN_SAMPLE = {"crosshair_placement": 8, "time_to_damage": 8, "moving_shots": 40, "spray": 15,
              "untraded_deaths": 8, "dry_deaths": 8, "wasted_utility": 6, "economy": 8}


def _w(name) -> str:
    s = str(name or "").lower()
    return s[7:] if s.startswith("weapon_") else s


def _sid(v) -> str | None:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return None
    s = str(v).split(".")[0]
    return s if s.isdigit() and s != "0" else None


def _records(df) -> list[dict]:
    if df is None or len(df) == 0:
        return []
    return df.to_dict("records")


@contextmanager
def plain_demo(path: Path):
    with open(path, "rb") as f:
        magic = f.read(3)
    opener = bz2.open if magic == b"BZh" else gzip.open if magic[:2] == bytes([0x1F, 0x8B]) else None
    if opener is None:
        yield path
        return
    fd, tmp = tempfile.mkstemp(suffix=".dem")
    try:
        with os.fdopen(fd, "wb") as out, opener(path, "rb") as src:
            shutil.copyfileobj(src, out, length=4 * 1024 * 1024)
        yield Path(tmp)
    finally:
        os.unlink(tmp)


def severity(key: str, value: float | None) -> float | None:
    if value is None:
        return None
    good, bad = THRESHOLDS[key]
    s = (value - good) / (bad - good)
    return round(min(1.0, max(0.0, s)), 3)


def list_players(p: DemoParser) -> list[dict]:
    info = p.parse_player_info()
    return [{"steamid": _sid(r["steamid"]), "name": r["name"], "team": int(r["team_number"]) if r["team_number"] == r["team_number"] else None}
            for r in _records(info) if _sid(r["steamid"])]


# --------------------------------------------------------------------------- rounds

def find_rounds(ev: dict) -> list[dict]:
    starts = [int(r["tick"]) for r in ev["round_announce_match_start"]] or [int(r["tick"]) for r in ev["begin_new_match"]]
    match_start = max(starts) if starts else 0
    freeze = sorted({int(r["tick"]) for r in ev["round_freeze_end"] if int(r["tick"]) >= match_start})
    ends = sorted({int(r["tick"]) for r in ev["round_officially_ended"]})
    rounds = []
    for i, f in enumerate(freeze):
        nxt = freeze[i + 1] if i + 1 < len(freeze) else None
        end = next((e for e in ends if e > f and (nxt is None or e <= nxt)), None)
        if end is None:
            end = nxt if nxt is not None else None
        if end is None:
            # The match's final round has no round_officially_ended: the match ends instead. End it at the win panel
            # (scores are final there), or a second after round_end. No end at all = the demo stops mid-round.
            panel = next((int(r["tick"]) for r in ev.get("cs_win_panel_match", []) if int(r["tick"]) > f), None)
            rend = next((int(r["tick"]) for r in ev.get("round_end", []) if int(r["tick"]) > f), None)
            end = panel if panel is not None else (rend + 64 if rend is not None else None)
        if end is None:
            continue  # unfinished last round
        rounds.append({"number": len(rounds) + 1, "live_start": f, "end": end})
    return rounds


def round_of(rounds, tick: int):
    for r in rounds:
        if r["live_start"] <= tick <= r["end"]:
            return r
    return None


# --------------------------------------------------------------------------- main analysis

class NotInDemo(Exception):
    """The requested player is not in this demo (exit code 3)."""


def load(path: Path) -> dict:
    """Parse the demo once. analyse() can then score any number of players from the same data."""
    t0 = time.time()
    with plain_demo(path) as dem:
        p = DemoParser(str(dem))
        header = p.parse_header()
        map_name = header.get("map_name")
        players = list_players(p)
        names = {pl["steamid"]: pl["name"] for pl in players}

        wanted = ["player_death", "player_hurt", "weapon_fire", "player_blind", "flashbang_detonate",
                  "hegrenade_detonate", "smokegrenade_detonate", "inferno_startburn", "round_freeze_end",
                  "round_officially_ended", "round_announce_match_start", "begin_new_match", "bomb_planted",
                  "round_end", "cs_win_panel_match"]
        have = set(p.list_game_events())
        ev = {name: [] for name in wanted}
        for name, df in p.parse_events([w for w in wanted if w in have]):
            ev[name] = _records(df)

        rounds = find_rounds(ev)
        if not rounds:
            raise ValueError("no finished rounds after the match start")
        live_windows = [(r["live_start"], r["end"]) for r in rounds]

        # Positions + view for every live tick (all players): aim, speed, trades, replay.
        tick_list = sorted({t for a, b in live_windows for t in range(a, b + 1)})
        df = p.parse_ticks(["X", "Y", "Z", "pitch", "yaw", "is_alive", "duck_amount", "team_num"], ticks=tick_list)
        df["steamid"] = df["steamid"].astype(str)

        # Money and equipment once per round, plus team scores at each round end.
        econ_ticks = sorted({min(r["live_start"] + ECON_SAMPLE_DELAY, r["end"]) for r in rounds})
        econ = p.parse_ticks(["balance", "current_equip_value", "cash_spent_this_round", "team_num", "is_alive"], ticks=econ_ticks)
        econ["steamid"] = econ["steamid"].astype(str)
        score_ticks = sorted({r["end"] for r in rounds} | {rounds[0]["live_start"]})
        scores = p.parse_ticks(["team_rounds_total", "team_num"], ticks=score_ticks)
        scores["steamid"] = scores["steamid"].astype(str)

        # Flash results: many demos have no player_blind event, so read each player's flash_duration
        # on the tick before, at and after every flash. A fresh, longer duration = blinded by that flash.
        flash_ticks = sorted({int(u["tick"]) + k for u in ev["flashbang_detonate"]
                              if round_of(rounds, int(u["tick"])) is not None for k in (-1, 0, 1)})
        flash = p.parse_ticks(["flash_duration", "team_num"], ticks=flash_ticks) if flash_ticks else None
        if flash is not None:
            flash["steamid"] = flash["steamid"].astype(str)

        # Rank at the end of the match: rating before it, and what it becomes after a win / loss / tie.
        ranks = {}
        try:
            rk = p.parse_ticks(["rank", "comp_rank_type", "comp_wins", "rank_if_win", "rank_if_loss", "rank_if_tie"],
                               ticks=[rounds[-1]["end"]])
            for row in _records(rk):
                ranks[str(row["steamid"])] = row
        except Exception:  # older demos without these props: no rank, the rest still works
            pass
    return {"ranks": ranks, "flash": flash, "t0": t0, "map_name": map_name, "players": players, "names": names, "ev": ev, "rounds": rounds,
            "live_windows": live_windows, "df": df, "econ": econ, "scores": scores}


def analyse(path: Path | None, steamid: str, with_aim: bool = True, data: dict | None = None) -> dict:
    data = data or load(path)
    t0 = time.time() if "t0" not in data or path is None else data["t0"]
    map_name, names, ev = data["map_name"], data["names"], data["ev"]
    live_windows, df, econ, scores = data["live_windows"], data["df"], data["econ"], data["scores"]
    flash_df = data["flash"]
    rounds = copy.deepcopy(data["rounds"])  # per-player fields (side, won, econ) must not leak between players
    if steamid not in names:
        raise NotInDemo("player not in demo")

    # ---- arrays: per steamid, positions indexed by tick
    pos = {}
    for sid, g in df.groupby("steamid"):
        g = g.sort_values("tick")
        pos[sid] = {
            "tick": g["tick"].to_numpy(),
            "x": g["X"].to_numpy(dtype=float), "y": g["Y"].to_numpy(dtype=float), "z": g["Z"].to_numpy(dtype=float),
            "yaw": g["yaw"].to_numpy(dtype=float),
            "alive": g["is_alive"].fillna(False).to_numpy(dtype=bool),
            "team": g["team_num"].to_numpy(dtype=float),
        }

    def at(sid, tick):
        a = pos.get(sid)
        if a is None:
            return None
        i = np.searchsorted(a["tick"], tick)
        if i >= len(a["tick"]) or a["tick"][i] != tick:
            return None
        return i

    def team_at(sid, tick) -> int | None:
        i = at(sid, tick)
        if i is None:
            return None
        t = a_team = pos[sid]["team"][i]
        return int(t) if t == t else None

    def speed(sid, tick) -> float | None:
        a = pos.get(sid)
        i = at(sid, tick)
        if a is None or i is None or i == 0 or a["tick"][i - 1] != tick - 1:
            return None
        return math.hypot(a["x"][i] - a["x"][i - 1], a["y"][i] - a["y"][i - 1]) * TICKRATE

    def xy(sid, tick):
        i = at(sid, tick)
        if i is None:
            return None
        a = pos[sid]
        return (a["x"][i], a["y"][i], a["z"][i])

    me = steamid
    # Team per round (2 = T, 3 = CT), from the first live tick.
    for r in rounds:
        r["side"] = team_at(me, r["live_start"]) or team_at(me, r["live_start"] + 64)

    # Round winners: the players whose own team score went up. Scores follow the players, not the side, so this
    # stays right across the half-time side swap (keying by side would credit round 13 to the wrong team).
    score_by_tick = defaultdict(dict)  # tick -> steamid -> (team_num, team_rounds_total)
    for row in _records(scores):
        tn, tot = row.get("team_num"), row.get("team_rounds_total")
        if tn == tn and tn in (2, 3) and tot == tot and tot is not None:
            score_by_tick[int(row["tick"])][str(row["steamid"])] = (int(tn), int(tot))
    prev = score_by_tick.get(rounds[0]["live_start"], {})
    for r in rounds:
        cur = score_by_tick.get(r["end"], {})
        # The last round of a half ends after the side swap, so never read the side at the end tick: did MY
        # team's score go up? Then the winner is the side I played this round.
        if me in cur and (me in prev or r is rounds[0]):
            r["won"] = cur[me][1] > (prev[me][1] if me in prev else 0)
            r["winner_side"] = r["side"] if r["won"] else ({2: 3, 3: 2}.get(r["side"]) if r["side"] else None)
        else:
            r["won"], r["winner_side"] = None, None
        prev = {**prev, **cur}

    in_live = lambda t: round_of(rounds, int(t)) is not None
    deaths = [d for d in ev["player_death"] if in_live(d["tick"])]
    hurts = [h for h in ev["player_hurt"] if in_live(h["tick"])]
    fires = [f for f in ev["weapon_fire"] if in_live(f["tick"])]

    def teammates(tick) -> set[str]:
        t = team_at(me, tick)
        return {s for s in pos if s != me and team_at(s, tick) == t} if t else set()

    def enemies(tick) -> set[str]:
        t = team_at(me, tick)
        return {s for s in pos if team_at(s, tick) not in (None, t)} if t else set()

    # ---- basic stats
    my_kills = [d for d in deaths if _sid(d["attacker_steamid"]) == me and _sid(d["user_steamid"]) != me]
    my_deaths = [d for d in deaths if _sid(d["user_steamid"]) == me]
    my_dmg = sum(min(int(h["dmg_health"] or 0), 100) for h in hurts
                 if _sid(h["attacker_steamid"]) == me and _sid(h["user_steamid"]) in enemies(int(h["tick"])))
    hs = sum(1 for d in my_kills if d.get("headshot"))

    # ---- detector: shooting while moving
    shots, moving = 0, 0
    my_fires = []
    for f in fires:
        if _sid(f["user_steamid"]) != me:
            continue
        w = _w(f["weapon"])
        if w in NOT_GUNS or w.startswith("knife"):
            continue
        my_fires.append((int(f["tick"]), w))
        v = speed(me, int(f["tick"]))
        if v is None:
            continue
        shots += 1
        if v > ACCURATE_FRACTION * MAX_SPEED.get(w, DEFAULT_SPEED):
            moving += 1
    moving_rate = moving / shots if shots else None

    # ---- detector: spray control (bullets 6+ of auto-weapon sprays)
    my_hits = sorted(int(h["tick"]) for h in hurts if _sid(h["attacker_steamid"]) == me
                     and _w(h["weapon"]) not in NOT_GUNS and _sid(h["user_steamid"]) in enemies(int(h["tick"])))
    hit_ticks = np.array(my_hits, dtype=np.int64)

    def hit_near(t):
        if not len(hit_ticks):
            return False
        i = np.searchsorted(hit_ticks, t)
        return i < len(hit_ticks) and hit_ticks[i] - t <= 2

    # Only sprays at a real target count: at least one of the first 5 bullets hit. Spam through smokes and
    # walls would otherwise read as bad spray control.
    late_shots, late_hits, burst, last_t, last_w, early_hit = 0, 0, 0, None, None, False
    for t, w in sorted(my_fires):
        burst = burst + 1 if (last_t is not None and w == last_w and t - last_t <= BURST_GAP_TICKS) else 1
        last_t, last_w = t, w
        if burst == 1:
            early_hit = False
        if burst < SPRAY_FROM_BULLET:
            early_hit = early_hit or hit_near(t)
        elif w in AUTO_WEAPONS and early_hit:
            late_shots += 1
            late_hits += 1 if hit_near(t) else 0
    spray_rate = late_hits / late_shots if late_shots else None

    # ---- detectors: untraded deaths, spacing, dry deaths
    utility_events = []
    for name in ("flashbang_detonate", "smokegrenade_detonate", "hegrenade_detonate", "inferno_startburn"):
        for u in ev[name]:
            if u.get("x") is None:
                continue
            utility_events.append({"kind": UTILITY_KIND[name],
                                   "tick": int(u["tick"]), "by": _sid(u["user_steamid"]),
                                   "x": float(u["x"]), "y": float(u["y"]), "z": float(u["z"])})

    death_rows = []
    untraded, dry = 0, 0
    for d in my_deaths:
        t = int(d["tick"])
        killer = _sid(d["attacker_steamid"])
        mates = teammates(t - 1)
        traded = killer is not None and any(
            _sid(k["user_steamid"]) == killer and _sid(k["attacker_steamid"]) in mates and t <= int(k["tick"]) <= t + TRADE_TICKS
            for k in deaths)
        me_pos = xy(me, t - 1) or xy(me, t - 2)
        near_mate = None
        for s in mates:
            i = at(s, t - 1)
            if i is not None and pos[s]["alive"][i] and me_pos:
                dd = math.dist(me_pos[:2], (pos[s]["x"][i], pos[s]["y"][i]))
                near_mate = dd if near_mate is None else min(near_mate, dd)
        support = any(u["by"] in mates | {me} and t - UTILITY_WINDOW <= u["tick"] <= t and me_pos
                      and math.dist(me_pos, (u["x"], u["y"], u["z"])) <= UTILITY_RADIUS for u in utility_events)
        untraded += 0 if traded else 1
        dry += 0 if support else 1
        death_rows.append({"tick": t, "round": round_of(rounds, t)["number"], "killer": killer, "killer_name": names.get(killer),
                           "weapon": _w(d["weapon"]), "traded": traded, "team_utility_before": support,
                           "nearest_teammate_units": None if near_mate is None else round(near_mate)})
    untraded_rate = untraded / len(my_deaths) if my_deaths else None
    dry_rate = dry / len(my_deaths) if my_deaths else None

    # ---- detector: wasted utility (flash blinded no enemy >= 1 s; HE / molotov did no damage). Smokes not judged.
    flash_at = defaultdict(dict)  # tick -> steamid -> flash_duration
    if flash_df is not None:
        for row in flash_df[["tick", "steamid", "flash_duration"]].itertuples(index=False):
            v = float(row.flash_duration) if row.flash_duration == row.flash_duration else 0.0
            flash_at[int(row.tick)][row.steamid] = v

    def blinded_enemies(t: int) -> int:
        """Enemies whose flash time jumped to >= FLASH_MIN_BLIND when the flash at tick t went off."""
        foes = enemies(t)
        n = 0
        for s in foes:
            before = flash_at[t - 1].get(s, 0.0)
            after = max(flash_at[t].get(s, 0.0), flash_at[t + 1].get(s, 0.0))
            n += 1 if after >= FLASH_MIN_BLIND and after > before + 0.05 else 0
        return n
    dmg_by_weapon_tick = defaultdict(list)
    for h in hurts:
        if _sid(h["attacker_steamid"]) == me and _sid(h["user_steamid"]) in enemies(int(h["tick"])):
            dmg_by_weapon_tick[_w(h["weapon"])].append(int(h["tick"]))
    nades, wasted, util_rows = 0, 0, []
    for u in utility_events:
        if u["by"] != me or not in_live(u["tick"]):
            continue
        if u["kind"] == "flash":
            useful = blinded_enemies(u["tick"]) > 0
        elif u["kind"] == "he":
            useful = any(abs(t - u["tick"]) <= 2 for t in dmg_by_weapon_tick["hegrenade"])
        elif u["kind"] == "molotov":
            useful = any(u["tick"] <= t <= u["tick"] + 7 * TICKRATE for t in dmg_by_weapon_tick["inferno"])
        else:
            util_rows.append({**u, "round": round_of(rounds, u["tick"])["number"], "useful": None})
            continue
        nades += 1
        wasted += 0 if useful else 1
        util_rows.append({**u, "round": round_of(rounds, u["tick"])["number"], "useful": useful})
    wasted_rate = wasted / nades if nades else None

    # ---- detector: economy (broke the team's buy)
    econ_rows = defaultdict(dict)
    for row in _records(econ):
        econ_rows[int(row["tick"])][str(row["steamid"])] = row
    half = max(1, len(rounds) // 2) if len(rounds) > 12 else 12
    bad_buys, econ_round_rows = 0, []
    for r in rounds:
        t = min(r["live_start"] + ECON_SAMPLE_DELAY, r["end"])
        rows = econ_rows.get(t, {})
        mine = rows.get(me)
        if not mine or mine.get("team_num") != mine.get("team_num"):
            continue
        tn = mine["team_num"]
        mates = [v for s, v in rows.items() if s != me and v.get("team_num") == tn]
        if not mates:
            continue
        equip = float(mine.get("current_equip_value") or 0)
        money_before = float(mine.get("balance") or 0) + float(mine.get("cash_spent_this_round") or 0)
        team_avg = sum(float(v.get("current_equip_value") or 0) for v in mates) / len(mates)
        pistol = r["number"] in (1, 13)
        verdict = None
        if not pistol and equip >= 3000 and team_avg < 1500:
            verdict = "bought alone"
        elif not pistol and equip < 1600 and team_avg >= 3500 and money_before >= 3700:
            verdict = "saved while the team bought"
        bad_buys += 1 if verdict else 0
        econ_round_rows.append({"round": r["number"], "equip": round(equip), "team_avg_equip": round(team_avg),
                                "money_before": round(money_before), "mistake": verdict})
        r["econ"] = econ_round_rows[-1]
    econ_rate = bad_buys / len(econ_round_rows) if econ_round_rows else None

    # ---- aim (crosshair placement, reaction, time to damage) via ZeroStrike's line-of-sight engine
    aim_row = {}
    if with_aim:
        team_of = {}
        for s in pos:
            t = team_at(s, rounds[0]["live_start"]) or team_at(s, rounds[0]["live_start"] + 64)
            if t:
                team_of[s] = "A" if t == team_at(me, rounds[0]["live_start"]) else "B"
        # Teams swap sides at half time; ZeroStrike's engine only needs "same team or not", which stays the same.
        smokes = aim.smoke_list(ev["smokegrenade_detonate"])
        aim_df = df.rename(columns={})
        aim_row = aim.compute(map_name, aim_df, live_windows, aim.damage_index(hurts, team_of), team_of, smokes, only=me).get(me, {})

    detectors = []

    def add(key, value, sample, unit, extra=None):
        ok = value is not None and sample >= MIN_SAMPLE[key]
        detectors.append({"id": key, "value": None if value is None else round(float(value), 4), "unit": unit,
                          "sample": sample, "enough_data": ok, "severity": severity(key, value) if ok else None,
                          **(extra or {})})

    add("crosshair_placement", aim_row.get("crosshair_deg"), aim_row.get("engagements", 0), "deg",
        {"note": None if aim_row else "no map geometry for this map"})
    add("time_to_damage", aim_row.get("ttd_ms"), aim_row.get("engagements", 0), "ms",
        {"reaction_ms": aim_row.get("reaction_ms")})
    add("moving_shots", moving_rate, shots, "share", {"moving": moving})
    add("spray", spray_rate, late_shots, "share", {"hits": late_hits})
    add("untraded_deaths", untraded_rate, len(my_deaths), "share", {"untraded": untraded})
    add("dry_deaths", dry_rate, len(my_deaths), "share", {"dry": dry})
    add("wasted_utility", wasted_rate, nades, "share", {"wasted": wasted})
    add("economy", econ_rate, len(econ_round_rows), "share", {"mistakes": bad_buys})

    # ---- per-round summary for the review (step 4)
    round_rows = []
    for r in rounds:
        a, b = r["live_start"], r["end"]
        round_rows.append({
            "number": r["number"], "side": {2: "T", 3: "CT"}.get(r["side"]), "won": r["won"],
            "kills": [{"tick": int(d["tick"]), "victim": names.get(_sid(d["user_steamid"])), "weapon": _w(d["weapon"]),
                       "headshot": bool(d.get("headshot"))} for d in my_kills if a <= int(d["tick"]) <= b],
            "death": next((x for x in death_rows if x["round"] == r["number"]), None),
            "damage": sum(min(int(h["dmg_health"] or 0), 100) for h in hurts if _sid(h["attacker_steamid"]) == me
                          and a <= int(h["tick"]) <= b and _sid(h["user_steamid"]) in enemies(int(h["tick"]))),
            "utility": [{"kind": u["kind"], "tick": u["tick"], "useful": u["useful"]} for u in util_rows if u["round"] == r["number"]],
            "econ": r.get("econ"),
            "start_tick": a, "end_tick": b,
        })

    # ---- 2D replay track: every player, 4 per second, live time only (rounded to whole units)
    replay = {"step": REPLAY_STEP, "frame": ["steamid", "team", "x", "y", "yaw", "z"], "players": {s: {"name": names.get(s)} for s in pos}, "rounds": []}
    for r in rounds:
        frames = []
        for t in range(r["live_start"], r["end"] + 1, REPLAY_STEP):
            fr = []
            for s in pos:
                i = at(s, t)
                if i is None:
                    continue
                a = pos[s]
                if not a["alive"][i] or not np.isfinite(a["x"][i]):
                    continue
                fr.append([s, int(a["team"][i]) if a["team"][i] == a["team"][i] else 0, round(a["x"][i]), round(a["y"][i]),
                           round(a["yaw"][i]) if np.isfinite(a["yaw"][i]) else 0,
                           round(a["z"][i]) if np.isfinite(a["z"][i]) else 0])
            frames.append([t, fr])
        replay["rounds"].append({
            "number": r["number"], "frames": frames,
            "deaths": [{"tick": int(d["tick"]), "victim": _sid(d["user_steamid"]), "killer": _sid(d["attacker_steamid"]),
                        "weapon": _w(d["weapon"]), "headshot": bool(d.get("headshot")),
                        "pos": [round(v) for v in (xy(_sid(d["user_steamid"]), int(d["tick"]) - 1) or (0, 0, 0))],
                        "killer_pos": [round(v) for v in (xy(_sid(d["attacker_steamid"]), int(d["tick"]) - 1) or (0, 0, 0))]}
                       for d in deaths if r["live_start"] <= int(d["tick"]) <= r["end"]],
            "utility": [{"kind": u["kind"], "tick": u["tick"], "by": u["by"], "pos": [round(u["x"]), round(u["y"]), round(u["z"])]}
                        for u in utility_events if r["live_start"] <= u["tick"] <= r["end"]],
        })

    won_rounds = sum(1 for r in rounds if r["won"])
    lost_rounds = sum(1 for r in rounds if r["won"] is False)
    return {
        "rank": rank_of(data.get("ranks", {}).get(me), won_rounds, lost_rounds),
        "parser_version": PARSER_VERSION,
        "map": map_name,
        "rounds_played": len(rounds),
        "score": {"won": won_rounds, "lost": lost_rounds},
        "player": {"steamid": me, "name": names.get(me), "kills": len(my_kills), "deaths": len(my_deaths),
                   "adr": round(my_dmg / len(rounds), 1), "hs_pct": round(100 * hs / len(my_kills), 1) if my_kills else 0.0,
                   "reaction_ms": aim_row.get("reaction_ms")},
        "detectors": detectors,
        "deaths": death_rows,
        "rounds": round_rows,
        "replay": replay,
        "parse_seconds": round(time.time() - t0, 1),
    }


RANK_TYPES = {11: "premier", 12: "competitive", 7: "wingman"}


def rank_of(row: dict | None, won: int, lost: int) -> dict | None:
    """{"type", "before", "after", "wins"}; None when the player has no visible rank in this demo."""
    if not row:
        return None
    kind = RANK_TYPES.get(int(row.get("comp_rank_type") or 0))
    before = int(row.get("rank") or 0)
    after_key = "rank_if_win" if won > lost else "rank_if_loss" if lost > won else "rank_if_tie"
    after = int(row.get(after_key) or 0)
    if not kind or (before <= 0 and after <= 0):
        return None
    return {"type": kind, "before": before or None, "after": after or None, "wins": int(row.get("comp_wins") or 0)}


def low_priority() -> None:
    """Parsing is heavy: run below normal priority so games/OBS on the same PC keep their CPU."""
    try:
        if os.name == "nt":
            import ctypes
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
        else:
            os.nice(10)
    except Exception:  # noqa: BLE001
        pass


def main(argv=None) -> int:
    low_priority()
    os.environ.setdefault("RAYON_NUM_THREADS", "2")
    ap = argparse.ArgumentParser()
    ap.add_argument("demo")
    ap.add_argument("--steamid")
    ap.add_argument("--out")
    ap.add_argument("--list-players", action="store_true")
    ap.add_argument("--no-aim", action="store_true")
    a = ap.parse_args(argv)
    path = Path(a.demo)
    try:
        if a.list_players:
            with plain_demo(path) as dem:
                print(json.dumps({"players": list_players(DemoParser(str(dem)))}))
            return 0
        res = analyse(path, a.steamid, with_aim=not a.no_aim)
    except NotInDemo:
        print(json.dumps({"error": "not_in_demo"}))
        return 3
    except Exception as e:  # noqa: BLE001 - reported to the app as a failed parse
        print(json.dumps({"error": "parse_failed", "detail": f"{type(e).__name__}: {e}"[:500]}))
        return 2
    text = json.dumps(res, separators=(",", ":"), default=lambda o: o.item() if hasattr(o, "item") else str(o))
    if a.out:
        Path(a.out).write_text(text, encoding="utf-8")
        print(json.dumps({"ok": True, "out": a.out}))
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
