/**
 * Keeps each image tool's work for as long as the tab is open, so moving
 * to another page and back shows it exactly as it was.
 *
 * Why this exists: Next.js (with Cache Components) hides pages instead of
 * unmounting them, and runs their clean-up code while hidden. Anything a
 * page cleaned up there (temporary image links, background workers) was
 * gone when it came back. It also forgets pages after a few navigations.
 * So the real picture data, the links to it and the workers live here,
 * outside the page, and are only freed when the person replaces or clears
 * their work. Nothing is uploaded; a refresh starts fresh.
 */
import { useCallback, useSyncExternalStore } from "react";

export type Store<T> = {
  get: () => T;
  set: (update: T | ((current: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  /** The starting value (also what the server renders). */
  initial: T;
};

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    initial,
    get: () => state,
    set(update) {
      const next = typeof update === "function" ? (update as (c: T) => T)(state) : update;
      if (next === state) return;
      state = next;
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Reads the whole store and re-renders when it changes. */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, () => store.initial);
}

/** Like useState, but the value lives in the store (survives leaving the page). */
export function useStoreField<T extends object, K extends keyof T>(
  store: Store<T>,
  key: K,
): [T[K], (value: T[K] | ((previous: T[K]) => T[K])) => void] {
  const value = useSyncExternalStore(
    store.subscribe,
    () => store.get()[key],
    () => store.initial[key],
  );
  const setValue = useCallback(
    (update: T[K] | ((previous: T[K]) => T[K])) =>
      store.set((s) => {
        const next = typeof update === "function" ? (update as (p: T[K]) => T[K])(s[key]) : update;
        return next === s[key] ? s : { ...s, [key]: next };
      }),
    [store, key],
  );
  return [value, setValue];
}

/**
 * Temporary links (blob: URLs) to picture data, owned by a tool rather
 * than a page, so they stay valid while the person moves around the app.
 */
export class LinkBank {
  private links = new Set<string>();

  make(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.links.add(url);
    return url;
  }

  drop(url: string | null | undefined): void {
    if (!url || !this.links.has(url)) return;
    URL.revokeObjectURL(url);
    this.links.delete(url);
  }

  dropAll(): void {
    this.links.forEach((u) => URL.revokeObjectURL(u));
    this.links.clear();
  }
}

// ---------- "Did they lose work to a refresh?" ----------
// A small per-tab note (sessionStorage) that a tool had work, so after a
// refresh we can say so instead of silently showing an empty page.

const NOTE_KEY = (tool: string) => `filemaster:${tool}:has-work`;

export function noteHasWork(tool: string, has: boolean): void {
  try {
    if (has) sessionStorage.setItem(NOTE_KEY(tool), "1");
    else sessionStorage.removeItem(NOTE_KEY(tool));
  } catch {
    // Storage blocked (private mode etc.): just skip the message.
  }
}

/** True once if this tool had work before the page was reloaded. */
export function takeLostWorkNote(tool: string): boolean {
  try {
    const had = sessionStorage.getItem(NOTE_KEY(tool)) === "1";
    sessionStorage.removeItem(NOTE_KEY(tool));
    return had;
  } catch {
    return false;
  }
}

export const LOST_WORK_MESSAGE = "Your last image wasn't saved — upload it again.";
