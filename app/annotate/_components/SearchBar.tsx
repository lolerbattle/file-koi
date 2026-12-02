"use client";

import { useEffect, useRef } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { searchDocument } from "@/lib/annotate/search";
import { INITIAL_SEARCH, searchSession } from "@/lib/annotate/searchSession";
import { annotateRuntime } from "@/lib/annotate/session";
import { ChevronDown, ChevronUp, CloseIcon, Icon, SearchIcon } from "./icons";
import { viewerBus } from "./layout";

/** Find words in the PDF, with next / previous and a count. */
export default function SearchBar({ numPages }: { numPages: number }) {
  const s = useStore(searchSession);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (s.open) input.current?.select();
  }, [s.open]);

  // Search as the person types (after a short pause).
  useEffect(() => {
    const pdf = annotateRuntime.pdf;
    if (!s.open || !pdf) return;
    const query = s.query.trim();
    if (!query) {
      searchSession.set((x) => ({ ...x, matches: [], active: 0, searching: false, pagesDone: 0 }));
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchSession.set((x) => ({ ...x, searching: true, matches: [], active: 0, pagesDone: 0 }));
      let first = true;
      void searchDocument(pdf, query, abort.signal, (matches, pagesDone) => {
        if (abort.signal.aborted) return;
        searchSession.set((x) => ({ ...x, matches, pagesDone }));
        // Show the first match as soon as it's found.
        if (first && matches.length) {
          first = false;
          goTo(0);
        }
      }).finally(() => {
        if (!abort.signal.aborted) searchSession.set((x) => ({ ...x, searching: false }));
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [s.open, s.query]);

  if (!s.open) return null;

  const count = s.matches.length;
  const status = !s.query.trim()
    ? ""
    : count
      ? `${s.active + 1} of ${count}${s.searching ? "+" : ""}`
      : s.searching
        ? `Searching… page ${s.pagesDone} of ${numPages}`
        : "No matches";

  return (
    <div
      role="search"
      className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg"
    >
      <Icon className="ml-1 size-4 text-zinc-400">{SearchIcon}</Icon>
      <input
        ref={input}
        value={s.query}
        onChange={(e) => searchSession.set((x) => ({ ...x, query: e.target.value }))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") close();
        }}
        placeholder="Find in document"
        aria-label="Find in document"
        className="w-40 bg-transparent px-1 py-1 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none sm:w-52"
      />
      <span className="min-w-16 text-right text-xs tabular-nums text-zinc-500" aria-live="polite">
        {status}
      </span>
      <button type="button" onClick={() => step(-1)} disabled={!count} aria-label="Previous match" className={btn}>
        <Icon className="size-4">{ChevronUp}</Icon>
      </button>
      <button type="button" onClick={() => step(1)} disabled={!count} aria-label="Next match" className={btn}>
        <Icon className="size-4">{ChevronDown}</Icon>
      </button>
      <button type="button" onClick={close} aria-label="Close search" className={btn}>
        <Icon className="size-4">{CloseIcon}</Icon>
      </button>
    </div>
  );
}

const btn = "rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40 disabled:hover:bg-transparent";

function goTo(i: number) {
  const { matches } = searchSession.get();
  const m = matches[i];
  if (!m) return;
  searchSession.set((x) => ({ ...x, active: i, reveal: x.reveal + 1 }));
  // If its page isn't built yet, bring the page on screen; the page then scrolls to the exact words.
  if (!document.querySelector(`[data-page-index="${m.page}"] [data-text-layer]`)) {
    viewerBus.scrollToPage(m.page, false);
  }
}

function step(by: number) {
  const { matches, active } = searchSession.get();
  if (!matches.length) return;
  goTo((active + by + matches.length) % matches.length);
}

function close() {
  searchSession.set({ ...INITIAL_SEARCH });
}

export function openSearch() {
  searchSession.set((x) => ({ ...x, open: true }));
}
