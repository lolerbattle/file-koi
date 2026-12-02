"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { navTools } from "@/lib/tools";
import { CloseIcon, LogoMark, MenuIcon } from "./icons";

export default function Navbar() {
  const pathname = usePathname();
  // Remember which page the mobile menu was opened on, so it closes
  // automatically when the route changes (including back/forward).
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean) => setOpenOn(next ? pathname : null);

  // Let Escape close the mobile menu.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-background/85 backdrop-blur">
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6"
      >
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <LogoMark className="size-9 text-zinc-900" />
          <span className="text-lg font-semibold tracking-tight text-zinc-900">
            File<span className="text-accent">Master</span>
          </span>
        </Link>

        <ul className="hidden items-center gap-1 md:flex">
          {navTools.map((tool) => (
            <li key={tool.href}>
              <Link
                href={tool.href}
                aria-current={isActive(tool.href) ? "page" : undefined}
                className={`rounded-full px-4 py-2 text-sm transition hover:text-zinc-900 ${
                  isActive(tool.href)
                    ? "font-medium text-zinc-900"
                    : "text-zinc-600"
                }`}
              >
                {tool.name}
              </Link>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2">
          <Link
            href="/library"
            className="hidden rounded-full bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-700 md:inline-block"
          >
            Library
          </Link>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            className="flex size-10 items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 md:hidden"
          >
            {open ? (
              <CloseIcon className="size-5" />
            ) : (
              <MenuIcon className="size-5" />
            )}
          </button>
        </div>
      </nav>

      <div
        id="mobile-menu"
        hidden={!open}
        className="border-t border-zinc-200/80 bg-background px-4 pb-4 pt-2 md:hidden"
      >
        <ul className="flex flex-col">
          {navTools.map((tool) => (
            <li key={tool.href}>
              <Link
                href={tool.href}
                onClick={() => setOpen(false)}
                aria-current={isActive(tool.href) ? "page" : undefined}
                className={`block rounded-xl px-3 py-3 text-base transition hover:bg-zinc-100 ${
                  isActive(tool.href)
                    ? "font-medium text-zinc-900"
                    : "text-zinc-600"
                }`}
              >
                {tool.name}
              </Link>
            </li>
          ))}
        </ul>
        <Link
          href="/library"
          onClick={() => setOpen(false)}
          className="mt-3 block rounded-full bg-zinc-900 px-4 py-3 text-center text-sm font-semibold text-white transition hover:bg-zinc-700"
        >
          Library
        </Link>
      </div>
    </header>
  );
}
