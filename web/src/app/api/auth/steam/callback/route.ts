import { NextResponse, type NextRequest } from "next/server";
import { db, now } from "@/lib/db";
import { siteUrl } from "@/lib/env";
import { SESSION_COOKIE, makeSessionValue, sessionCookieOptions } from "@/lib/session";
import { steamProfile, verifySteamCallback } from "@/lib/steam";

export async function GET(req: NextRequest) {
  const steamid = await verifySteamCallback(req.nextUrl.searchParams);
  if (!steamid) return NextResponse.redirect(`${siteUrl()}/?login=failed`);

  const { name, avatar } = await steamProfile(steamid);
  const t = now();
  db()
    .prepare(
      `INSERT INTO users (steamid, name, avatar, created_at, last_login) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (steamid) DO UPDATE SET
         name = COALESCE(excluded.name, users.name),
         avatar = COALESCE(excluded.avatar, users.avatar),
         last_login = excluded.last_login`,
    )
    .run(steamid, name, avatar, t, t);

  const res = NextResponse.redirect(`${siteUrl()}/`);
  res.cookies.set(SESSION_COOKIE, makeSessionValue(steamid), sessionCookieOptions);
  return res;
}
