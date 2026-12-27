# Video runner (step 6)

Turns a reviewed match into a narrated video. Your own Windows PC only (never on a public site).

## Start it
- On the site: open a match → after the AI review → **Make the video** (or **2D only (no CS2)**).
  Needs `COACH_RUNNER=1` in `web/.env.local` (local only; the button is hidden in production).
- Or by hand: `..\parser\.venv\Scripts\python.exe run.py <match id> [--capture cs2|radar] [--rounds N] [--fresh]`

Output: `out/<match id>/video.mp4`, `report.json` (timings, clip sources, voice engine; no narration text), `run.log`.

## What it does
1. **Script**: Claude Code (your own login, `claude -p`) writes a first-person voice-over from the review (`narrate.py`, tone from TONE.md). Cached in `script.json`; never printed.
2. **Voice**: `tts.py` in `.venv-tts` — Chatterbox clone from `voice/ref.wav` (your own recording, not included), Kokoro stock voice as fallback. See Voice setup.
3. **Clips**: CS2 starts with `-insecure -netconport 2121 -windowed -noborder -w 1920 -h 1080 -novid -nosound` (runner starts and closes it; your own launch options are untouched; `-insecure` = cannot join VAC servers). The demo is unpacked to `game/csgo/coach_runner/` (removed afterwards), played through the console port, POV locked on the player, recorded with ffmpeg ddagrab + NVENC. A clip that fails or is black falls back to a 2D radar clip.
4. **Edit**: title card → per round: play-up with subtitles → freeze frame (caption, zoomed radar inset, voice) → 1.5 s run-on → outro. Loudness normalised.

## PC load (85% rule)
- The runner and all its children are pinned to 2 of 16 threads at below-normal priority (`RUNNER_CORES`).
- Each ffmpeg step waits until CPU < 65% and RAM is under `RUNNER_RAM_LIMIT` (85).
- The voice model waits for 11% free RAM; CS2 waits for 34% free RAM. With the PC at ~70% RAM, CS2 playback can't start while you use the PC: run it when you are away (`RUNNER_RAM_LIMIT=97` lets it use more).

## Tunables
`RUNNER_CAPTURE=ddagrab|gdigrab`, `RUNNER_NETCON_PORT`, `STEAM_EXE`, `RUNNER_TTS_ENGINE=auto|chatterbox|kokoro|silent` (silent = pipeline tests).

## Voice setup
- **Clone (needs an NVIDIA GPU):** make a venv `runner\.venv-tts` with Python 3.12, then install `torch==2.6.0` + `torchaudio==2.6.0` (CUDA build), `chatterbox-tts==0.1.7`, `soundfile` and `psutil`. Download the Chatterbox weights once from Hugging Face (`ResembleAI/chatterbox`). Put 10 to 25 seconds of clean speech in `runner/voice/ref.wav`. Only clone your own voice, or a voice you have permission to use.
- **Stock voice:** put `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` in a folder, set `KOKORO_DIR` to it, and set `KOKORO_PYTHON` to a Python that has `kokoro_onnx`.
- **No voice:** `RUNNER_TTS_ENGINE=silent`.

## CS2 notes (tested 21 Nov 2026)
- CS2 has no `spec_player_by_accountid`; the runner uses `spec_mode 2` + `spec_player "<name>"`.
- `demoui` hides the playback bar; `quit` over the console is ignored during playback, so the runner closes CS2 hard after saving the restored settings.
- After a CS2 update old demos are refused ("incompatible with this game version"); the runner then uses 2D clips.
- CS2 needs ~11 GB RAM. With `RUNNER_RAM_LIMIT=85` and OBS open the guard will likely stop CS2 (2D fallback).

## Extra Python package
The runner uses the parser venv plus Pillow: `..\parser\.venv\Scripts\python.exe -m pip install pillow`. It also needs `ffmpeg` on your PATH.
