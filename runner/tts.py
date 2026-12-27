"""Text-to-speech for the CS2 Coach video runner.

Usage (run with the TTS venv, see README.md):
    runner\\.venv-tts\\Scripts\\python.exe runner\\tts.py --in lines.json --out-dir DIR
        [--ref runner\\voice\\ref.wav] [--engine auto|chatterbox|kokoro]

lines.json = [{"id": "l1", "text": "..."}, ...]
Writes DIR/<id>.wav (mono, 24 kHz) and prints one JSON line per file:
    {"id": ..., "path": ..., "seconds": ..., "engine": ...}
All other messages go to stderr, so stdout stays machine-readable.

Engines:
  chatterbox  zero-shot clone of the --ref voice (GPU, ResembleAI Chatterbox)
  kokoro      stock voice (CPU, set KOKORO_DIR). Fallback when cloning is not possible.
  auto        chatterbox when the ref exists and the model loads, else kokoro.
The model loads once for all lines.
"""
import argparse, json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_REF = os.path.join(HERE, "voice", "ref.wav")
KOKORO_DIR = os.environ.get("KOKORO_DIR", os.path.join(HERE, "kokoro"))
KOKORO_VOICE = "am_michael"   # stock male voice
SYSTEM_PY = os.environ.get("KOKORO_PYTHON", "python")  # a Python that has kokoro_onnx
HF_SNAPSHOTS = os.path.join(os.path.expanduser("~"), ".cache", "huggingface", "hub",
                            "models--ResembleAI--chatterbox", "snapshots")


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def low_priority(threads=4):
    try:
        import psutil
        psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
    except Exception:
        pass
    os.environ.setdefault("OMP_NUM_THREADS", str(threads))


def safe_id(s):
    s = re.sub(r"[^A-Za-z0-9_.-]", "_", str(s))
    if not s or s.startswith("."):
        raise ValueError(f"bad id: {s!r}")
    return s


# Real stdout is kept for the JSON result lines only; everything else (library prints) goes to stderr.
RESULT_OUT = sys.stdout


def emit(lid, path, seconds, engine):
    print(json.dumps({"id": lid, "path": os.path.abspath(path),
                      "seconds": round(seconds, 3), "engine": engine}), file=RESULT_OUT, flush=True)


# ---------------- chatterbox ----------------
def chatterbox_snapshot():
    if not os.path.isdir(HF_SNAPSHOTS):
        return None
    need = ["ve.safetensors", "t3_cfg.safetensors", "s3gen.safetensors", "tokenizer.json"]
    for d in sorted(os.listdir(HF_SNAPSHOTS)):
        p = os.path.join(HF_SNAPSHOTS, d)
        if all(os.path.exists(os.path.join(p, f)) for f in need):
            return p
    return None


def stream_safetensors(path, dev):
    """Read a .safetensors file one tensor at a time (no memory map) and move each tensor to dev.
    Peak extra PC RAM = the largest single tensor, not the whole file."""
    import struct, torch
    dt = {"F32": torch.float32, "F16": torch.float16, "BF16": torch.bfloat16, "F64": torch.float64,
          "I64": torch.int64, "I32": torch.int32, "I16": torch.int16, "I8": torch.int8,
          "U8": torch.uint8, "BOOL": torch.bool}
    out = {}
    with open(path, "rb") as f:
        n = struct.unpack("<Q", f.read(8))[0]
        hdr = json.loads(f.read(n))
        base = 8 + n
        for k, v in hdr.items():
            if k == "__metadata__":
                continue
            s, e = v["data_offsets"]
            if e == s:
                out[k] = torch.empty(v["shape"], dtype=dt[v["dtype"]], device=dev)
                continue
            f.seek(base + s)
            buf = bytearray(f.read(e - s))
            out[k] = torch.frombuffer(buf, dtype=dt[v["dtype"]]).reshape(v["shape"]).to(dev)
            del buf
    return out


def load_chatterbox_on_gpu(ckpt, ChatterboxTTS):
    """Same as ChatterboxTTS.from_local(ckpt, "cuda"), but builds the modules and loads the
    weights straight on the GPU. This keeps PC RAM use low (the 85% RAM rule)."""
    import torch
    from pathlib import Path
    from chatterbox.models.t3 import T3
    from chatterbox.models.s3gen import S3Gen
    from chatterbox.models.voice_encoder import VoiceEncoder
    from chatterbox.models.tokenizers import EnTokenizer
    ckpt = Path(ckpt)
    dev = "cuda"
    with torch.device(dev):
        ve = VoiceEncoder()
        ve.load_state_dict(stream_safetensors(ckpt / "ve.safetensors", dev))
        ve.to(dev).eval()
        t3 = T3()
        sd = stream_safetensors(ckpt / "t3_cfg.safetensors", dev)
        if "model" in sd.keys():
            sd = sd["model"][0]
        t3.load_state_dict(sd); del sd
        t3.to(dev).eval()
        s3gen = S3Gen()
        sd = stream_safetensors(ckpt / "s3gen.safetensors", dev)
        s3gen.load_state_dict(sd, strict=False); del sd
        s3gen.to(dev).eval()
    tok = EnTokenizer(str(ckpt / "tokenizer.json"))
    return ChatterboxTTS(t3, s3gen, ve, tok, dev, conds=None)


def run_chatterbox(lines, out_dir, ref, args):
    os.environ.setdefault("HF_HUB_OFFLINE", "1")   # use the downloaded weights only
    import torch, soundfile as sf
    from chatterbox.tts import ChatterboxTTS
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA not available")
    torch.set_num_threads(4)
    ckpt = chatterbox_snapshot()
    if not ckpt:
        raise RuntimeError("Chatterbox weights not found in " + HF_SNAPSHOTS)
    t0 = time.time()
    model = load_chatterbox_on_gpu(ckpt, ChatterboxTTS)
    model.prepare_conditionals(ref, exaggeration=args.exaggeration)
    log(f"[chatterbox] loaded in {time.time()-t0:.1f} s, ref={ref}")
    if args.seed is not None:
        torch.manual_seed(args.seed)
    for ln in lines:
        t1 = time.time()
        wav = model.generate(ln["text"], exaggeration=args.exaggeration,
                             cfg_weight=args.cfg_weight, temperature=args.temperature)
        a = wav.squeeze().detach().cpu().numpy()
        path = os.path.join(out_dir, ln["id"] + ".wav")
        sf.write(path, a, model.sr, subtype="PCM_16")
        log(f"[chatterbox] {ln['id']}: {len(a)/model.sr:.2f} s audio in {time.time()-t1:.1f} s")
        emit(ln["id"], path, len(a) / model.sr, "chatterbox")
    if torch.cuda.is_available():
        log(f"[chatterbox] peak VRAM {torch.cuda.max_memory_allocated()/2**30:.2f} GB")


# ---------------- kokoro ----------------
def kokoro_available_here():
    try:
        import kokoro_onnx, onnxruntime  # noqa: F401
        return True
    except Exception:
        return False


def run_kokoro(lines, out_dir, args):
    import onnxruntime as ort, soundfile as sf
    from kokoro_onnx import Kokoro
    so = ort.SessionOptions(); so.intra_op_num_threads = 4; so.inter_op_num_threads = 1
    sess = ort.InferenceSession(os.path.join(KOKORO_DIR, "kokoro-v1.0.int8.onnx"), so,
                                providers=["CPUExecutionProvider"])
    k = Kokoro.from_session(sess, os.path.join(KOKORO_DIR, "voices-v1.0.bin"))
    for ln in lines:
        t1 = time.time()
        a, sr = k.create(ln["text"], voice=args.kokoro_voice, speed=args.speed, lang="en-us")
        path = os.path.join(out_dir, ln["id"] + ".wav")
        sf.write(path, a, sr, subtype="PCM_16")
        log(f"[kokoro] {ln['id']}: {len(a)/sr:.2f} s audio in {time.time()-t1:.1f} s")
        emit(ln["id"], path, len(a) / sr, "kokoro")


def kokoro_via_system_python(argv):
    """The TTS venv has no kokoro_onnx; run this script again with system Python (it has kokoro)."""
    cmd = [SYSTEM_PY, os.path.abspath(__file__)] + argv
    log("[kokoro] running with system Python: " + SYSTEM_PY)
    return subprocess.call(cmd)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--ref", default=DEFAULT_REF)
    ap.add_argument("--engine", default="auto", choices=["auto", "chatterbox", "kokoro"])
    ap.add_argument("--exaggeration", type=float, default=0.5)
    ap.add_argument("--cfg-weight", type=float, default=0.3)  # 0.3: keeps the cloned accent softer
    ap.add_argument("--temperature", type=float, default=0.8)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--kokoro-voice", default=KOKORO_VOICE)
    ap.add_argument("--speed", type=float, default=1.0)
    args = ap.parse_args()

    low_priority()
    sys.stdout = sys.stderr   # libraries print to stdout; keep stdout clean for JSON lines
    with open(args.inp, encoding="utf-8") as f:
        raw = json.load(f)
    lines = []
    for item in raw:
        text = str(item.get("text", "")).strip()
        if not text:
            log(f"skip empty line {item.get('id')!r}")
            continue
        lines.append({"id": safe_id(item["id"]), "text": text})
    if not lines:
        sys.exit("no lines")
    os.makedirs(args.out_dir, exist_ok=True)

    engine = args.engine
    if engine in ("auto", "chatterbox"):
        if not os.path.isfile(args.ref):
            if engine == "chatterbox":
                sys.exit(f"ref wav not found: {args.ref}")
            log(f"[auto] no ref at {args.ref}; using kokoro")
            engine = "kokoro"
        else:
            try:
                run_chatterbox(lines, args.out_dir, args.ref, args)
                return 0
            except Exception as e:
                if engine == "chatterbox":
                    raise
                log(f"[auto] chatterbox failed ({type(e).__name__}: {e}); using kokoro")
                engine = "kokoro"

    if kokoro_available_here():
        run_kokoro(lines, args.out_dir, args)
        return 0
    # force kokoro in the child so it does not try chatterbox again
    argv, skip = [], False
    for a in sys.argv[1:]:
        if skip:
            skip = False; continue
        if a == "--engine":
            skip = True; continue
        if a.startswith("--engine="):
            continue
        argv.append(a)
    argv += ["--engine", "kokoro"]
    return kokoro_via_system_python(argv)


if __name__ == "__main__":
    sys.exit(main())
