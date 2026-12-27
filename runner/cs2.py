"""Drive CS2 demo playback through its own console port and record clips with ffmpeg.

VAC-safe: nothing reads or writes game memory. CS2 is started with -insecure (it then cannot join VAC servers at all)
and -netconport (the game's own console over 127.0.0.1). The runner starts and closes CS2 itself, so your normal
launch options stay untouched. Demo playback only.
"""
from __future__ import annotations

import bz2
import gzip
import os
import re
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

from common import FPS, TICK, ffmpeg, log, ram_pct, wait_for_ram

PORT = int(os.environ.get("RUNNER_NETCON_PORT", "2121"))
STEAM = Path(os.environ.get("STEAM_EXE", "C:/Program Files (x86)/Steam/steam.exe"))
LAUNCH = ["-insecure", "-netconport", str(PORT), "-windowed", "-noborder", "-w", "1920", "-h", "1080", "-novid",
          "-nosound", "-console"]
STEAMID_BASE = 76561197960265728
CS2_RAM_PCT = float(os.environ.get("RUNNER_CS2_RAM_PCT", "15"))  # free RAM needed to start CS2 (a guard watches the rest)


class NetCon:
    """CS2's console over 127.0.0.1 (opened by -netconport)."""

    def __init__(self, timeout: float = 5.0):
        self.sock = socket.create_connection(("127.0.0.1", PORT), timeout=timeout)
        self.sock.setblocking(False)

    def send(self, *cmds: str) -> None:
        for c in cmds:
            self.sock.sendall((c.strip() + "\n").encode())
            time.sleep(0.03)

    def drain(self) -> str:
        out = []
        while True:
            try:
                b = self.sock.recv(65536)
            except (BlockingIOError, socket.timeout):
                break
            if not b:
                break
            out.append(b.decode("utf-8", "ignore"))
        return "".join(out)

    def wait_for(self, pattern: str, timeout: float) -> re.Match | None:
        rx, seen, end = re.compile(pattern), "", time.time() + timeout
        while time.time() < end:
            seen += self.drain()
            m = rx.search(seen)
            if m:
                return m
            time.sleep(0.1)
        return None

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


def cs2_running() -> bool:
    r = subprocess.run(["tasklist", "/FI", "IMAGENAME eq cs2.exe", "/NH"], capture_output=True, text=True,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    return "cs2.exe" in r.stdout.lower()


def try_connect() -> NetCon | None:
    try:
        return NetCon(timeout=2)
    except OSError:
        return None


def start_cs2() -> tuple[NetCon, bool]:
    """Connect to CS2's console; start CS2 with the runner's launch options when it is not running.
    Returns (console, started_by_us)."""
    nc = try_connect()
    if nc:
        return nc, False
    if cs2_running():
        raise RuntimeError("CS2 is open without the runner's console port. Close CS2 and run again.")
    wait_for_ram(need_free_pct=CS2_RAM_PCT)
    log("starting CS2 (demo playback only, -insecure)")
    subprocess.Popen([str(STEAM), "-applaunch", "730", *LAUNCH], creationflags=subprocess.CREATE_NO_WINDOW)
    end = time.time() + 240
    while time.time() < end:
        time.sleep(3)
        nc = try_connect()
        if nc:
            time.sleep(20)  # let the main menu finish loading
            return nc, True
    raise RuntimeError("CS2 did not open its console port within 4 minutes")


def read_cvars(nc: NetCon, names: list[str]) -> dict[str, str]:
    """Current values, so the runner can put the player's own settings back (CS2 saves archive cvars)."""
    nc.drain()
    nc.send(*names)
    time.sleep(1.5)
    out, vals = nc.drain(), {}
    for n in names:
        m = re.search(rf"(?m)^\s*{re.escape(n)}\s*=\s*(\S+)", out)
        if m:
            vals[n] = m.group(1)
    return vals


def quit_cs2(nc: NetCon) -> None:
    try:
        saved = getattr(nc, "saved_cvars", {})
        if saved:  # undo the runner's clean-view settings in the player's saved config
            nc.send(*[f"{k} {v}" for k, v in saved.items()], "host_writeconfig")
            time.sleep(1.5)
        nc.send("disconnect", "quit")
    except OSError:
        pass
    nc.close()
    for _ in range(6):  # "quit" over the console is ignored during demo playback; run.py then closes it hard
        if not cs2_running():
            return
        time.sleep(2)


def csgo_dir() -> Path:
    import winreg
    roots = []
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
            roots.append(Path(winreg.QueryValueEx(k, "SteamPath")[0]))
    except OSError:
        pass
    roots.append(Path("C:/Program Files (x86)/Steam"))
    for steam in roots:
        libs = [steam]
        try:
            vdf = (steam / "steamapps" / "libraryfolders.vdf").read_text(errors="ignore")
            libs += [Path(m.group(1).replace("\\\\", "\\")) for m in re.finditer(r'"path"\s+"([^"]+)"', vdf)]
        except OSError:
            pass
        for lib in libs:
            d = lib / "steamapps" / "common" / "Counter-Strike Global Offensive" / "game" / "csgo"
            if (d / "steam.inf").exists():
                return d
    raise RuntimeError("CS2 install not found")


def stage_demo(demo: Path, match_id: str) -> str:
    """Unpack the demo into CS2's folder (playdemo needs a plain .dem under game/csgo). Returns the playdemo name."""
    dest_dir = csgo_dir() / "coach_runner"
    dest_dir.mkdir(exist_ok=True)
    for old in dest_dir.glob("*.dem"):
        if old.stem != match_id:
            old.unlink(missing_ok=True)
    dest = dest_dir / f"{match_id}.dem"
    if not dest.exists():
        opener = bz2.open if demo.name.endswith(".bz2") else gzip.open if demo.name.endswith(".gz") else open
        with opener(demo, "rb") as src, open(dest.with_suffix(".part"), "wb") as out:
            shutil.copyfileobj(src, out, 1 << 20)
        dest.with_suffix(".part").replace(dest)
    return f"coach_runner/{match_id}"


def unstage_demo() -> None:
    try:
        shutil.rmtree(csgo_dir() / "coach_runner", ignore_errors=True)
    except RuntimeError:
        pass


CLEAN = ["r_show_build_info 0", "cl_showfps 0", "spec_show_xray 0", "demo_timescale 1", "cl_draw_only_deathnotices 0",
         "cl_drawhud 1", "cl_spec_show_bindings 0", "cl_hud_telemetry_frametime_show 0", "cl_hud_telemetry_ping_show 0", "cl_hud_telemetry_net_misdelivery_show 0"]


BAD_LOAD = r"(?i)(incompatible with this game version|Disconnected|failed to load demo|couldn.t open demo)"
_POS = r"setpos\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)"


def in_map(nc: NetCon) -> bool:
    """True when a map is loaded (getpos answers only in a map, not in the main menu)."""
    nc.drain()
    nc.send("getpos")
    return nc.wait_for(_POS, 3) is not None


def load_demo(nc: NetCon, name: str, log_file: Path | None = None) -> None:
    """playdemo, then wait until the map is really loaded. Raises when CS2 refuses the demo
    (e.g. "Demo file is incompatible with this game version" after a CS2 update)."""
    nc.drain()
    nc.send(f"playdemo {name}")
    seen, end = "", time.time() + 150
    while time.time() < end:
        time.sleep(2)
        seen += nc.drain()
        if re.search(BAD_LOAD, seen):
            break
        if time.time() > end - 140 and in_map(nc):
            break
    if log_file:
        log_file.write_text(seen[-20000:], encoding="utf-8", errors="ignore")
    m = re.search(BAD_LOAD + r".{0,80}", seen)
    if m:
        raise RuntimeError(f"CS2 refused the demo: {m.group(0)[:120]}")
    if not in_map(nc):
        raise RuntimeError("demo did not load (no map after 150 s)")
    time.sleep(8)  # textures and players settle
    nc.saved_cvars = read_cvars(nc, [c.split()[0] for c in CLEAN])
    nc.send("demo_pause", *CLEAN, "demoui")  # demoui toggles the playback bar off (it is on after load)
    time.sleep(1)


def follow(nc: NetCon, name: str) -> bool:
    """First-person view of the player. CS2 has no spec_player_by_accountid / spec_lock_to_accountid (tested 21 Nov
    2026): spec_mode 2 = in-eye, then spec_player by name. Returns True when the console confirms the target."""
    nc.drain()
    safe = name.replace('"', "")
    nc.send("spec_mode 2", f'spec_player "{safe}"')
    time.sleep(1.2)
    out = nc.drain()
    return f"({safe})" in out or safe in out


def window_rect() -> tuple[int, int, int, int] | None:
    """Client area of the CS2 window on screen (x, y, w, h)."""
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes
    u = ctypes.windll.user32
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass
    hwnd = u.FindWindowW(None, "Counter-Strike 2")
    if not hwnd:
        return None
    u.ShowWindow(hwnd, 9)
    u.keybd_event(0x12, 0, 0, 0)
    u.keybd_event(0x12, 0, 2, 0)
    u.SetForegroundWindow(hwnd)
    r = wintypes.RECT()
    u.GetClientRect(hwnd, ctypes.byref(r))
    pt = wintypes.POINT(0, 0)
    u.ClientToScreen(hwnd, ctypes.byref(pt))
    return pt.x, pt.y, r.right - r.left, r.bottom - r.top


def capture_cmd(rect: tuple[int, int, int, int], seconds: float, out: Path) -> list[str]:
    """Screen capture of the CS2 window. ddagrab (GPU desktop duplication + NVENC) costs almost no CPU."""
    x, y, w, h = rect
    w, h = w - w % 2, h - h % 2
    method = os.environ.get("RUNNER_CAPTURE", "ddagrab")
    if method == "ddagrab":
        src = ["-f", "lavfi", "-i", f"ddagrab=output_idx=0:framerate={FPS}:offset_x={x}:offset_y={y}:video_size={w}x{h}:draw_mouse=0"]
        enc = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "18"]
    else:
        src = ["-f", "gdigrab", "-framerate", str(FPS), "-draw_mouse", "0", "-offset_x", str(x), "-offset_y", str(y),
               "-video_size", f"{w}x{h}", "-i", "desktop"]
        enc = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "18", "-pix_fmt", "yuv420p"]
    return [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y", *src, "-t", f"{seconds:.2f}", *enc, str(out)]


def record_clip(nc: NetCon, name: str, start_tick: int, seconds: float, out: Path) -> float:
    """Jump to start_tick (paused), then record while the demo plays. Returns where the demo started moving in the
    file (seconds), so the edit can find the pause tick exactly."""
    from common import ram_limit
    stop_at = max(97.0, ram_limit())  # RUNNER_RAM_LIMIT=100 (manual override) disables this stop too
    if ram_pct() > stop_at:
        raise RuntimeError(f"RAM above {stop_at:.0f}%")
    nc.send("demo_pause", f"demo_gototick {start_tick}")
    time.sleep(2.5)
    nc.send("demo_pause")
    if not follow(nc, name):
        follow(nc, name)  # target may not be spawned yet right after a jump; one retry
    time.sleep(0.5)
    rect = window_rect()
    if not rect:
        raise RuntimeError("CS2 window not found")
    p = subprocess.Popen(capture_cmd(rect, seconds + 1.6, out), stdin=subprocess.DEVNULL, stderr=subprocess.PIPE,
                         creationflags=0x00004000 | subprocess.CREATE_NO_WINDOW)
    time.sleep(0.8)
    nc.send("demo_resume")
    _, err = p.communicate(timeout=seconds + 60)
    nc.send("demo_pause")
    if p.returncode != 0:
        raise RuntimeError(f"capture failed: {err.decode(errors='ignore')[-300:]}")
    return motion_start(out)


def motion_start(clip: Path) -> float:
    """End of the still frames at the start (the demo was paused while recording began)."""
    r = subprocess.run([ffmpeg(), "-hide_banner", "-i", str(clip), "-t", "4", "-vf", "freezedetect=n=0.003:d=0.2", "-map", "0:v",
                        "-f", "null", "-"], capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
    m = re.search(r"freeze_end:\s*([\d.]+)", r.stderr)
    return float(m.group(1)) if m else 0.8


def frame_is_black(clip: Path, at: float) -> bool:
    r = subprocess.run([ffmpeg(), "-hide_banner", "-ss", f"{at:.2f}", "-i", str(clip), "-frames:v", "1", "-vf",
                        "signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-f", "null", "-"],
                       capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
    m = re.search(r"YAVG=([\d.]+)", r.stderr)
    return not m or float(m.group(1)) < 12


class RamGuard:
    """85% rule while CS2 runs: if total RAM stays above the limit for ~10 s, kill CS2 at once.
    The runner then falls back to 2D clips."""

    def __init__(self, limit: float):
        import threading
        self.limit, self.tripped, self.peak = limit, False, 0.0
        self._stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)
        self._t.start()

    def _run(self) -> None:
        over = 0
        while not self._stop.wait(3):
            r = ram_pct()
            self.peak = max(self.peak, r)
            over = over + 1 if r > self.limit else 0
            if over >= 3:
                self.tripped = True
                log(f"RAM {r:.0f}% > {self.limit:.0f}%: closing CS2")
                subprocess.run(["taskkill", "/IM", "cs2.exe", "/F"], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
                return

    def stop(self) -> None:
        self._stop.set()
