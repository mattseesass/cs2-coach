"""CS2 Coach video runner (step 6). Local PC only.

    python run.py <match id>                 # CS2 demo playback (starts and closes CS2 itself)
    python run.py <match id> --capture radar # no CS2: 2D radar clips (also the fallback per clip)
    python run.py <match id> --rounds 2      # shorter test: first 2 review rounds

Needs: a parsed match with a finished review (request it on the match page), the demo file kept
(COACH_KEEP_DEMOS=1) for CS2 playback, Claude Code logged in (narration), the voice tool (runner/tts.py).
Output: runner/out/<match id>/video.mp4. The narration text is never printed (no spoilers).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import traceback
from pathlib import Path

from common import OUT, ROOT, TICK, limit_cpu, load_match, log, probe_seconds, ram_pct, wait_for_ram
import edit
import radar

LEAD_MIN = 3.0       # seconds of play before the pause, at least
AFTER = 1.5          # seconds of play after the freeze
TTS_PY = ROOT / ".venv-tts" / "Scripts" / "python.exe"


STATUS: Path | None = None


def status(stage: str, done: int = 0, total: int = 0, **extra) -> None:
    """Progress for the site's "Make the video" button (out/<id>/status.json). Never contains narration text."""
    if STATUS:
        STATUS.write_text(json.dumps({"stage": stage, "done": done, "total": total, "at": time.time(), "pid": os.getpid(), **extra}),
                          encoding="utf-8")


def tts(lines: list[dict], out_dir: Path) -> dict[str, float]:
    """Voice lines -> wav files. Returns {id: seconds}."""
    out_dir.mkdir(parents=True, exist_ok=True)
    todo = [ln for ln in lines if not (out_dir / f"{ln['id']}.wav").exists()]
    if todo and os.environ.get("RUNNER_TTS_ENGINE") == "silent":
        # Pipeline tests only: silence as long as the line would take to say (~2.6 words a second).
        from common import run_ff
        for ln in todo:
            s = max(1.0, len(ln["text"].split()) / 2.6)
            run_ff(["-f", "lavfi", "-i", f"anullsrc=r=48000:cl=mono", "-t", f"{s:.2f}", str(out_dir / f"{ln['id']}.wav")], "silence")
        todo = []
    if todo:
        wait_for_ram(need_free_pct=11)  # the voice model takes ~10% RAM at peak (+4 GB on the GPU)
        src = out_dir / "lines.json"
        src.write_text(json.dumps(todo, ensure_ascii=False), encoding="utf-8")
        py = str(TTS_PY) if TTS_PY.exists() else sys.executable
        engine = os.environ.get("RUNNER_TTS_ENGINE", "auto")
        r = subprocess.run([py, str(ROOT / "tts.py"), "--in", str(src), "--out-dir", str(out_dir), "--engine", engine,
                            "--ref", str(ROOT / "voice" / "ref.wav")],
                           capture_output=True, text=True, encoding="utf-8", errors="replace",
                           creationflags=0x00004000 | subprocess.CREATE_NO_WINDOW)
        src.unlink(missing_ok=True)
        if r.returncode != 0:
            raise RuntimeError(f"voice tool failed: {r.stderr.strip()[-400:]}")
        engines = sorted({json.loads(x).get("engine", "?") for x in r.stdout.splitlines() if x.startswith("{")})
        (out_dir / "engine.json").write_text(json.dumps(engines), encoding="utf-8")
    return {ln["id"]: probe_seconds(out_dir / f"{ln['id']}.wav") for ln in lines}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("match")
    ap.add_argument("--capture", choices=["cs2", "radar"], default="cs2")
    ap.add_argument("--rounds", type=int, default=0, help="only the first N review rounds (test runs)")
    ap.add_argument("--fresh", action="store_true", help="write a new script and new voice lines")
    ap.add_argument("--keep-cs2", action="store_true", help="leave CS2 open at the end")
    a = ap.parse_args()
    limit_cpu()

    t_start = time.time()
    m = load_match(a.match)
    detail, review = m["detail"], m["review"]
    if not review:
        raise SystemExit("this match has no finished review yet: open it on the site and start the review first")
    me = detail["player"]["steamid"]
    rv_rounds = [r for r in review["rounds"] if r.get("pause_tick")]
    if a.rounds:
        rv_rounds = rv_rounds[: a.rounds]
    rounds = [r["round"] for r in rv_rounds]
    work = OUT / a.match
    if a.fresh and work.exists():
        shutil.rmtree(work)
    (work / "parts").mkdir(parents=True, exist_ok=True)
    global STATUS
    STATUS = work / "status.json"
    status("script")
    report = {"match": a.match, "capture": a.capture, "rounds": rounds, "clips": [], "started": time.strftime("%Y-%m-%d %H:%M")}

    # 1. script (cached; never printed)
    script_file = work / "script.json"
    script = json.loads(script_file.read_text(encoding="utf-8")) if script_file.exists() else None
    if script and [c["round"] for c in script["clips"]] != rounds:
        script = None  # made for other rounds (e.g. a short test run): write it again, with new voice lines
        shutil.rmtree(work / "voice", ignore_errors=True)
    if not script:
        log("writing the narration with Claude (subscription)")
        import narrate
        script = narrate.write_script(detail, review, rounds)
        script_file.write_text(json.dumps(script, ensure_ascii=False, indent=1), encoding="utf-8")
    log("script ready:", len(script["clips"]), "clips")

    # 2. voice
    lines = [{"id": "intro", "text": script["intro"]}, {"id": "outro", "text": script["outro"]}]
    for c in script["clips"]:
        lines += [{"id": f"r{c['round']}_setup", "text": c["setup"]}, {"id": f"r{c['round']}_freeze", "text": c["freeze"]}]
    log("voice lines:", len(lines))
    status("voice")
    secs = tts(lines, work / "voice")
    voice = lambda i: work / "voice" / f"{i}.wav"  # noqa: E731

    # 3. clips
    clips = {}
    nc = None
    started = False
    was_running = True
    live = None  # console handle kept for closing CS2, even after a fallback to radar
    guard = None
    try:
        if a.capture == "cs2":
            if not m["demo"]:
                log("demo file not kept (COACH_KEEP_DEMOS=1): using 2D radar clips")
            else:
                import cs2
                from common import ram_limit
                guard = cs2.RamGuard(ram_limit())
                was_running = cs2.cs2_running()
                try:
                    nc, started = cs2.start_cs2()
                    live = nc
                    name = cs2.stage_demo(m["demo"], a.match)
                    log("loading the demo in CS2")
                    cs2.load_demo(nc, name, work / "cs2-console.log")
                except Exception as e:  # CS2 path broken: the whole video falls back to radar clips
                    log("CS2 playback unavailable:", str(e)[:200])
                    nc = None
        status("clips", 0, len(rv_rounds))
        for r in rv_rounds:
            n = r["round"]
            lead = max(LEAD_MIN, secs[f"r{n}_setup"] + 0.8)
            rd = next(x for x in detail["rounds"] if x["number"] == n)
            start = max(rd["start_tick"], int(r["pause_tick"] - lead * TICK))
            lead = (r["pause_tick"] - start) / TICK
            end = min(rd["end_tick"] + 3 * TICK, int(r["pause_tick"] + AFTER * TICK))
            clip = work / f"clip_r{n}.mp4"
            info = {"round": n, "lead": round(lead, 2)}
            if nc is not None and guard and guard.tripped:
                nc = None
            if nc is not None:
                try:
                    import cs2
                    t_move = cs2.record_clip(nc, detail["player"]["name"], start, (end - start) / TICK, clip)
                    t_pause = max(t_move, t_move + lead - 0.15)  # a hair before the pause tick: still in-eye, not death cam
                    if cs2.frame_is_black(clip, t_pause):
                        raise RuntimeError("black frames")
                    clips[n] = (clip, t_pause, t_move)
                    info.update(source="cs2", motion_start=round(t_move, 2))
                except Exception as e:
                    log(f"round {n}: CS2 clip failed ({str(e)[:120]}), using radar")
            if n not in clips:
                scene = radar.Scene(detail, n, me)
                radar.render_clip(scene, start, end, clip)
                clips[n] = (clip, lead, 0.0)
                info.update(source="radar")
            info["ram_pct"] = round(ram_pct())
            report["clips"].append(info)
            log(f"round {n}: clip ready ({info['source']})")
            status("clips", len(report["clips"]), len(rv_rounds))
    finally:
        if guard:
            guard.stop()
            report["cs2_ram_peak"] = round(guard.peak)
            report["cs2_ram_guard_tripped"] = guard.tripped
        if a.capture == "cs2" and m["demo"]:
            import cs2
            if not a.keep_cs2 and not was_running and cs2.cs2_running():
                if live is not None:
                    cs2.quit_cs2(live)
                if cs2.cs2_running():  # console gone or quit ignored: the runner started it, so close it hard
                    import subprocess
                    subprocess.run(["taskkill", "/IM", "cs2.exe", "/F"], capture_output=True)
                    log("CS2 closed (forced)")
            cs2.unstage_demo()

    # 4. edit
    log("editing")
    status("edit")
    parts: list[Path] = []
    P = work / "parts"
    first = edit.still(clips[rounds[0]][0], clips[rounds[0]][1], P / "first.png")
    parts.append(P / "00_intro.mp4")
    edit.part_still(first, edit.layer_card(P / "intro.png", script["title"], "CS2 COACH · MATCH REVIEW"),
                    voice("intro"), parts[-1], zoom=False, blur=True, text=script["intro"])
    for i, (r, c) in enumerate(zip(rv_rounds, script["clips"]), 1):
        n = r["round"]
        src, t_pause, t_move = clips[n]
        lead = next(x["lead"] for x in report["clips"] if x["round"] == n)
        a_part = P / f"{i:02d}a.mp4"
        edit.part_clip(src, max(t_move, t_pause - lead), t_pause, None, voice(f"r{n}_setup"), a_part,
                       subs=edit.sub_layers(P / f"{i:02d}a.png", c["setup"], secs[f"r{n}_setup"], 0.25))
        img = edit.still(src, t_pause, P / f"{i:02d}.png")
        scene = radar.Scene(detail, n, me)
        from_cs2 = next(x["source"] for x in report["clips"] if x["round"] == n) == "cs2"
        lay = edit.layer_freeze(P / f"{i:02d}f.png", n, r.get("title", ""), c["caption"],
                                radar.inset(scene, r["pause_tick"]) if from_cs2 else None)
        f_part = P / f"{i:02d}f.mp4"
        edit.part_still(img, lay, voice(f"r{n}_freeze"), f_part, text=c["freeze"])
        b_part = P / f"{i:02d}b.mp4"
        edit.part_clip(src, t_pause, t_pause + AFTER, None, None, b_part)
        parts += [a_part, f_part, b_part]
    last = clips[rounds[-1]]
    parts.append(P / "99_outro.mp4")
    edit.part_still(edit.still(last[0], last[1], P / "last.png"),
                    edit.layer_card(P / "outro.png", "Next match", "WHAT I WORK ON"), voice("outro"), parts[-1], zoom=False, blur=True,
                    text=script["outro"])
    video = work / "video.mp4"
    edit.join(parts, video)

    eng = work / "voice" / "engine.json"
    report["voice_engine"] = json.loads(eng.read_text()) if eng.exists() else None
    report.update(seconds=round(probe_seconds(video), 1), took_min=round((time.time() - t_start) / 60, 1), video=str(video))
    (work / "report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    log(f"done: {video} ({report['seconds']} s, {report['took_min']} min)")
    status("done", seconds=report["seconds"])
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception as e:
        traceback.print_exc()
        status("failed", error=str(e)[:200])
        sys.exit(1)
