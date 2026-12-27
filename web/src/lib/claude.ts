import "server-only";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { db, now } from "./db";

// One entry point for every Claude call, with two routes:
// - "subscription": your own logged-in Claude Code CLI (`claude -p`), only for local runs on your PC. No API cost.
// - "api": the Anthropic API with ANTHROPIC_API_KEY. The public site always uses this. Capped per month.
// COACH_CLAUDE_BACKEND = auto (default) | api | subscription. auto = subscription when not in production and the
// CLI is installed, with the API as fallback if the CLI fails; production = API only.
// The subscription route is for your own local use only: never offer it to other users of the site.

export const MODEL = "claude-opus-5-5";
// USD per million tokens (Opus 5.5). Cache writes are 1.25x input (5-minute cache).
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export type Backend = "api" | "subscription";

export class BudgetError extends Error {}

export function monthlyCapUsd() {
  const v = Number(process.env.COACH_CLAUDE_MONTHLY_USD ?? 25);
  return Number.isFinite(v) && v >= 0 ? v : 25;
}

/** API spend this calendar month (UTC). Subscription calls cost nothing and don't count. */
export function apiSpendThisMonth(): number {
  const start = new Date();
  const from = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)).toISOString();
  const r = db()
    .prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM claude_calls WHERE backend = 'api' AND created_at >= ?")
    .get(from) as { s: number };
  return r.s;
}

function cliPath(): string | null {
  if (process.env.COACH_CLAUDE_CLI) return existsSync(process.env.COACH_CLAUDE_CLI) ? process.env.COACH_CLAUDE_CLI : null;
  if (process.platform === "win32" && process.env.APPDATA) {
    const p = path.join(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
    return existsSync(p) ? p : null;
  }
  return null;
}

/** Which routes to try, in order. */
export function backendPlan(): Backend[] {
  const mode = (process.env.COACH_CLAUDE_BACKEND || "auto").toLowerCase();
  const hasKey = !!process.env.ANTHROPIC_API_KEY;
  const hasCli = !!cliPath();
  if (mode === "api") return hasKey ? ["api"] : [];
  if (mode === "subscription") return hasCli ? ["subscription"] : [];
  if (process.env.NODE_ENV === "production") return hasKey ? ["api"] : [];
  return [...(hasCli ? (["subscription"] as const) : []), ...(hasKey ? (["api"] as const) : [])];
}

export interface AskResult<T> {
  data: T;
  backend: Backend;
  costUsd: number;
  seconds: number;
}

interface Ask<S extends z.ZodType> {
  purpose: string;
  system: string;
  prompt: string;
  schema: S;
  matchId?: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}

function record(o: { backend: Backend; purpose: string; matchId?: string; usage?: Partial<Record<string, number>>; cost: number; ok: boolean; error?: string }) {
  const u = o.usage ?? {};
  db()
    .prepare(
      `INSERT INTO claude_calls (backend, purpose, match_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ok, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(o.backend, o.purpose, o.matchId ?? null, MODEL, u.input ?? 0, u.output ?? 0, u.cacheRead ?? 0, u.cacheWrite ?? 0, o.cost, o.ok ? 1 : 0, o.error?.slice(0, 300) ?? null, now());
}

/** Ask Claude for JSON matching `schema`. Tries the planned routes in order. */
export async function askStructured<S extends z.ZodType>(a: Ask<S>): Promise<AskResult<z.infer<S>>> {
  const plan = backendPlan();
  if (!plan.length) throw new Error("no Claude backend: set ANTHROPIC_API_KEY or install Claude Code");
  let last: unknown = null;
  for (const backend of plan) {
    const t0 = Date.now();
    try {
      const r = backend === "subscription" ? await viaCli(a) : await viaApi(a);
      record({ backend, purpose: a.purpose, matchId: a.matchId, usage: r.usage, cost: backend === "api" ? r.cost : 0, ok: true });
      return { data: r.data, backend, costUsd: backend === "api" ? r.cost : 0, seconds: (Date.now() - t0) / 1000 };
    } catch (e) {
      last = e;
      if (e instanceof BudgetError) throw e;
      // A refused or cut-off API answer is still billed: count it toward the monthly cap.
      const cost = backend === "api" ? Number((e as { cost?: number }).cost ?? 0) : 0;
      record({ backend, purpose: a.purpose, matchId: a.matchId, cost, ok: false, error: (e as Error).message });
    }
  }
  throw last;
}

type Raw<T> = { data: T; usage: Record<string, number>; cost: number };

async function viaApi<S extends z.ZodType>(a: Ask<S>): Promise<Raw<z.infer<S>>> {
  const cap = monthlyCapUsd();
  if (apiSpendThisMonth() >= cap) throw new BudgetError(`monthly Claude budget of $${cap} used`);
  const client = new Anthropic();
  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: a.maxTokens ?? 16000,
    // The system prompt is the same for every review: cache it.
    system: [{ type: "text", text: a.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: a.prompt }],
    output_config: { format: zodOutputFormat(a.schema), effort: a.effort ?? "medium" },
  });
  const u = res.usage;
  const usage = {
    input: u.input_tokens,
    output: u.output_tokens,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
  const cost =
    (usage.input * PRICE.input + usage.output * PRICE.output + usage.cacheRead * PRICE.cacheRead + usage.cacheWrite * PRICE.cacheWrite) / 1e6;
  if (res.stop_reason === "refusal") throw Object.assign(new Error("refused"), { cost });
  if (res.stop_reason === "max_tokens") throw Object.assign(new Error("answer cut off (max_tokens)"), { cost });
  if (!res.parsed_output) throw new Error("no parsed output");
  return { data: res.parsed_output as z.infer<S>, usage, cost };
}

function viaCli<S extends z.ZodType>(a: Ask<S>): Promise<Raw<z.infer<S>>> {
  const exe = cliPath();
  if (!exe) return Promise.reject(new Error("Claude Code CLI not found"));
  // The CLI's validator doesn't know the 2020-12 meta-schema URL that zod adds: drop it.
  const { $schema: _meta, ...plain } = z.toJSONSchema(a.schema) as Record<string, unknown>;
  const schema = JSON.stringify(plain);
  // Never pass the API key to the CLI: with a key in the environment it would bill the API instead of the subscription.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const args = [
    "-p", "--output-format", "json", "--json-schema", schema,
    "--tools", "", "--no-session-persistence", "--setting-sources", "",
    "--model", "opus", "--system-prompt", a.system,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Claude Code timed out"));
    }, 5 * 60 * 1000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out);
        if (j.is_error || code !== 0) throw new Error(`Claude Code: ${String(j.result ?? j.subtype ?? code).slice(0, 200)}`);
        const data = a.schema.parse(j.structured_output) as z.infer<S>;
        const u = j.usage ?? {};
        resolve({
          data,
          usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
          cost: 0,
        });
      } catch (e) {
        reject(e instanceof SyntaxError ? new Error(`Claude Code exit ${code}: ${err.slice(0, 200) || out.slice(0, 200)}`) : e);
      }
    });
    child.stdin.end(a.prompt);
  });
}
