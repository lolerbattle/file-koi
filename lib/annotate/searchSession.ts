import { createStore } from "@/lib/image/sessionStore";
import type { Match } from "./search";

export type SearchState = {
  open: boolean;
  query: string;
  matches: Match[];
  /** Index into `matches` of the one being shown. */
  active: number;
  searching: boolean;
  pagesDone: number;
  /** Bumped each time the person asks to go to a match, so the page scrolls to it once. */
  reveal: number;
};

export const INITIAL_SEARCH: SearchState = {
  open: false,
  query: "",
  matches: [],
  active: 0,
  searching: false,
  pagesDone: 0,
  reveal: 0,
};

export const searchSession = createStore<SearchState>(INITIAL_SEARCH);
