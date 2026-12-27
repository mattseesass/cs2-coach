"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

// Client-only: the trainer shows live clocks (daily countdown), so server HTML would never match.
const AimTrainer = dynamic(() => import("@/components/aim-trainer").then((m) => m.AimTrainer), { ssr: false });
import type { Mode, TrainerResult, TrainerSettings } from "@/components/aim-trainer/types";
import type { TrainerState } from "@/lib/trainer-store";

// Daily #1 = 1 Nov 2026 (UTC), same as the stand-alone trainer.
const dailyNumber = () => Math.floor((Date.now() - Date.UTC(2026, 10, 1)) / 86400000) + 1;

type Pending = { clientId: string; result: TrainerResult };

/** Runs that could not be sent yet (offline, server down). Kept per player in this browser and retried. */
function pendingKey(steamid: string) {
  return `coach-pending-${steamid}`;
}
function readPending(steamid: string): Pending[] {
  try {
    const v = localStorage.getItem(pendingKey(steamid));
    return v ? (JSON.parse(v) as Pending[]) : [];
  } catch {
    return [];
  }
}
function writePending(steamid: string, list: Pending[]) {
  try {
    if (list.length) localStorage.setItem(pendingKey(steamid), JSON.stringify(list.slice(-200)));
    else localStorage.removeItem(pendingKey(steamid));
  } catch {
    /* storage blocked */
  }
}

async function send(p: Pending): Promise<"ok" | "retry" | "drop"> {
  try {
    const res = await fetch("/api/trainer/results", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    if (res.ok) return "ok";
    // 400 = the server will never accept it; 401 = logged out; the rest is worth a retry.
    return res.status === 400 ? "drop" : "retry";
  } catch {
    return "retry";
  }
}

export function TrainClient({ steamid, initial, focus }: { steamid: string; initial: TrainerState; focus?: Mode[] }) {
  const [settings, setSettings] = useState<Partial<TrainerSettings>>(initial.settings);
  const [bests, setBests] = useState<Partial<Record<Mode, number>>>(initial.personalBests);
  const [daily, setDaily] = useState<TrainerResult | null>(initial.dailyResult);
  const [unsaved, setUnsaved] = useState(0);
  const flushing = useRef(false);
  const settingsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      let list = readPending(steamid);
      for (const p of [...list]) {
        const out = await send(p);
        if (out === "retry") break;
        list = list.filter((x) => x.clientId !== p.clientId);
        writePending(steamid, list);
      }
      setUnsaved(list.length);
    } finally {
      flushing.current = false;
    }
  }, [steamid]);

  useEffect(() => {
    void flush();
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flush]);

  const onComplete = useCallback(
    (r: TrainerResult) => {
      writePending(steamid, [...readPending(steamid), { clientId: crypto.randomUUID(), result: r }]);
      void flush();
      if (r.daily) {
        setDaily((prev) => {
          if (prev && prev.dailyKey === r.dailyKey && prev.score > r.score) return { ...prev, attempt: r.attempt };
          return r;
        });
        return;
      }
      if (r.warmup) return;
      setBests((b) => (r.score > (b[r.mode] ?? 0) ? { ...b, [r.mode]: r.score } : b));
    },
    [steamid, flush],
  );

  const onSettingsChange = useCallback((s: TrainerSettings) => {
    setSettings(s);
    if (settingsTimer.current) clearTimeout(settingsTimer.current);
    settingsTimer.current = setTimeout(() => {
      void fetch("/api/trainer/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      }).catch(() => {});
    }, 800);
  }, []);

  return (
    <>
      {unsaved > 0 ? (
        <p className="sync warn">
          {unsaved} run{unsaved === 1 ? "" : "s"} not saved yet. They are kept in this browser and sent when the connection is back.
        </p>
      ) : null}
      {focus ? (
        <p className="sync">
          Drills picked from your match report. <a href="/train">Show all modes</a>
        </p>
      ) : null}
      <AimTrainer
        key={focus?.join(",") ?? "all"}
        modes={focus}
        enableDaily={!focus}
        settings={settings}
        onSettingsChange={onSettingsChange}
        personalBests={bests}
        history={initial.history}
        dailyNumber={dailyNumber()}
        dailyResult={daily}
        onComplete={onComplete}
      />
    </>
  );
}
