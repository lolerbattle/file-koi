/**
 * Autosave for Annotate: keeps the open file and its marks in this
 * browser's own storage (IndexedDB), so a refresh or closing the tab
 * doesn't lose anything. Nothing is uploaded. Only the latest file is
 * kept; opening another file replaces it, and "Clear" removes it.
 *
 * Every call here fails softly: if storage is blocked (some private
 * windows) or full, Annotate still works, it just can't autosave.
 */
import type { Label } from "./labels";
import type { Annotation } from "./types";
import type { ZoomMode } from "./session";

const DB_NAME = "filemaster-annotate";
const DB_VERSION = 1;
const WORK = "work";
const SETTINGS = "settings";
/** The file itself, written once when it is opened. */
const FILE_KEY = "file";
/** The marks and where the person was, rewritten as they work (small). */
const MARKS_KEY = "marks";
/** Bump if the saved shape changes in a way old saves can't be read. */
export const SAVE_FORMAT = 1;

export type SavedWork = {
  format: number;
  /** Which opening of a file this is, so a late save from an old file can't overwrite a new one. */
  sessionId: string;
  file: Blob;
  name: string;
  type: string;
  lastModified: number;
  annotations: Annotation[];
  currentPage: number;
  zoom: ZoomMode;
  savedAt: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("unavailable"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WORK)) db.createObjectStore(WORK);
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("unavailable"));
    req.onblocked = () => reject(new Error("blocked"));
  }).catch((e) => {
    dbPromise = null; // try again next time
    throw e;
  });
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = op(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? req.error ?? new Error("failed"));
        tx.onabort = () => reject(tx.error ?? new Error("aborted"));
      }),
  );
}

export type SaveProblem = "full" | "unavailable";

function problemOf(e: unknown): SaveProblem {
  const name = (e as DOMException)?.name;
  return name === "QuotaExceededError" ? "full" : "unavailable";
}

type FileRecord = Pick<SavedWork, "format" | "sessionId" | "file" | "name" | "type" | "lastModified">;
type MarksRecord = Pick<SavedWork, "format" | "sessionId" | "annotations" | "currentPage" | "zoom" | "savedAt">;

/** Saves the whole thing: the file and its marks. Used when a file is opened. */
export async function saveWork(work: SavedWork): Promise<SaveProblem | null> {
  const { format, sessionId, file, name, type, lastModified, annotations, currentPage, zoom, savedAt } = work;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WORK, "readwrite");
      const store = tx.objectStore(WORK);
      store.put({ format, sessionId, file, name, type, lastModified } satisfies FileRecord, FILE_KEY);
      store.put({ format, sessionId, annotations, currentPage, zoom, savedAt } satisfies MarksRecord, MARKS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return null;
  } catch (e) {
    return problemOf(e);
  }
}

/**
 * Saves just the marks (and where the person was) for the file already
 * saved. Does nothing if a different file has been saved since.
 */
export async function saveMarks(
  sessionId: string,
  patch: Pick<SavedWork, "annotations" | "currentPage" | "zoom">,
): Promise<SaveProblem | null> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WORK, "readwrite");
      const store = tx.objectStore(WORK);
      // Only if the saved file is still this one (reading the key doesn't load the file's data).
      const get = store.get(MARKS_KEY);
      get.onsuccess = () => {
        const current = get.result as MarksRecord | undefined;
        if (current && current.sessionId === sessionId) {
          store.put({ ...current, ...patch, savedAt: Date.now() } satisfies MarksRecord, MARKS_KEY);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return null;
  } catch (e) {
    return problemOf(e);
  }
}

export type LoadResult =
  | { status: "none" }
  | { status: "found"; work: SavedWork }
  /** Something was saved but it can't be used (damaged, or from an older version). */
  | { status: "broken" }
  | { status: "unavailable" };

export async function loadWork(): Promise<LoadResult> {
  let file: Partial<FileRecord> | undefined;
  let marks: Partial<MarksRecord> | undefined;
  try {
    file = await run(WORK, "readonly", (s) => s.get(FILE_KEY));
    marks = await run(WORK, "readonly", (s) => s.get(MARKS_KEY));
  } catch {
    return { status: "unavailable" };
  }
  if (file === undefined && marks === undefined) return { status: "none" };
  if (!file || !marks || file.sessionId !== marks.sessionId) return { status: "broken" };
  const w: Partial<SavedWork> = { ...file, ...marks };
  const valid =
    w &&
    w.format === SAVE_FORMAT &&
    typeof w.sessionId === "string" &&
    w.file instanceof Blob &&
    w.file.size > 0 &&
    typeof w.name === "string" &&
    Array.isArray(w.annotations);
  return valid ? { status: "found", work: w as SavedWork } : { status: "broken" };
}

export async function clearWork(): Promise<void> {
  try {
    await run(WORK, "readwrite", (s) => s.clear());
  } catch {
    // Nothing saved, or storage unavailable: nothing to clear.
  }
}

export type SettingKey = "labels" | "recentColors";

/** Reads a setting shared by every file (colour labels, recent colours). */
export async function loadSetting(key: SettingKey): Promise<unknown> {
  try {
    return await run(SETTINGS, "readonly", (s) => s.get(key));
  } catch {
    return undefined;
  }
}

export async function saveSetting(key: SettingKey, value: Label[] | string[]): Promise<void> {
  try {
    await run(SETTINGS, "readwrite", (s) => s.put(value, key));
  } catch {
    // It just won't be remembered next time.
  }
}
