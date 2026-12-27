import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { sessionSecret } from "./env";

export const SESSION_COOKIE = "coach_session";
const MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days

type Payload = { sid: string; exp: number };

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (data: string) => createHmac("sha256", sessionSecret()).update(data).digest("base64url");

export function makeSessionValue(steamid: string): string {
  const data = b64(JSON.stringify({ sid: steamid, exp: Math.floor(Date.now() / 1000) + MAX_AGE_S } satisfies Payload));
  return `${data}.${sign(data)}`;
}

export function readSessionValue(value: string | undefined): string | null {
  if (!value) return null;
  const [data, mac] = value.split(".");
  if (!data || !mac) return null;
  const want = Buffer.from(sign(data));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString()) as Payload;
    if (typeof p.sid !== "string" || !/^\d{17}$/.test(p.sid)) return null;
    if (typeof p.exp !== "number" || p.exp < Date.now() / 1000) return null;
    return p.sid;
  } catch {
    return null;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: MAX_AGE_S,
};

/** SteamID64 of the logged-in player, or null. */
export async function currentSteamId(): Promise<string | null> {
  const jar = await cookies();
  return readSessionValue(jar.get(SESSION_COOKIE)?.value);
}
