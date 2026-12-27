"""2D radar pictures from the parser's replay track: an inset for freeze frames, and a full clip when CS2 is not used."""
from __future__ import annotations

import bisect
import math
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from common import FONT_BOLD, FPS, H, TICK, W, WEB, ffmpeg, map_info, venc

ME = (47, 255, 0)
MATE = (90, 170, 255)
ENEMY = (255, 129, 10)
DEAD = (230, 60, 60)


class Scene:
    """One round of the replay: positions every `step` ticks, deaths and utility."""

    def __init__(self, detail: dict, round_no: int, me: str):
        rp = detail["replay"]
        self.step = rp["step"]
        self.names = {s: (p.get("name") or "?") for s, p in rp["players"].items()}
        self.round = next(r for r in rp["rounds"] if r["number"] == round_no)
        self.ticks = [f[0] for f in self.round["frames"]]
        self.me = me
        self.map = map_info(detail.get("map"))
        self.my_team = None
        for _, fr in self.round["frames"]:
            for p in fr:
                if p[0] == me:
                    self.my_team = p[1]
                    break
            if self.my_team is not None:
                break
        self._img: dict[str, Image.Image] = {}
        self._bg: dict[tuple, Image.Image] = {}

    def radar(self, level: str) -> Image.Image | None:
        if not self.map:
            return None
        if level not in self._img:
            f = WEB / "public" / "radar" / f"{self.map['slug']}{'-lower' if level == 'lower' else ''}.webp"
            self._img[level] = Image.open(f).convert("RGB") if f.exists() else None
        return self._img[level]

    def frac(self, x: float, y: float) -> tuple[float, float]:
        m = self.map
        return (((x - m["pos_x"]) / m["scale"] * m["k"] - m["crop"]["x"]) / m["crop"]["w"],
                ((m["pos_y"] - y) / m["scale"] * m["k"] - m["crop"]["y"]) / m["crop"]["h"])

    def level(self, z: float | None) -> str:
        m = self.map
        return "lower" if m and m.get("split") is not None and "lower" in m.get("levels", []) and z is not None and z < m["split"] else "upper"

    def players_at(self, tick: float) -> list[tuple[str, int, float, float, float, float]]:
        """Interpolated [sid, team, x, y, yaw, z] at any tick."""
        i = bisect.bisect_right(self.ticks, tick) - 1
        i = max(0, min(i, len(self.ticks) - 1))
        a_t, a = self.round["frames"][i]
        if i + 1 >= len(self.ticks):
            return [tuple(p) for p in a]
        b_t, b = self.round["frames"][i + 1]
        u = max(0.0, min(1.0, (tick - a_t) / max(1, b_t - a_t)))
        nb = {p[0]: p for p in b}
        out = []
        for p in a:
            q = nb.get(p[0])
            if not q:
                if u < 0.5:
                    out.append(tuple(p))
                continue
            dy = ((q[4] - p[4] + 540) % 360) - 180
            out.append((p[0], p[1], p[2] + (q[2] - p[2]) * u, p[3] + (q[3] - p[3]) * u, p[4] + dy * u, p[5] + (q[5] - p[5]) * u))
        return out

    def focus_crop(self, tick: float, radius: float = 1400, pad: float = 0.08, min_span: float = 0.4):
        """Part of the radar around the player and everyone within `radius` units (fractions x0, y0, x1, y1)."""
        players = self.players_at(tick)
        me_p = next((p for p in players if p[0] == self.me), None)
        if not me_p or not self.map:
            return None
        pts = [self.frac(p[2], p[3]) for p in players if math.hypot(p[2] - me_p[2], p[3] - me_p[3]) <= radius]
        k = self.death_at(int(tick))
        if k and k.get("killer_pos"):
            pts.append(self.frac(*k["killer_pos"][:2]))
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        aspect = self.map.get("aspect") or 1.0  # radar width / height
        x0, x1, y0, y1 = min(xs) - pad, max(xs) + pad, min(ys) - pad * aspect, max(ys) + pad * aspect
        span_x = max(x1 - x0, min_span, (y1 - y0) / aspect)
        span_y = span_x * aspect
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        span_x, span_y = min(span_x, 1.0), min(span_y, 1.0)
        x0 = min(max(cx - span_x / 2, 0.0), 1.0 - span_x)
        y0 = min(max(cy - span_y / 2, 0.0), 1.0 - span_y)
        return (x0, y0, x0 + span_x, y0 + span_y)

    def draw(self, tick: float, box, focus_kill: dict | None = None, labels: bool = True, crop=None) -> Image.Image:
        """Radar at `tick`, fitted in box (w, h) or a square of that size (transparent around it).
        crop = (x0, y0, x1, y1) radar fractions to zoom into."""
        bw_box, bh_box = (box, box) if isinstance(box, int) else box
        canvas = Image.new("RGBA", (bw_box, bh_box), (0, 0, 0, 0))
        players = self.players_at(tick)
        me_p = next((p for p in players if p[0] == self.me), None)
        lvl = self.level(me_p[5] if me_p else None)
        base = self.radar(lvl)
        if base is None:
            return canvas
        cx0, cy0, cx1, cy1 = crop or (0.0, 0.0, 1.0, 1.0)
        key = (lvl, cx0, cy0, cx1, cy1, bw_box, bh_box)
        if key not in self._bg:  # the scaled, darkened map is the same for every frame of a clip
            W0, H0 = base.size
            b = base.crop((int(cx0 * W0), int(cy0 * H0), int(cx1 * W0), int(cy1 * H0)))
            bw, bh = b.size
            s = min(bw_box / bw, bh_box / bh)
            b = b.resize((max(1, int(bw * s)), max(1, int(bh * s))), Image.LANCZOS).convert("RGBA")
            self._bg[key] = Image.blend(b, Image.new("RGBA", b.size, (0, 0, 0, 255)), 0.25)
        img = self._bg[key].copy()
        d = ImageDraw.Draw(img)
        iw, ih = img.size
        size = min(bw_box, bh_box)
        r = max(6, size // 55)
        font = ImageFont.truetype(FONT_BOLD, max(14, size // 38))

        def px(x, y):
            fx, fy = self.frac(x, y)
            return (fx - cx0) / (cx1 - cx0) * iw, (fy - cy0) / (cy1 - cy0) * ih

        for u in self.round["utility"]:
            if u["tick"] <= tick <= u["tick"] + (18 if u["kind"] == "smoke" else 7) * TICK and self.level(u["pos"][2]) == lvl:
                x, y = px(u["pos"][0], u["pos"][1])
                rr = (144 if u["kind"] == "smoke" else 120) / self.map["scale"] * self.map["k"] / self.map["crop"]["w"] * iw / (cx1 - cx0)
                col = {"smoke": (200, 200, 200, 120), "molotov": (255, 90, 0, 110), "incgrenade": (255, 90, 0, 110)}.get(u["kind"], (255, 255, 255, 60))
                d.ellipse([x - rr, y - rr, x + rr, y + rr], fill=col)
        for k in self.round["deaths"]:
            if k["tick"] <= tick and k.get("pos") and self.level(k["pos"][2]) == lvl:
                x, y = px(k["pos"][0], k["pos"][1])
                c = ME if k["victim"] == self.me else (MATE if self._team_of(k["victim"]) == self.my_team else ENEMY)
                d.line([x - r, y - r, x + r, y + r], fill=c, width=3)
                d.line([x - r, y + r, x + r, y - r], fill=c, width=3)
        for sid, team, x0, y0, yaw, z in players:
            if self.level(z) != lvl:
                continue
            x, y = px(x0, y0)
            col = ME if sid == self.me else (MATE if team == self.my_team else ENEMY)
            a = math.radians(-yaw)
            d.line([x, y, x + math.cos(a) * r * 3.2, y + math.sin(a) * r * 3.2], fill=col + (200,), width=2)
            d.ellipse([x - r, y - r, x + r, y + r], fill=col, outline=(255, 255, 255) if sid == self.me else (0, 0, 0), width=3 if sid == self.me else 1)
            if labels and (sid == self.me or (focus_kill and sid == focus_kill.get("killer"))):
                d.text((x + r + 4, y - r - 4), self.names.get(sid, "?")[:14], font=font, fill=(255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
        if focus_kill and focus_kill.get("killer_pos") and focus_kill.get("pos"):
            x1, y1 = px(*focus_kill["killer_pos"][:2])
            x2, y2 = px(*focus_kill["pos"][:2])
            arrow(d, (x1, y1), (x2, y2), DEAD, max(3, size // 160))
        canvas.alpha_composite(img, ((bw_box - iw) // 2, (bh_box - ih) // 2))
        return canvas

    def _team_of(self, sid: str) -> int | None:
        for _, fr in self.round["frames"]:
            for p in fr:
                if p[0] == sid:
                    return p[1]
        return None

    def death_at(self, tick: int) -> dict | None:
        return next((k for k in self.round["deaths"] if abs(k["tick"] - tick) <= 2), None)


def arrow(d: ImageDraw.ImageDraw, a, b, col, w) -> None:
    d.line([a, b], fill=col, width=w)
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    L = w * 5
    for s in (-0.45, 0.45):
        d.line([b, (b[0] - L * math.cos(ang + s), b[1] - L * math.sin(ang + s))], fill=col, width=w)


def inset(scene: Scene, tick: int, size: int = 520) -> Image.Image:
    """Zoomed radar for the corner of a freeze frame, on a dark rounded card shaped like the zoomed area."""
    crop = scene.focus_crop(tick)
    rad = scene.draw(tick, size, focus_kill=scene.death_at(tick), crop=crop)
    bbox = rad.getbbox() or (0, 0, size, size)
    rad = rad.crop(bbox)
    card = Image.new("RGBA", (rad.size[0] + 20, rad.size[1] + 20), (0, 0, 0, 0))
    mask = Image.new("L", card.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, card.size[0] - 1, card.size[1] - 1], 18, fill=255)
    card.paste(Image.new("RGBA", card.size, (10, 12, 16, 225)), (0, 0), mask)
    card.alpha_composite(rad, (10, 10))
    return card


def render_clip(scene: Scene, start: int, end: int, out: Path, fps: int = 30) -> float:
    """A full-screen 2D replay clip (used when CS2 playback is off or failed). Returns seconds."""
    from common import wait_for_cpu
    wait_for_cpu()
    n = max(1, int((end - start) / TICK * fps))
    bg = Image.new("RGB", (W, H), (12, 14, 18))
    cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", str(fps), "-i", "-", *venc(), "-r", str(FPS), str(out)]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, creationflags=0x00004000 | subprocess.CREATE_NO_WINDOW)
    box = (W - 80, H - 230)  # room for subtitles at the bottom
    for i in range(n):
        t = start + i * TICK / fps
        frame = bg.copy()
        rad = scene.draw(t, box)
        frame.paste(rad, (40, 30), rad)
        p.stdin.write(frame.tobytes())
    p.stdin.close()
    if p.wait() != 0:
        raise RuntimeError("ffmpeg failed while rendering the 2D clip")
    return n / fps


def blur_card(img: Image.Image) -> Image.Image:
    return img.convert("RGB").resize((W, H)).filter(ImageFilter.GaussianBlur(18))
