"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AutoStatus } from "@/lib/autofetch";
import type { MatchRow } from "@/lib/matches";

const ERRORS: Record<string, string> = {
  not_a_demo: "That file is not a CS2 demo. Use a .dem, .dem.gz or .dem.bz2 file.",
  too_big: "That file is too big (max 800 MB).",
  too_small: "That file is too small to be a full match.",
  too_many_pending: "You already have 3 demos waiting. Wait for one to finish.",
  upload_broken: "The upload broke. Try again.",
  "not logged in": "Your login ran out. Log in again.",
};

const STATUS: Record<MatchRow["status"], string> = {
  queued: "Waiting",
  parsing: "Reading demo…",
  done: "Ready",
  failed: "Failed",
  not_in_demo: "You're not in it",
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function MatchesClient({ initial, initialAuto }: { initial: MatchRow[]; initialAuto: AutoStatus }) {
  const router = useRouter();
  const [matches, setMatches] = useState(initial);
  const [auto, setAuto] = useState(initialAuto);
  const [checking, setChecking] = useState(false);
  const [drag, setDrag] = useState(false);
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/matches", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setMatches(((await r.json()) as { matches: MatchRow[] }).matches);
    const a = await fetch("/api/auto", { cache: "no-store" }).catch(() => null);
    if (a?.ok) setAuto((await a.json()) as AutoStatus);
  }, []);

  const checkNow = useCallback(async () => {
    setChecking(true);
    const a = await fetch("/api/auto", { method: "POST" }).catch(() => null);
    if (a?.ok) setAuto((await a.json()) as AutoStatus);
    setChecking(false);
    void refresh();
  }, [refresh]);

  // Look for new auto-fetched matches when the page opens.
  useEffect(() => {
    if (initialAuto.configured) void checkNow();
  }, [initialAuto.configured, checkNow]);

  // Poll fast while anything is downloading, waiting or being read; slowly while auto-fetch is on.
  const busy = auto.downloading > 0 || matches.some((m) => m.status === "queued" || m.status === "parsing");
  const slow = auto.configured && auto.connected;
  useEffect(() => {
    if (!busy && !slow) return;
    const t = setInterval(refresh, busy ? 2500 : 60_000);
    return () => clearInterval(t);
  }, [busy, slow, refresh]);

  const send = useCallback(
    (file: File) => {
      setError(null);
      if (!/\.dem(\.bz2|\.gz)?$/i.test(file.name)) {
        setError(ERRORS.not_a_demo);
        return;
      }
      setUpload({ name: file.name, pct: 0 });
      // XHR, not fetch: fetch has no upload progress, and big demos take a while.
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/matches");
      xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
      xhr.setRequestHeader("content-type", "application/octet-stream");
      xhr.upload.onprogress = (e) => e.lengthComputable && setUpload({ name: file.name, pct: e.loaded / e.total });
      xhr.onload = () => {
        setUpload(null);
        let body: { match?: MatchRow; error?: string } = {};
        try {
          body = JSON.parse(xhr.responseText);
        } catch {}
        if (xhr.status === 201 && body.match) {
          router.push(`/matches/${body.match.id}`);
        } else {
          setError(ERRORS[body.error ?? ""] ?? "The upload failed. Try again.");
          void refresh();
        }
      };
      xhr.onerror = () => {
        setUpload(null);
        setError(ERRORS.upload_broken);
      };
      xhr.send(file);
    },
    [refresh, router],
  );

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !upload) send(f);
  };

  return (
    <div className="matches">
      <p className="kicker">Match review</p>
      <h1 className="big">Upload a match</h1>
      <p className="lead">Drop a CS2 demo here. We read every round and find your 3 biggest problems. Nothing runs in your game.</p>

      <div
        className={`drop${drag ? " on" : ""}${upload ? " busy" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => !upload && input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !upload && input.current?.click()}
      >
        {upload ? (
          <>
            <b>Uploading {upload.name}</b>
            <div className="bar">
              <i style={{ width: `${Math.round(upload.pct * 100)}%` }} />
            </div>
            <span>{Math.round(upload.pct * 100)}%</span>
          </>
        ) : (
          <>
            <b>Drop your .dem file here</b>
            <span>or click to pick one · .dem, .dem.gz or .dem.bz2 · max 800 MB</span>
          </>
        )}
        <input
          ref={input}
          type="file"
          accept=".dem,.bz2,.gz"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) send(f);
          }}
        />
      </div>
      {error ? <p className="error">{error}</p> : null}

      {auto.configured ? (
        <div className={`auto${auto.connected ? " on" : ""}`}>
          {auto.connected ? (
            <>
              <b>Auto-fetch is on</b>
              <span>
                {auto.downloading
                  ? `Downloading ${auto.downloading === 1 ? "a new match" : `${auto.downloading} new matches`} from Valve…`
                  : auto.pollError
                    ? auto.pollError
                    : "New matchmaking games show up here by themselves, about 10–20 minutes after the match ends."}
              </span>
              <button type="button" className="linkbtn" onClick={checkNow} disabled={checking}>
                {checking ? "Checking…" : "Check now"}
              </button>
            </>
          ) : (
            <>
              <b>Get your matches without uploading</b>
              <span>
                Connect your matchmaking history once (Steam authentication code). After that, every new match lands here by
                itself.
              </span>
              <a className="steam-btn" href={auto.connectUrl} target="_blank" rel="noopener">
                Connect match history
              </a>
              <button type="button" className="linkbtn" onClick={checkNow} disabled={checking}>
                {checking ? "Checking…" : "I connected it"}
              </button>
            </>
          )}
          {auto.error ? <small className="auto-err">Can&apos;t reach the match service right now. Upload still works.</small> : null}
        </div>
      ) : null}

      <details className="howto">
        <summary>Where do I find my demos?</summary>
        <ol className="plain">
          <li>
            In CS2, open <b>Watch → Your Matches</b> and download the match.
          </li>
          <li>
            The file lands in <code>Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\replays</code>.
          </li>
          <li>FACEIT: download the demo from the match room. The .dem.gz file works as it is.</li>
        </ol>
      </details>

      {matches.length ? (
        <div className="mlist">
          {matches.map((m) => (
            <Link key={m.id} href={`/matches/${m.id}`} className={`mrow s-${m.status}`}>
              <span className="mmap">
                {m.map ? m.map.replace(/^de_/, "") : (m.file_name ?? "demo")}
                {m.source === "auto" ? <em className="mauto">auto</em> : null}
              </span>
              <span className="mscore">
                {m.summary ? `${m.summary.score.won}–${m.summary.score.lost}` : ""}
              </span>
              <span className="mkd">
                {m.summary ? `${m.summary.player.kills}/${m.summary.player.deaths}` : ""}
              </span>
              <span className="mstat">
                {STATUS[m.status]}
                {m.status === "queued" && m.queue_position && m.queue_position > 1 ? ` (#${m.queue_position})` : ""}
              </span>
              <span className="mdate" suppressHydrationWarning>
                {fmtDate(m.created_at)}
              </span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
