import Link from "next/link";
import { db } from "@/lib/db";
import { steamProfile } from "@/lib/steam";
import { NavLinks } from "./NavLinks";

// Users who logged in before the name lookup worked get their Steam name once (one try per process).
const tried = new Set<string>();
async function fillProfile(steamid: string) {
  if (tried.has(steamid)) return;
  tried.add(steamid);
  const { name, avatar } = await steamProfile(steamid);
  if (name || avatar)
    db().prepare("UPDATE users SET name = COALESCE(?, name), avatar = COALESCE(?, avatar) WHERE steamid = ?").run(name, avatar, steamid);
}

export async function Header({ steamid }: { steamid: string | null }) {
  if (steamid) {
    const row = db().prepare("SELECT name FROM users WHERE steamid = ?").get(steamid) as { name: string | null } | undefined;
    if (row && !row.name) await fillProfile(steamid);
  }
  const user = steamid
    ? (db().prepare("SELECT name, avatar FROM users WHERE steamid = ?").get(steamid) as
        | { name: string | null; avatar: string | null }
        | undefined)
    : undefined;
  return (
    <div className="topwrap">
    <header className="topbar">
      <Link href="/" className="brand">
        <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 1v6M12 17v6M1 12h6M17 12h6" />
          <circle cx="12" cy="12" r="1.6" className="brand-dot" />
        </svg>
        CS2 <span>COACH</span>
      </Link>
      <NavLinks />
      {steamid ? (
        <div className="user">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {user?.avatar ? <img src={user.avatar} alt="" /> : null}
          <span>{user?.name ?? steamid}</span>
          <form action="/api/auth/logout" method="post">
            <button className="linkbtn" type="submit">
              Log out
            </button>
          </form>
        </div>
      ) : null}
    </header>
    </div>
  );
}
