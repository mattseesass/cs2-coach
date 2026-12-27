import "server-only";
import { db, now } from "./db";
import { siteUrl } from "./env";

const OP = "https://steamcommunity.com/openid/login";
const NS = "http://specs.openid.net/auth/2.0";
const CLAIMED_RE = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const NONCE_MAX_AGE_MS = 10 * 60 * 1000;

export const callbackUrl = () => `${siteUrl()}/api/auth/steam/callback`;

export function steamLoginUrl(): string {
  const q = new URLSearchParams({
    "openid.ns": NS,
    "openid.mode": "checkid_setup",
    "openid.return_to": callbackUrl(),
    "openid.realm": siteUrl(),
    "openid.identity": `${NS}/identifier_select`,
    "openid.claimed_id": `${NS}/identifier_select`,
  });
  return `${OP}?${q}`;
}

/**
 * Checks a Steam OpenID 2.0 answer with Steam itself (check_authentication) and returns the SteamID64.
 * Also checks return_to, the endpoint and the nonce (no replays).
 */
export async function verifySteamCallback(params: URLSearchParams): Promise<string | null> {
  if (params.get("openid.mode") !== "id_res") return null;
  if (params.get("openid.op_endpoint") !== OP) return null;
  const returnTo = params.get("openid.return_to") ?? "";
  if (returnTo.split("?")[0] !== callbackUrl()) return null;
  const claimed = params.get("openid.claimed_id") ?? "";
  const m = CLAIMED_RE.exec(claimed);
  if (!m || params.get("openid.identity") !== claimed) return null;
  const signed = (params.get("openid.signed") ?? "").split(",");
  for (const f of ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"]) {
    if (!signed.includes(f)) return null;
  }

  const nonce = params.get("openid.response_nonce") ?? "";
  const stamp = Date.parse(nonce.slice(0, 20));
  if (!nonce || Number.isNaN(stamp) || Math.abs(Date.now() - stamp) > NONCE_MAX_AGE_MS) return null;

  const body = new URLSearchParams();
  for (const [k, v] of params) if (k.startsWith("openid.")) body.set(k, v);
  body.set("openid.mode", "check_authentication");
  const res = await fetch(OP, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  if (!res.ok) return null;
  const text = await res.text();
  if (!/^is_valid\s*:\s*true\s*$/m.test(text)) return null;

  // Replay guard: each nonce is accepted once.
  const d = db();
  d.prepare("DELETE FROM openid_nonces WHERE created_at < ?").run(new Date(Date.now() - NONCE_MAX_AGE_MS * 2).toISOString());
  try {
    d.prepare("INSERT INTO openid_nonces (nonce, created_at) VALUES (?, ?)").run(nonce, now());
  } catch {
    return null;
  }
  return m[1];
}

/** Public profile XML (no key needed). Works for public profiles; private ones still give the name. */
async function steamProfileXml(steamid: string): Promise<{ name: string | null; avatar: string | null }> {
  try {
    const res = await fetch(`https://steamcommunity.com/profiles/${steamid}/?xml=1`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return { name: null, avatar: null };
    const x = await res.text();
    const tag = (t: string) => x.match(new RegExp("<" + t + "><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></" + t + ">"))?.[1]?.trim() || null;
    const avatar = tag("avatarFull");
    const safeAvatar = avatar && /^https:\/\/[a-z0-9.-]+\.(steamstatic|akamaihd)\.(com|net)\//.test(avatar) ? avatar : null;
    return { name: tag("steamID")?.slice(0, 64) ?? null, avatar: safeAvatar };
  } catch {
    return { name: null, avatar: null };
  }
}

/** Name and avatar: Steam Web API when STEAM_API_KEY is set, else the public profile XML. */
export async function steamProfile(steamid: string): Promise<{ name: string | null; avatar: string | null }> {
  const key = process.env.STEAM_API_KEY;
  if (!key) return steamProfileXml(steamid);
  try {
    const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key)}&steamids=${steamid}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return { name: null, avatar: null };
    const j = (await res.json()) as { response?: { players?: { personaname?: string; avatarfull?: string }[] } };
    const p = j.response?.players?.[0];
    return { name: p?.personaname ?? null, avatar: p?.avatarfull ?? null };
  } catch {
    return { name: null, avatar: null };
  }
}
