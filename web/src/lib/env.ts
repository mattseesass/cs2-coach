import "server-only";

export function siteUrl(): string {
  return (process.env.SITE_URL || "http://localhost:3100").replace(/\/+$/, "");
}

export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET is missing or shorter than 32 characters (see .env.example)");
  return s;
}
