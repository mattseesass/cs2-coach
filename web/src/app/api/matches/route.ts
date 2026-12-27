import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { syncAuto } from "@/lib/autofetch";
import { ensureUser } from "@/lib/trainer-store";
import { currentSteamId } from "@/lib/session";
import {
  MAX_PENDING_PER_USER,
  MAX_UPLOAD_BYTES,
  kickWorker,
  listMatches,
  newMatchId,
  pendingCount,
  queueUpload,
  uploadDir,
} from "@/lib/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the player's matches (newest first). */
export async function GET() {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  kickWorker();
  // Auto-fetch: look for new matches on ZeroStrike in the background (throttled per player).
  void syncAuto(steamid).catch(() => {});
  return NextResponse.json({ matches: listMatches(steamid) });
}

const g = globalThis as unknown as { __coachUploads?: Map<string, number> };
const uploading = (g.__coachUploads ??= new Map<string, number>());

const DEM_MAGIC = Buffer.from("PBDEMS2\0", "latin1");
const BZ2_MAGIC = Buffer.from("BZh", "latin1");
const GZ_MAGIC = Buffer.from([0x1f, 0x8b]);

/**
 * POST: raw file body (not multipart), streamed to disk. Header x-file-name carries the original name.
 * Accepts CS2 .dem, .dem.bz2 and .dem.gz (checked by the file's first bytes, not the name).
 */
export async function POST(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  ensureUser(steamid);
  // Uploads in flight count too (the row is only written when the file is complete).
  if (pendingCount(steamid) + (uploading.get(steamid) ?? 0) >= MAX_PENDING_PER_USER)
    return NextResponse.json({ error: "too_many_pending" }, { status: 429 });
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "too_big" }, { status: 413 });
  if (!req.body) return NextResponse.json({ error: "empty" }, { status: 400 });

  const id = newMatchId();
  mkdirSync(uploadDir(), { recursive: true });
  const tmp = path.join(uploadDir(), `${id}.part`);
  uploading.set(steamid, (uploading.get(steamid) ?? 0) + 1);
  try {
    return await receive(req, steamid, tmp);
  } finally {
    const n = (uploading.get(steamid) ?? 1) - 1;
    if (n > 0) uploading.set(steamid, n);
    else uploading.delete(steamid);
  }
}

async function receive(req: NextRequest, steamid: string, tmp: string) {
  const fileName = decodeURIComponent(req.headers.get("x-file-name") || "demo.dem");
  const id = path.basename(tmp, ".part");
  const out = createWriteStream(tmp);
  // Disk full or folder removed: remember the error instead of crashing the process; the loop checks it.
  let writeError: Error | null = null;
  out.on("error", (e) => {
    writeError = e;
  });
  let size = 0;
  let head = Buffer.alloc(0);
  let kind: "dem" | "bz2" | "gz" | null = null;
  const fail = async (error: string, status: number) => {
    // The stream opens its file asynchronously: wait until it is closed, then delete the partial file.
    await new Promise<void>((r) => (out.closed ? r() : (out.once("close", () => r()), out.destroy())));
    rmSync(tmp, { force: true });
    return NextResponse.json({ error }, { status });
  };
  const reader = req.body!.getReader();
  // A browser tab closed mid-upload: stop reading so the handler ends and the partial file is removed.
  const onAbort = () => void reader.cancel().catch(() => {});
  req.signal.addEventListener("abort", onAbort);
  try {
    for (;;) {
      if (req.signal.aborted) throw new Error("aborted");
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_UPLOAD_BYTES) {
        await reader.cancel();
        return fail("too_big", 413);
      }
      if (!kind) {
        head = Buffer.concat([head, Buffer.from(value)]).subarray(0, 8);
        if (head.length >= 8) {
          if (head.equals(DEM_MAGIC)) kind = "dem";
          else if (head.subarray(0, 3).equals(BZ2_MAGIC)) kind = "bz2";
          else if (head.subarray(0, 2).equals(GZ_MAGIC)) kind = "gz";
          else {
            await reader.cancel();
            return fail("not_a_demo", 415);
          }
        }
      }
      if (writeError) throw writeError;
      if (!out.write(value))
        await new Promise<void>((r) => {
          out.once("drain", () => r());
          out.once("error", () => r());
          out.once("close", () => r());
        });
    }
    await new Promise<void>((res, rej) => out.end((e?: Error | null) => (e ? rej(e) : res())));
  } catch {
    return fail("upload_broken", 400);
  } finally {
    req.signal.removeEventListener("abort", onAbort);
  }
  if (req.signal.aborted) return fail("upload_broken", 400);
  if (writeError) return fail("upload_broken", 500);
  if (!kind || size < 1024 * 1024) return fail(kind ? "too_small" : "not_a_demo", 415);
  const match = queueUpload(steamid, id, tmp, fileName, kind);
  return NextResponse.json({ match }, { status: 201 });
}
