"""Shared bits for the video runner (step 6). Runs only on your own PC. Nothing here touches the game's memory or
files beyond copying a demo into CS2's folder; the game is driven through its own console port (-netconport)."""
from __future__ import annotations

import ctypes
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent            # .../CS2 Coach/runner
COACH = ROOT.parent
WEB = COACH / "web"
DATA = WEB / "data"
OUT = ROOT / "out"
TICK = 64                                         # CS2 demos: 64 ticks per second
FPS = 60
W, H = 1920, 1080
FONT_BOLD = "C:/Windows/Fonts/bahnschrift.ttf"
FONT_HEAVY = "C:/Windows/Fonts/impact.ttf"


def log(*a) -> None:
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ---------------------------------------------------------------- PC load (85% rule)

class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong), ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


def ram_pct() -> float:
    s = _MemStatus()
    s.dwLength = ctypes.sizeof(s)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s))
    return 100.0 * (1 - s.ullAvailPhys / s.ullTotalPhys)


def ram_limit() -> float:
    return float(os.environ.get("RUNNER_RAM_LIMIT", "85"))


def wait_for_ram(limit: float | None = None, need_free_pct: float = 0.0, max_wait_s: int = 3600) -> None:
    """Block until RAM use + what we are about to load stays under the limit."""
    limit = limit or ram_limit()
    t0 = time.time()
    while ram_pct() + need_free_pct > limit:
        if time.time() - t0 > max_wait_s:
            raise RuntimeError(f"RAM stayed above {limit:.0f}% for {max_wait_s // 60} min")
        log(f"waiting: RAM {ram_pct():.0f}% (+{need_free_pct:.0f}% needed) > {limit:.0f}%")
        time.sleep(20)


# ---------------------------------------------------------------- Coach data

def db() -> sqlite3.Connection:
    c = sqlite3.connect(DATA / "coach.db", timeout=10)
    c.row_factory = sqlite3.Row
    return c


def load_match(match_id: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", match_id):
        raise SystemExit("bad match id")
    with db() as c:
        m = c.execute("SELECT * FROM matches WHERE id = ?", (match_id,)).fetchone()
        rv = c.execute("SELECT * FROM match_reviews WHERE match_id = ?", (match_id,)).fetchone()
    if not m or m["status"] != "done":
        raise SystemExit("match not found or not parsed yet")
    detail = json.loads((DATA / "matches" / f"{match_id}.json").read_text(encoding="utf-8"))
    review = json.loads(rv["json"]) if rv and rv["status"] == "done" and rv["json"] else None
    demo = next((p for p in (DATA / "uploads" / f"{match_id}{ext}" for ext in (".dem", ".dem.bz2", ".dem.gz")) if p.exists()), None)
    return {"row": dict(m), "detail": detail, "review": review, "demo": demo}


def map_info(map_name: str | None) -> dict | None:
    maps = json.loads((WEB / "src" / "lib" / "maps.json").read_text(encoding="utf-8"))["maps"]
    return maps.get(map_name or "")


# ---------------------------------------------------------------- Claude (your own Claude Code login)

def claude_cli() -> str:
    p = os.environ.get("COACH_CLAUDE_CLI") or str(Path(os.environ.get("APPDATA", "")) / "npm" / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe")
    if not Path(p).exists():
        raise SystemExit("Claude Code CLI not found (set COACH_CLAUDE_CLI)")
    return p


def ask_claude(system: str, prompt: str, schema: dict, timeout_s: int = 300) -> dict:
    """Structured answer from Claude Code (-p). The API key is removed so it uses the subscription, never the API."""
    env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}
    args = [claude_cli(), "-p", "--output-format", "json", "--json-schema", json.dumps(schema), "--tools", "",
            "--no-session-persistence", "--setting-sources", "", "--model", "opus", "--system-prompt", system]
    r = subprocess.run(args, input=prompt, capture_output=True, text=True, encoding="utf-8", env=env, timeout=timeout_s,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        j = json.loads(r.stdout)
    except json.JSONDecodeError:
        raise RuntimeError(f"Claude Code exit {r.returncode}: {(r.stderr or r.stdout)[:200]}") from None
    if j.get("is_error") or r.returncode != 0 or not isinstance(j.get("structured_output"), dict):
        raise RuntimeError(f"Claude Code: {str(j.get('result') or j.get('subtype'))[:200]}")
    return j["structured_output"]


# ---------------------------------------------------------------- ffmpeg

def ffmpeg() -> str:
    exe = shutil.which("ffmpeg")
    if not exe:
        raise SystemExit("ffmpeg not found on PATH")
    return exe


def cpu_pct() -> float:
    """Total CPU use over ~0.5 s (Windows idle/kernel/user times)."""
    from ctypes import wintypes
    def times():
        i, k, u = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
        ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(i), ctypes.byref(k), ctypes.byref(u))
        f = lambda t: (t.dwHighDateTime << 32) | t.dwLowDateTime  # noqa: E731
        return f(i), f(k), f(u)
    a = times()
    time.sleep(0.5)
    b = times()
    idle, total = b[0] - a[0], (b[1] - a[1]) + (b[2] - a[2])
    return 100.0 * (1 - idle / total) if total else 0.0


def wait_for_cpu(limit: float = 65, max_wait_s: int = 1800) -> None:
    """Heavy steps start only when the PC has room (85% rule, with margin for the step itself)."""
    t0 = time.time()
    while (c := cpu_pct()) > limit and time.time() - t0 < max_wait_s:
        log(f"waiting: CPU {c:.0f}% > {limit:.0f}%")
        time.sleep(15)


def run_ff(args: list[str], what: str) -> None:
    """ffmpeg at low priority with few threads (85% rule)."""
    wait_for_cpu(float(os.environ.get("RUNNER_CPU_START", "65")))
    wait_for_ram()
    cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-filter_threads", "2", *args]
    r = subprocess.run(cmd, capture_output=True, text=True, creationflags=0x00004000 | subprocess.CREATE_NO_WINDOW)  # BELOW_NORMAL
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg ({what}) failed: {r.stderr.strip()[-400:]}")


def probe_seconds(path: Path) -> float:
    exe = shutil.which("ffprobe")
    r = subprocess.run([exe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
                       capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
    return float(r.stdout.strip() or 0)


def has_nvenc() -> bool:
    r = subprocess.run([ffmpeg(), "-hide_banner", "-encoders"], capture_output=True, text=True,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    return "h264_nvenc" in r.stdout


def venc() -> list[str]:
    """Video encoder args: NVENC on the GPU when present (no CPU cost), else x264 with 2 threads."""
    if has_nvenc():
        return ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "20", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-threads", "2", "-pix_fmt", "yuv420p"]


def python_exe() -> str:
    return sys.executable


def limit_cpu(cores: int | None = None) -> None:
    """85% rule: pin this process (and so every child: ffmpeg, the voice model, Claude Code) to a few cores at low
    priority, and cap thread pools. On a 16-thread CPU, 2 threads = at most ~12% of the PC."""
    n = os.cpu_count() or 8
    cores = cores or int(os.environ.get("RUNNER_CORES", max(2, n // 8)))
    mask = (1 << min(cores, n)) - 1
    mask <<= max(0, n - cores)  # use the last cores, away from the game / OBS on core 0
    from ctypes import wintypes
    k = ctypes.windll.kernel32
    k.GetCurrentProcess.restype = wintypes.HANDLE  # 64-bit pseudo handle, not a 32-bit int
    k.SetProcessAffinityMask.argtypes = [wintypes.HANDLE, ctypes.c_size_t]
    k.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    h = k.GetCurrentProcess()
    if not k.SetProcessAffinityMask(h, mask):
        log("could not limit CPU cores")
    k.SetPriorityClass(h, 0x00004000)  # BELOW_NORMAL
    for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "RAYON_NUM_THREADS"):
        os.environ[k] = str(cores)
