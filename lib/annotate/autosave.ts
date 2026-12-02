/**
 * Keeps the autosaved copy (see persist.ts) in step with what's on
 * screen, and remembers the colour labels.
 */
import { readLabels } from "./labels";
import { clearWork, loadSetting, saveMarks, saveSetting, saveWork, SAVE_FORMAT, type SaveProblem } from "./persist";
import { isCustomColor, type CustomColor } from "./types";
import { annotateRuntime, annotateSession, closeDocument, type SaveStatus } from "./session";

const SAVE_DELAY_MS = 600;
let started = false;

function setStatus(status: SaveStatus) {
  annotateSession.set((s) => (s.saveStatus === status ? s : { ...s, saveStatus: status }));
}

const statusFor = (problem: SaveProblem | null): SaveStatus => problem ?? "saved";

/** Starts watching for changes (safe to call more than once). */
export function startAutosave(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  // Colour labels and recent colours: load once, then save whenever they change.
  let settingsLoaded = false;
  void Promise.all([loadSetting("labels"), loadSetting("recentColors")]).then(([labels, recent]) => {
    const colors = Array.isArray(recent) ? (recent.filter((c) => typeof c === "string" && isCustomColor(c)) as CustomColor[]) : [];
    annotateSession.set((s) => ({
      ...s,
      ...(labels !== undefined ? { labels: readLabels(labels) } : {}),
      // Keep any picked before loading finished.
      recentColors: [...s.recentColors, ...colors.filter((c) => !s.recentColors.includes(c))].slice(0, 8),
    }));
    settingsLoaded = true;
  });

  let last = annotateSession.get();
  let timer: ReturnType<typeof setTimeout> | null = null;
  annotateSession.subscribe(() => {
    const s = annotateSession.get();
    const prev = last;
    last = s;
    if (settingsLoaded && s.labels !== prev.labels) void saveSetting("labels", s.labels);
    if (settingsLoaded && s.recentColors !== prev.recentColors) void saveSetting("recentColors", s.recentColors);

    const saveId = annotateRuntime.saveId;
    if (!saveId || s.status !== "ready") return;
    const changed = s.annotations !== prev.annotations || s.currentPage !== prev.currentPage || s.zoom !== prev.zoom;
    if (!changed) return;
    if (s.annotations !== prev.annotations) setStatus("saving");
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const now = annotateSession.get();
      if (annotateRuntime.saveId !== saveId) return;
      void saveMarks(saveId, { annotations: now.annotations, currentPage: now.currentPage, zoom: now.zoom }).then(
        (problem) => {
          if (annotateRuntime.saveId === saveId) setStatus(statusFor(problem));
        },
      );
    }, SAVE_DELAY_MS);
  });

  // Don't lose the last second of work when the tab closes.
  window.addEventListener("pagehide", () => {
    const saveId = annotateRuntime.saveId;
    if (!timer || !saveId) return;
    clearTimeout(timer);
    timer = null;
    const now = annotateSession.get();
    void saveMarks(saveId, { annotations: now.annotations, currentPage: now.currentPage, zoom: now.zoom });
  });
}

/** Saves a newly opened file (replacing any earlier saved file). */
export async function rememberFile(file: File, saveId: string): Promise<void> {
  setStatus("saving");
  const s = annotateSession.get();
  const problem = await saveWork({
    format: SAVE_FORMAT,
    sessionId: saveId,
    file,
    name: file.name,
    type: file.type,
    lastModified: file.lastModified,
    annotations: s.annotations,
    currentPage: s.currentPage,
    zoom: s.zoom,
    savedAt: Date.now(),
  });
  if (annotateRuntime.saveId !== saveId) return;
  if (problem) annotateRuntime.saveId = null; // nothing saved, so don't try to update it
  setStatus(statusFor(problem));
}

/** Closes the file and removes the saved copy from this device. */
export async function clearAndClose(): Promise<void> {
  closeDocument();
  await clearWork();
}
