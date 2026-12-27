"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/setup", "Setup test"],
  ["/config", "Config"],
  ["/train", "Trainer"],
  ["/matches", "Matches"],
  ["/progress", "Progress"],
] as const;

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="nav">
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className={path === href || path.startsWith(href + "/") ? "active" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
