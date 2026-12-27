"""Automatic edit: title card, per round (clip -> freeze frame with caption, radar and voice -> short run-on), outro.
Everything is 1920x1080, 60 fps, AAC 48 kHz, so the parts join without re-encoding."""
from __future__ import annotations

import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from common import FONT_BOLD, FONT_HEAVY, FPS, H, W, probe_seconds, run_ff, venc

AUDIO = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"]
ORANGE = (255, 129, 10)
GREEN = (47, 255, 0)


def _font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def subtitle(d: ImageDraw.ImageDraw, text: str, y_bottom: int = H - 60) -> None:
    f = _font(FONT_BOLD, 46)
    lines = textwrap.wrap(text, 52)[:3]
    y = y_bottom - len(lines) * 58
    for ln in lines:
        w = d.textlength(ln, font=f)
        d.text(((W - w) / 2, y), ln, font=f, fill=(255, 255, 255), stroke_width=4, stroke_fill=(0, 0, 0))
        y += 58


def sub_layers(prefix: Path, text: str, voice_s: float, delay: float) -> list[tuple[Path, float, float]]:
    """Subtitles in chunks of up to ~12 words, timed by word count across the spoken line."""
    import re
    words_total = max(1, len(text.split()))
    chunks: list[str] = []
    for sent in re.split(r"(?<=[.!?])\s+", text.strip()):
        w = sent.split()
        while w:
            n = len(w) if len(w) <= 14 else min(12, (len(w) + 1) // 2)
            chunks.append(" ".join(w[:n]))
            w = w[n:]
    out, t = [], delay
    for i, ch in enumerate(chunks):
        d = voice_s * len(ch.split()) / words_total
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        subtitle(ImageDraw.Draw(img), ch)
        f = prefix.with_name(f"{prefix.stem}_s{i}.png")
        img.save(f)
        out.append((f, t, t + d))
        t += d
    return out


def layer_freeze(path: Path, round_no: int, title: str, caption: str, radar: Image.Image | None) -> Path:
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # top bar: round + title
    d.rectangle([0, 0, W, 96], fill=(8, 10, 14, 215))
    f = _font(FONT_BOLD, 44)
    d.text((40, 24), f"ROUND {round_no}", font=f, fill=ORANGE)
    d.text((40 + d.textlength(f"ROUND {round_no}", font=f) + 30, 24), title.upper()[:48], font=f, fill=(255, 255, 255))
    # big caption
    fc = _font(FONT_HEAVY, 96)
    lines = textwrap.wrap(caption.upper(), 22)[:2]
    y = 150
    for ln in lines:
        w = d.textlength(ln, font=fc)
        d.text(((W - w) / 2, y), ln, font=fc, fill=(255, 255, 255), stroke_width=7, stroke_fill=(0, 0, 0))
        y += 110
    if radar is not None:
        img.alpha_composite(radar, (W - radar.size[0] - 36, (H - radar.size[1]) // 2 + 40))
    img.save(path)
    return path


def layer_card(path: Path, big: str, small: str) -> Path:
    img = Image.new("RGBA", (W, H), (0, 0, 0, 120))
    d = ImageDraw.Draw(img)
    fs = _font(FONT_BOLD, 44)
    w = d.textlength(small.upper(), font=fs)
    d.text(((W - w) / 2, 300), small.upper(), font=fs, fill=GREEN)
    fb = _font(FONT_HEAVY, 120)
    y = 370
    for ln in textwrap.wrap(big.upper(), 20)[:3]:
        w = d.textlength(ln, font=fb)
        d.text(((W - w) / 2, y), ln, font=fb, fill=(255, 255, 255), stroke_width=8, stroke_fill=(0, 0, 0))
        y += 135
    img.save(path)
    return path


def _norm_video() -> str:
    return f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,fps={FPS},format=yuv420p"


def _subs(inputs: list[str], fc: str, vlast: str, idx: int, dur: float, subs) -> tuple[str, str, int]:
    for j, (png, a, b) in enumerate(subs or []):
        inputs += ["-loop", "1", "-t", f"{dur:.3f}", "-i", str(png)]
        fc += f";[{vlast}][{idx}:v]overlay=0:0:shortest=1:enable='between(t,{a:.3f},{b:.3f})'[s{j}]"
        vlast, idx = f"s{j}", idx + 1
    return fc, vlast, idx


def part_clip(src: Path, t0: float, t1: float, layer: Path | None, voice: Path | None, out: Path, voice_delay: float = 0.25,
              subs=None) -> None:
    dur = max(0.2, t1 - t0)
    inputs = ["-ss", f"{t0:.3f}", "-t", f"{dur:.3f}", "-i", str(src)]
    fc = f"[0:v]{_norm_video()}[v0]"
    vlast = "v0"
    idx = 1
    if layer:
        inputs += ["-loop", "1", "-t", f"{dur:.3f}", "-i", str(layer)]
        fc += f";[v0][{idx}:v]overlay=0:0:shortest=1[v1]"
        vlast = "v1"
        idx += 1
    fc, vlast, idx = _subs(inputs, fc, vlast, idx, dur, subs)
    if voice:
        inputs += ["-i", str(voice)]
        ms = int(voice_delay * 1000)
        fc += f";[{idx}:a]adelay={ms}|{ms},apad,atrim=0:{dur:.3f},aformat=sample_rates=48000:channel_layouts=stereo[a]"
    else:
        fc += f";anullsrc=r=48000:cl=stereo,atrim=0:{dur:.3f}[a]"
    run_ff([*inputs, "-filter_complex", fc, "-map", f"[{vlast}]", "-map", "[a]", "-t", f"{dur:.3f}", *venc(), *AUDIO, str(out)], f"clip {out.name}")


def still(src: Path, at: float, out: Path) -> Path:
    run_ff(["-ss", f"{at:.3f}", "-i", str(src), "-frames:v", "1", "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2", str(out)], "still")
    return out


def part_still(image: Path, layer: Path, voice: Path | None, out: Path, min_s: float = 2.5, tail: float = 0.9,
               zoom: bool = True, blur: bool = False, text: str | None = None) -> float:
    vdur = probe_seconds(voice) if voice else 0.0
    dur = max(min_s, vdur + 0.3 + tail)
    frames = int(dur * FPS)
    base = "boxblur=20:2," if blur else ""
    z = (f"zoompan=z='min(1.0+0.0006*on,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={W}x{H}:fps={FPS},"
         if zoom else f"fps={FPS},")
    # zoompan makes all frames from one input picture; without zoom the picture is looped.
    img_in = ["-i", str(image)] if zoom else ["-loop", "1", "-t", f"{dur:.3f}", "-i", str(image)]
    inputs = [*img_in, "-loop", "1", "-t", f"{dur:.3f}", "-i", str(layer)]
    fc = f"[0:v]scale={W}:{H},{base}{z}format=yuv420p[b];[b][1:v]overlay=0:0:shortest=1[v]"
    subs = sub_layers(out.with_suffix(".png"), text, vdur, 0.3) if text and voice else []
    fc, vlast, idx = _subs(inputs, fc, "v", 2, dur, subs)
    if voice:
        inputs += ["-i", str(voice)]
        fc += f";[{idx}:a]adelay=300|300,apad,atrim=0:{dur:.3f},aformat=sample_rates=48000:channel_layouts=stereo[a]"
    else:
        fc += f";anullsrc=r=48000:cl=stereo,atrim=0:{dur:.3f}[a]"
    run_ff([*inputs, "-filter_complex", fc, "-map", f"[{vlast}]", "-map", "[a]", "-t", f"{dur:.3f}", *venc(), *AUDIO, str(out)], f"still {out.name}")
    return dur


def join(parts: list[Path], out: Path) -> None:
    lst = out.with_suffix(".txt")
    lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
    run_ff(["-f", "concat", "-safe", "0", "-i", str(lst), "-c:v", "copy", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
            *AUDIO, "-movflags", "+faststart", str(out)], "join")
