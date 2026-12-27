import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { getMatch } from "@/lib/matches";
import { currentSteamId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The video runner (step 6) runs on your own PC only: it drives CS2 and the GPU. Never on the public site.
const RUNNER = path.resolve(process.cwd(), "..", "runner");
const PY = path.resolve(process.cwd(), "..", "parser", ".venv", "Scripts", "python.exe");
const enabled = () => process.env.NODE_ENV !== "production" && process.env.COACH_RUNNER === "1" && existsSync(path.join(RUNNER, "run.py"));

type Ctx = { params: Promise<{ id: string }> };

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function state(id: string) {
  const dir = path.join(RUNNER, "out", id);
  const f = path.join(dir, "status.json");
  const video = path.join(dir, "video.mp4");
  if (!existsSync(f)) return { stage: existsSync(video) ? "done" : "none" };
  const s = JSON.parse(readFileSync(f, "utf-8")) as { stage: string; pid?: number; done?: number; total?: number; seconds?: number };
  if (s.stage !== "done" && s.stage !== "failed" && s.pid && !alive(s.pid)) return { ...s, stage: "stopped" };
  return { ...s, error: undefined, hasVideo: existsSync(video) };
}

async function owned(id: string) {
  const steamid = await currentSteamId();
  if (!steamid) return null;
  const m = getMatch(steamid, id);
  return m && m.status === "done" ? m : null;
}

/** GET: runner state; ?file=1 streams the finished video (with range requests for seeking). */
export async function GET(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!enabled()) return NextResponse.json({ enabled: false });
  if (!(await owned(id))) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (req.nextUrl.searchParams.get("file") !== "1") return NextResponse.json({ enabled: true, ...state(id) });

  const file = path.join(RUNNER, "out", id, "video.mp4");
  if (!existsSync(file)) return NextResponse.json({ error: "no video" }, { status: 404 });
  const size = statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") ?? "");
  const start = range && range[1] ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
  return new NextResponse(body, {
    status: range ? 206 : 200,
    headers: {
      "content-type": "video/mp4",
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
      "cache-control": "no-store",
    },
  });
}

/** POST {capture: "cs2" | "radar"}: start the runner for this match (one run at a time). */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!enabled()) return NextResponse.json({ error: "runner off" }, { status: 404 });
  if (!(await owned(id))) return NextResponse.json({ error: "not found" }, { status: 404 });
  const s = state(id);
  if (["script", "voice", "clips", "edit"].includes(s.stage)) return NextResponse.json({ error: "running" }, { status: 409 });
  const body = (await req.json().catch(() => ({}))) as { capture?: string; fresh?: boolean };
  const args = ["run.py", id, "--capture", body.capture === "radar" ? "radar" : "cs2"];
  if (body.fresh) args.push("--fresh");
  const dir = path.join(RUNNER, "out", id);
  mkdirSync(dir, { recursive: true });
  const log = openSync(path.join(dir, "run.log"), "a");
  const child = spawn(PY, args, { cwd: RUNNER, detached: true, stdio: ["ignore", log, log], windowsHide: true });
  child.unref();
  // Mark it running right away, so a second click before the runner writes its own status is refused.
  writeFileSync(path.join(dir, "status.json"), JSON.stringify({ stage: "script", pid: child.pid, at: Date.now() / 1000 }));
  return NextResponse.json({ started: true, pid: child.pid }, { status: 202 });
}
