"""Aim metrics from tick data: positions, view angles and real line of sight through the map mesh.

Definitions (ours). An *engagement* starts when an enemy comes into the player's line of sight (head or chest
visible from the player's eyes, not blocked by map geometry or smoke) and the player damages that enemy within
3 seconds:

- crosshair placement (deg): angle between the player's view and the enemy's head when the enemy appears.
- reaction time (ms): time from appearing until the player's own view starts a sustained turn towards the
  enemy (>= REACT_DEG_PER_TICK for two ticks). Skipped when the crosshair was already on the enemy, or when the
  player was already turning that way as the enemy appeared (anticipation, not reaction).
- time to damage (ms): time from appearing until the player's first damage on that enemy.
- hidden-enemy aim (%): share of time the crosshair stays within HIDDEN_AIM_DEG of a nearby enemy the player
  can't see (ignoring 1 s around moments of visibility, which covers normal pre-aim and lost contact).
  Players aim at common angles, so a few percent is normal; wallhacks track enemies through walls.

Line of sight needs map geometry (data/maps/<map>.npz). Without it all metrics are None: the game's own
"spotted" flags turn on too late to time anything.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np

from . import visibility

TICKRATE = 64
EYE_HEIGHT = 64.0
CROUCH_DROP = 18.0
MERGE_GAP_TICKS = 4              # visibility flickers shorter than this belong to the same engagement
MAX_ENGAGE_TICKS = 3 * TICKRATE  # damage/reaction must follow within 3 s
REACT_DEG_PER_TICK = 0.6         # ~38 deg/s of rotation towards the enemy counts as reacting
REACT_MIN_START_DEG = 3.0        # already aimed closer than this: nothing to react
MAX_ENGAGE_DIST = 3000.0         # ~57 m
HIDDEN_AIM_DEG = 5.0
HIDDEN_MAX_DIST = 1500.0         # ~29 m
HIDDEN_MARGIN_TICKS = TICKRATE
MIN_HIDDEN_SECONDS = 20          # need this much hidden-enemy time before reporting a percentage
TICK_PROPS = ["X", "Y", "Z", "pitch", "yaw", "is_alive", "duck_amount"]


def _wrap(deg):
    return (deg + 180.0) % 360.0 - 180.0


def _median(values):
    return round(float(np.median(values)), 1) if len(values) else None


def _dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    if not mask.any():
        return mask.copy()
    return np.convolve(mask.astype(np.int32), np.ones(2 * radius + 1, dtype=np.int32), mode="same") > 0


def empty(team_of) -> dict[str, dict]:
    return {sid: {"crosshair_deg": None, "reaction_ms": None, "ttd_ms": None, "hidden_aim_pct": None,
                  "engagements": 0, "hidden_seconds": 0.0} for sid in team_of}


def compute(map_name: str, ticks_df, live_windows: list[tuple[int, int]],
            damage_ticks: dict[tuple[str, str], list[int]], team_of: dict[str, str],
            smokes: list[tuple[int, int, float, float, float]], only: str | None = None) -> dict[str, dict]:
    ray = visibility.load(map_name or "")
    if ray is None:
        return empty(team_of)

    df = ticks_df[ticks_df["steamid"].astype(str).isin(team_of)]
    if df.empty:
        return empty(team_of)
    live = np.zeros(int(df["tick"].max()) + 2, dtype=bool)
    for a, b in live_windows:
        live[max(a, 0):b + 1] = True
    df = df[live[df["tick"].to_numpy()]]

    players = sorted(team_of)
    idx = {sid: i for i, sid in enumerate(players)}
    ticks = np.sort(df["tick"].unique())
    tpos = {t: i for i, t in enumerate(ticks)}
    T, N = len(ticks), len(players)

    x, y, z = (np.full((T, N), np.nan) for _ in range(3))
    pitch, yaw = np.full((T, N), np.nan), np.full((T, N), np.nan)
    duck = np.zeros((T, N))
    alive = np.zeros((T, N), dtype=bool)
    ti = df["tick"].map(tpos).to_numpy()
    pi = df["steamid"].astype(str).map(idx).to_numpy()
    x[ti, pi], y[ti, pi], z[ti, pi] = df["X"].to_numpy(), df["Y"].to_numpy(), df["Z"].to_numpy()
    pitch[ti, pi], yaw[ti, pi] = df["pitch"].to_numpy(), df["yaw"].to_numpy()
    duck[ti, pi] = np.nan_to_num(df["duck_amount"].to_numpy(dtype=float))
    alive[ti, pi] = df["is_alive"].fillna(False).to_numpy(dtype=bool)
    alive &= np.isfinite(x) & np.isfinite(yaw)

    eye_z = z + EYE_HEIGHT - CROUCH_DROP * duck
    head_z = eye_z - 4.0
    chest_z = z + 40.0 - 10.0 * duck
    contiguous = np.diff(ticks, prepend=ticks[0] - 1) == 1

    # visible[(P, E)] = boolean over ticks: P can see E (head or chest).
    visible: dict[tuple[int, int], np.ndarray] = {}
    targets = [only] if only in idx else players
    for p in targets:
        for e in players:
            P, E = idx[p], idx[e]
            if team_of[p] == team_of[e]:
                continue
            both = alive[:, P] & alive[:, E]
            dist = np.sqrt((x[:, E] - x[:, P]) ** 2 + (y[:, E] - y[:, P]) ** 2 + (eye_z[:, E] - eye_z[:, P]) ** 2)
            cand = np.nonzero(both & (dist <= MAX_ENGAGE_DIST))[0]
            v = np.zeros(T, dtype=bool)
            if len(cand):
                eye = np.column_stack([x[cand, P], y[cand, P], eye_z[cand, P]])
                head = np.column_stack([x[cand, E], y[cand, E], head_z[cand, E]])
                chest = np.column_stack([x[cand, E], y[cand, E], chest_z[cand, E]])
                seen = visibility.clear(ray, eye, head) | visibility.clear(ray, eye, chest)
                seen &= ~visibility.smoke_blocks(eye, head, ticks[cand], smokes)
                v[cand] = seen
            visible[(P, E)] = v

    out: dict[str, dict] = {}
    for p in targets:
        P = idx[p]
        placements, reactions, ttds = [], [], []
        min_hidden_angle = np.full(T, np.inf)
        hidden_considered = np.zeros(T, dtype=bool)
        for e in players:
            if team_of[e] == team_of[p]:
                continue
            E = idx[e]
            dx, dy = x[:, E] - x[:, P], y[:, E] - y[:, P]
            dz = head_z[:, E] - eye_z[:, P]
            dist = np.sqrt(dx * dx + dy * dy + dz * dz)
            err_yaw = _wrap(np.degrees(np.arctan2(dy, dx)) - yaw[:, P])
            err_pitch = -np.degrees(np.arctan2(dz, np.hypot(dx, dy))) - pitch[:, P]
            angle = np.hypot(err_yaw, err_pitch)
            both = alive[:, P] & alive[:, E]
            vis = visible[(P, E)]

            dmg = np.array(damage_ticks.get((p, e), []), dtype=np.int64)
            t = 0
            while t < T:
                if not vis[t]:
                    t += 1
                    continue
                start, end, gap = t, t, 0
                while end + 1 < T and contiguous[end + 1] and gap < MERGE_GAP_TICKS:
                    end += 1
                    gap = 0 if vis[end] else gap + 1
                t = end + 1
                if dist[start] > MAX_ENGAGE_DIST or not np.isfinite(angle[start]):
                    continue
                t0 = ticks[start]
                hits = dmg[(dmg >= t0) & (dmg <= t0 + MAX_ENGAGE_TICKS)]
                if len(hits) == 0:
                    continue
                placements.append(angle[start])
                ttds.append((hits[0] - t0) * 1000.0 / TICKRATE)
                def toward(k):
                    """Degrees the view turned towards the enemy between tick k-1 and k."""
                    mv_yaw = _wrap(yaw[k, P] - yaw[k - 1, P])
                    mv_pitch = pitch[k, P] - pitch[k - 1, P]
                    norm = math.hypot(err_yaw[k - 1], err_pitch[k - 1]) or 1.0
                    return (mv_yaw * err_yaw[k - 1] + mv_pitch * err_pitch[k - 1]) / norm

                # Already turning that way when the enemy appeared = anticipation, not a reaction: skip.
                anticipated = start > 0 and contiguous[start] and toward(start) >= REACT_DEG_PER_TICK
                if angle[start] >= REACT_MIN_START_DEG and not anticipated:
                    for k in range(start + 1, min(start + MAX_ENGAGE_TICKS, T - 1)):
                        if not (contiguous[k] and contiguous[k + 1] and both[k] and both[k + 1]):
                            break
                        # Sustained turn (two ticks in a row), not a single twitch.
                        if toward(k) >= REACT_DEG_PER_TICK and toward(k + 1) >= REACT_DEG_PER_TICK:
                            reactions.append((ticks[k] - t0) * 1000.0 / TICKRATE)
                            break

            hidden = both & ~_dilate(vis, HIDDEN_MARGIN_TICKS) & (dist <= HIDDEN_MAX_DIST)
            hidden_considered |= hidden
            min_hidden_angle = np.where(hidden, np.minimum(min_hidden_angle, angle), min_hidden_angle)

        hidden_ticks = int(hidden_considered.sum())
        hidden_on = int((hidden_considered & (min_hidden_angle <= HIDDEN_AIM_DEG)).sum())
        out[p] = {
            "crosshair_deg": _median(placements),
            "reaction_ms": _median(reactions),
            "ttd_ms": _median(ttds),
            "hidden_aim_pct": round(100.0 * hidden_on / hidden_ticks, 2)
            if hidden_ticks >= MIN_HIDDEN_SECONDS * TICKRATE else None,
            "engagements": len(placements),
            "hidden_seconds": round(hidden_ticks / TICKRATE, 1),
        }
    return out


def damage_index(hurt_events, team_of) -> dict[tuple[str, str], list[int]]:
    out: dict[tuple[str, str], list[int]] = defaultdict(list)
    for h in hurt_events:
        a, v = str(h.get("attacker_steamid")), str(h.get("user_steamid"))
        if a in team_of and v in team_of and team_of[a] != team_of[v]:
            out[(a, v)].append(int(h["tick"]))
    for k in out:
        out[k].sort()
    return out


def smoke_list(detonations) -> list[tuple[int, int, float, float, float]]:
    return [(int(r["tick"]), int(r["tick"]) + int(visibility.SMOKE_SECONDS * TICKRATE),
             float(r["x"]), float(r["y"]), float(r["z"])) for r in detonations
            if r.get("x") is not None]
