/**
 * Combining PowerPoint (.pptx) files in the browser. Framework-free
 * TypeScript, same rules as lib/pdf/merge.ts: functions never throw, and
 * messages never contain the filename (the caller adds a display-safe name).
 *
 * How it works: a .pptx is a zip of XML "parts" linked together by
 * relationship (.rels) files. The first presentation is kept as it is. For
 * each later one, we start from its slides and follow their relationships
 * (layouts, slide masters, themes, pictures, charts, notes...), copying every
 * part we reach under a new, unique name and rewriting the links to match.
 * Each slide therefore keeps its own design. The new slides and slide
 * masters are then listed in presentation.xml.
 *
 * Known limitations (reported to the caller as warnings where possible):
 * - The first presentation decides the slide size.
 * - Comments and embedded fonts from the second presentation onwards are
 *   left out; section names are removed (sections can't span the merge).
 * - Custom table styles from later presentations fall back to a default.
 */
import { unzipSync, zipSync, type Zippable } from "fflate";
import { safeFileName } from "../file-name";

const MB = 1024 * 1024;
export const MAX_MERGE_FILES = 50;
/** Combined input size. Merging holds every file in memory at once. */
export const MAX_MERGE_BYTES = 400 * MB;
/** Combined unpacked size, so a tiny "zip bomb" can't exhaust memory. */
export const MAX_UNPACKED_BYTES = 1024 * MB;
const MAX_ENTRIES = 20_000;

export type PptxErrorCode =
  | "NO_FILES"
  | "TOO_MANY_FILES"
  | "TOO_LARGE"
  | "ENCRYPTED"
  | "MACROS"
  | "NO_SLIDES"
  | "UNREADABLE"
  | "UNSUPPORTED"
  | "MERGE_FAILED";

export type PptxWarning = "SLIDE_SIZE_DIFFERS" | "COMMENTS_REMOVED" | "FONTS_NOT_INCLUDED";

export interface PptxFailure {
  readonly ok: false;
  readonly code: PptxErrorCode;
  readonly message: string;
  /** Which input caused it, when it was one specific file. */
  readonly index?: number;
}

export type InspectResult = { readonly ok: true; readonly slideCount: number } | PptxFailure;
export type MergeResult =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly slideCount: number;
      readonly warnings: readonly PptxWarning[];
    }
  | PptxFailure;

export interface MergeOptions {
  maxFiles?: number;
  maxBytes?: number;
  maxUnpackedBytes?: number;
}

export const pptxMessages = {
  noFiles: "Add at least two presentations to combine.",
  tooManyFiles: (max: number) => `You can combine up to ${max} files at once.`,
  tooLarge: (maxBytes: number) =>
    `These files add up to more than ${Math.round(maxBytes / MB)} MB. Remove some and try again.`,
  tooLargeUnpacked: "These presentations are too big to combine once unpacked. Remove some and try again.",
  encrypted: "This presentation is password-protected, so it can't be combined.",
  macros: "This presentation contains macros, so it can't be combined.",
  noSlides: "This presentation has no slides.",
  unreadable: "This presentation couldn't be read. It may be damaged.",
  unsupported: "This presentation contains something that can't be combined safely.",
  mergeFailed: "Something went wrong while combining. Please try again.",
} as const;

export const pptxWarningMessages: Record<PptxWarning, string> = {
  SLIDE_SIZE_DIFFERS:
    "Some presentations use a different slide size from the first one, so their slides may not fit the page exactly.",
  COMMENTS_REMOVED: "Comments from the second presentation onwards weren't included.",
  FONTS_NOT_INCLUDED:
    "Embedded fonts from the second presentation onwards weren't included, so some text may look different.",
};

function fail(code: PptxErrorCode, message: string, index?: number): PptxFailure {
  return index === undefined ? { ok: false, code, message } : { ok: false, code, message, index };
}

/** Thrown internally to bail out with a specific failure; always caught. */
class Stop {
  constructor(readonly failure: PptxFailure) {}
}
const stop = (code: PptxErrorCode, message: string, index?: number) => new Stop(fail(code, message, index));

// --- Constants ----------------------------------------------------------------

const NS_PML = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RT_SLIDE = `${NS_REL}/slide`;
const RT_SLIDE_MASTER = `${NS_REL}/slideMaster`;
const RT_NOTES_MASTER = `${NS_REL}/notesMaster`;
const CT_PRESENTATION = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const CT_SLIDE_MASTER = "application/vnd.openxmlformats-officedocument.presentationml.slidemaster+xml";
const SECTIONS_EXT = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";
const FIRST_MASTER_ID = 2147483648; // slide master / layout ids start here
const MAX_MASTER_ID = 4294967295;
const MAX_SLIDE_ID = 2147483647;
/** Already-compressed formats: stored as-is in the output zip (faster, same size). */
const STORE = /\.(png|jpe?g|gif|webp|mp4|m4v|m4a|mp3|mov|wmv|wav|avi|xlsx|docx|zip|wdp|jxr)$/i;

// --- Small XML / path helpers -----------------------------------------------

const encoder = new TextEncoder();

function xmlText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2)).replace(/encoding=["']UTF-16["']/i, 'encoding="UTF-8"');
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2)).replace(/encoding=["']UTF-16["']/i, 'encoding="UTF-8"');
  }
  return new TextDecoder().decode(bytes);
}

function unescapeXml(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    const code = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Attributes of one start tag, e.g. `<a b="1" c:d='2'>` → {b: "1", "c:d": "2"}. */
function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    out.set(m[1], unescapeXml(m[2] ?? m[3] ?? ""));
  }
  return out;
}

/** The prefix bound to a namespace ("" for the default namespace), or null. */
function nsPrefix(xml: string, uri: string): string | null {
  const m = new RegExp(`xmlns(?::([\\w.-]+))?\\s*=\\s*["']${escapeRe(uri)}["']`).exec(xml);
  return m ? (m[1] ?? "") : null;
}

/** "p" → "p:" (regex-escaped), "" → "". */
const q = (prefix: string) => (prefix ? `${escapeRe(prefix)}:` : "");

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function relsPathOf(path: string): string {
  const dir = dirOf(path);
  return `${dir ? `${dir}/` : ""}_rels/${baseName(path)}.rels`;
}

/** Resolves a relationship target against the source part's folder; null if it escapes the package. */
function resolvePath(fromDir: string, target: string): string | null {
  const joined = target.startsWith("/") ? target.slice(1) : `${fromDir ? `${fromDir}/` : ""}${target}`;
  const out: string[] = [];
  for (const seg of joined.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.length ? out.join("/") : null;
}

/** Relative target from a folder to a part, e.g. ("ppt/slides", "ppt/media/a.png") → "../media/a.png". */
function relativePath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split("/") : [];
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return "../".repeat(a.length - i) + b.slice(i).join("/");
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** "ppt/media/image1.png" → next free "ppt/media/imageN.png" (case-insensitive). */
function uniqueName(path: string, used: Set<string>): string {
  const dir = dirOf(path).replace(/[^A-Za-z0-9_/.-]/g, "");
  const file = baseName(path);
  const dot = file.lastIndexOf(".");
  const stem = (dot > 0 ? file.slice(0, dot) : file).replace(/[^A-Za-z0-9_-]/g, "").replace(/\d+$/, "") || "part";
  const ext = (dot > 0 ? file.slice(dot) : "").replace(/[^A-Za-z0-9.]/g, "");
  for (let n = 1; ; n++) {
    const candidate = `${dir ? `${dir}/` : ""}${stem}${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
}

// --- Relationships and content types ------------------------------------------

interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

function parseRels(xml: string): Rel[] {
  const rels: Rel[] = [];
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?Relationship\b[^>]*>/g)) {
    const a = attributes(m[0]);
    const id = a.get("Id");
    const type = a.get("Type");
    const target = a.get("Target");
    if (id === undefined || type === undefined || target === undefined) continue;
    rels.push({ id, type, target, external: a.get("TargetMode")?.toLowerCase() === "external" });
  }
  return rels;
}

function buildRels(rels: readonly Rel[]): Uint8Array {
  const items = rels
    .map(
      (r) =>
        `<Relationship Id="${escapeXml(r.id)}" Type="${escapeXml(r.type)}" Target="${escapeXml(r.target)}"${
          r.external ? ' TargetMode="External"' : ""
        }/>`,
    )
    .join("");
  return encoder.encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`,
  );
}

const relKind = (type: string) => type.slice(type.lastIndexOf("/") + 1).toLowerCase();

interface ContentTypes {
  defaults: Map<string, { ext: string; type: string }>;
  overrides: Map<string, { name: string; type: string }>;
}

function parseContentTypes(xml: string): ContentTypes {
  const defaults = new Map<string, { ext: string; type: string }>();
  const overrides = new Map<string, { name: string; type: string }>();
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?(Default|Override)\b[^>]*>/g)) {
    const a = attributes(m[0]);
    const type = a.get("ContentType");
    if (!type) continue;
    if (m[1] === "Default") {
      const ext = a.get("Extension");
      if (ext) defaults.set(ext.toLowerCase(), { ext, type });
    } else {
      const name = a.get("PartName");
      if (name) overrides.set(name.replace(/^\//, "").toLowerCase(), { name: name.replace(/^\//, ""), type });
    }
  }
  return { defaults, overrides };
}

function contentTypeOf(types: ContentTypes, path: string): string | undefined {
  const override = types.overrides.get(path.toLowerCase());
  if (override) return override.type;
  const dot = path.lastIndexOf(".");
  return dot < 0 ? undefined : types.defaults.get(path.slice(dot + 1).toLowerCase())?.type;
}

function buildContentTypes(types: ContentTypes): Uint8Array {
  const d = [...types.defaults.values()]
    .map((x) => `<Default Extension="${escapeXml(x.ext)}" ContentType="${escapeXml(x.type)}"/>`)
    .join("");
  const o = [...types.overrides.values()]
    .map((x) => `<Override PartName="/${escapeXml(x.name)}" ContentType="${escapeXml(x.type)}"/>`)
    .join("");
  return encoder.encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${d}${o}</Types>`,
  );
}

// --- Opening one presentation ---------------------------------------------------

interface Deck {
  /** Unpacked files by their exact zip name. */
  files: Map<string, Uint8Array>;
  /** Lower-case name → exact zip name, for every entry (part names are case-insensitive). */
  names: Map<string, string>;
  types: ContentTypes;
  presPath: string;
  presXml: string;
  presRels: Rel[];
  /** Slide part names, in presentation order. */
  slides: string[];
  slideSize: string | null;
  hasEmbeddedFonts: boolean;
}

function findPart(deck: Pick<Deck, "names">, path: string): string | undefined {
  return deck.names.get(path.toLowerCase()) ?? deck.names.get(safeDecode(path).toLowerCase());
}

/**
 * Unpacks and checks one presentation. With `lite`, only the XML parts are
 * unpacked (enough to count slides, without unpacking pictures and video).
 */
function openDeck(bytes: Uint8Array, index: number | undefined, budget: { left: number }, lite = false): Deck {
  // Password-protected Office files aren't zips: they're an older "compound file" container.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw stop("ENCRYPTED", pptxMessages.encrypted, index);
  }
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    throw stop("UNREADABLE", pptxMessages.unreadable, index);
  }

  const names = new Map<string, string>();
  let entries = 0;
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.endsWith("/")) return false;
        if (++entries > MAX_ENTRIES) throw stop("UNSUPPORTED", pptxMessages.unsupported, index);
        const lower = f.name.toLowerCase();
        if (names.has(lower)) throw stop("UNREADABLE", pptxMessages.unreadable, index);
        names.set(lower, f.name);
        const keep = !lite || /\.(xml|rels)$/i.test(f.name);
        if (keep) {
          budget.left -= f.originalSize;
          if (budget.left < 0) throw stop("TOO_LARGE", pptxMessages.tooLargeUnpacked, index);
        }
        return keep;
      },
    });
  } catch (e) {
    if (e instanceof Stop) throw e;
    throw stop("UNREADABLE", pptxMessages.unreadable, index);
  }
  const files = new Map(Object.entries(unzipped));
  const read = (path: string) => {
    const name = findPart({ names }, path);
    return name === undefined ? undefined : files.get(name);
  };

  for (const lower of names.keys()) {
    if (lower.endsWith("vbaproject.bin") || lower.startsWith("ppt/activex/")) {
      throw stop("MACROS", pptxMessages.macros, index);
    }
  }

  const typesBytes = read("[Content_Types].xml");
  const rootRelsBytes = read("_rels/.rels");
  if (!typesBytes || !rootRelsBytes) throw stop("UNREADABLE", pptxMessages.unreadable, index);
  const types = parseContentTypes(xmlText(typesBytes));

  const main = parseRels(xmlText(rootRelsBytes)).find((r) => !r.external && relKind(r.type) === "officedocument");
  const presTarget = main && resolvePath("", main.target);
  const presPath = presTarget ? findPart({ names }, presTarget) : undefined;
  const presBytes = presPath ? files.get(presPath) : undefined;
  if (!presPath || !presBytes) throw stop("UNREADABLE", pptxMessages.unreadable, index);
  if (/macroenabled/i.test(contentTypeOf(types, presPath) ?? "")) throw stop("MACROS", pptxMessages.macros, index);

  const presXml = xmlText(presBytes);
  const p = nsPrefix(presXml, NS_PML);
  const r = nsPrefix(presXml, NS_REL);
  if (p === null) {
    // "Strict" Office files use different namespaces and can't be mixed with ordinary ones.
    throw /purl\.oclc\.org\/ooxml/i.test(presXml)
      ? stop("UNSUPPORTED", pptxMessages.unsupported, index)
      : stop("UNREADABLE", pptxMessages.unreadable, index);
  }
  if (!r) throw stop("UNREADABLE", pptxMessages.unreadable, index);

  const presRelsBytes = read(relsPathOf(presPath));
  if (!presRelsBytes) throw stop("UNREADABLE", pptxMessages.unreadable, index);
  const presRels = parseRels(xmlText(presRelsBytes));

  const P = q(p);
  const slides: string[] = [];
  const list = new RegExp(`<${P}sldIdLst\\b[^>]*>([\\s\\S]*?)</${P}sldIdLst>`).exec(presXml);
  if (list) {
    for (const m of list[1].matchAll(new RegExp(`<${P}sldId\\b[^>]*>`, "g"))) {
      const rid = attributes(m[0]).get(`${r}:id`);
      const rel = presRels.find((x) => x.id === rid && !x.external);
      const target = rel && resolvePath(dirOf(presPath), rel.target);
      const slide = target ? findPart({ names }, target) : undefined;
      if (!slide || slides.includes(slide)) throw stop("UNREADABLE", pptxMessages.unreadable, index);
      slides.push(slide);
    }
  }
  if (slides.length === 0) throw stop("NO_SLIDES", pptxMessages.noSlides, index);

  const size = new RegExp(`<${P}sldSz\\b[^>]*>`).exec(presXml);
  const sizeAttrs = size ? attributes(size[0]) : undefined;
  return {
    files,
    names,
    types,
    presPath,
    presXml,
    presRels,
    slides,
    slideSize: sizeAttrs ? `${sizeAttrs.get("cx")}x${sizeAttrs.get("cy")}` : null,
    hasEmbeddedFonts: new RegExp(`<${P}embeddedFont\\b`).test(presXml),
  };
}

/** Reads one presentation's slide count (also catches password-protected / damaged files early). */
export async function inspectPptx(bytes: Uint8Array): Promise<InspectResult> {
  try {
    const deck = openDeck(bytes, undefined, { left: MAX_UNPACKED_BYTES }, true);
    return { ok: true, slideCount: deck.slides.length };
  } catch (e) {
    return e instanceof Stop ? e.failure : fail("UNREADABLE", pptxMessages.unreadable);
  }
}

// --- Merging --------------------------------------------------------------------

/** Merges presentations, in the given order, into one new .pptx. */
export async function mergePptx(inputs: readonly Uint8Array[], options: MergeOptions = {}): Promise<MergeResult> {
  const maxFiles = options.maxFiles ?? MAX_MERGE_FILES;
  const maxBytes = options.maxBytes ?? MAX_MERGE_BYTES;
  try {
    if (inputs.length < 2) return fail("NO_FILES", pptxMessages.noFiles);
    if (inputs.length > maxFiles) return fail("TOO_MANY_FILES", pptxMessages.tooManyFiles(maxFiles));
    const total = inputs.reduce((n, b) => n + b.byteLength, 0);
    if (total > maxBytes) return fail("TOO_LARGE", pptxMessages.tooLarge(maxBytes));

    const budget = { left: options.maxUnpackedBytes ?? MAX_UNPACKED_BYTES };
    const decks = inputs.map((bytes, i) => openDeck(bytes, i, budget));
    return combine(decks);
  } catch (e) {
    return e instanceof Stop ? e.failure : fail("MERGE_FAILED", pptxMessages.mergeFailed);
  }
}

function combine(decks: readonly Deck[]): MergeResult {
  const base = decks[0];
  const out = new Map(base.files);
  const used = new Set(base.names.keys());
  const types: ContentTypes = {
    defaults: new Map(base.types.defaults),
    overrides: new Map(base.types.overrides),
  };
  types.overrides.set(base.presPath.toLowerCase(), { name: base.presPath, type: CT_PRESENTATION });
  if (!types.defaults.has("rels")) {
    types.defaults.set("rels", { ext: "rels", type: "application/vnd.openxmlformats-package.relationships+xml" });
  }
  if (!types.defaults.has("xml")) types.defaults.set("xml", { ext: "xml", type: "application/xml" });

  const p = nsPrefix(base.presXml, NS_PML) ?? "p";
  const r = nsPrefix(base.presXml, NS_REL) ?? "r";
  const P = q(p);
  const tag = (name: string) => `${p ? `${p}:` : ""}${name}`;
  const presDir = dirOf(base.presPath);
  const presRels = [...base.presRels];
  const relIds = new Set(presRels.map((x) => x.id));
  const nextRelId = () => {
    let n = presRels.length + 1;
    while (relIds.has(`rId${n}`)) n++;
    relIds.add(`rId${n}`);
    return `rId${n}`;
  };
  const read = (deck: Deck, name: string) => {
    const bytes = deck.files.get(name);
    if (!bytes) throw stop("UNREADABLE", pptxMessages.unreadable);
    return bytes;
  };

  // Sections list slides by id; slides added after them would belong to no
  // section, which PowerPoint treats as damage. So sections are removed.
  let pres = base.presXml.replace(
    new RegExp(`<${P}ext\\b[^>]*uri\\s*=\\s*["']${escapeRe(SECTIONS_EXT)}["'][^>]*>[\\s\\S]*?</${P}ext>`, "i"),
    "",
  );
  if (!new RegExp(`</${P}sldMasterIdLst>`).test(pres) || !new RegExp(`</${P}sldIdLst>`).test(pres)) {
    throw stop("UNREADABLE", pptxMessages.unreadable, 0);
  }

  // Next free ids. Slide ids are 256…2^31-1; slide master and layout ids
  // share one range from 2^31 and must be unique across the presentation.
  const idsIn = (xml: string, element: string) =>
    [...xml.matchAll(new RegExp(`<${q(nsPrefix(xml, NS_PML) ?? "")}${element}\\b[^>]*>`, "g"))]
      .map((m) => Number(/\sid\s*=\s*["'](\d+)["']/.exec(m[0])?.[1] ?? NaN))
      .filter(Number.isFinite);
  let nextSlideId = Math.max(255, ...idsIn(pres, "sldId")) + 1;
  let nextMasterId = Math.max(FIRST_MASTER_ID - 1, ...idsIn(pres, "sldMasterId"));
  let notesMaster: string | null = null;
  for (const rel of base.presRels) {
    if (rel.external) continue;
    const target = resolvePath(presDir, rel.target);
    const part = target ? findPart(base, target) : undefined;
    if (!part) continue;
    if (rel.type === RT_SLIDE_MASTER) {
      nextMasterId = Math.max(nextMasterId, ...idsIn(xmlText(read(base, part)), "sldLayoutId"));
    } else if (rel.type === RT_NOTES_MASTER) {
      notesMaster = part;
    }
  }
  nextMasterId += 1;

  const warnings = new Set<PptxWarning>();
  const newSlides: string[] = [];
  const newMasters: string[] = [];
  let newNotesMasterRid: string | null = null;
  let slideCount = base.slides.length;

  for (let d = 1; d < decks.length; d++) {
    const deck = decks[d];
    if (deck.slideSize !== base.slideSize) warnings.add("SLIDE_SIZE_DIFFERS");
    if (deck.hasEmbeddedFonts) warnings.add("FONTS_NOT_INCLUDED");

    // Source part → new name in the output. A part is named when first
    // reached, and copied when its turn in the queue comes.
    const renamed = new Map<string, string>();
    const queue: string[] = [];
    const claim = (src: string) => {
      let name = renamed.get(src);
      if (name === undefined) {
        name = uniqueName(src, used);
        renamed.set(src, name);
        queue.push(src);
      }
      return name;
    };
    for (const slide of deck.slides) claim(slide);
    const deckSlides = new Set(deck.slides);

    while (queue.length > 0) {
      const src = queue.shift()!;
      const dst = renamed.get(src)!;
      const type = contentTypeOf(deck.types, src);
      if (!type) throw stop("UNREADABLE", pptxMessages.unreadable, d);
      out.set(dst, read(deck, src));
      types.overrides.set(dst.toLowerCase(), { name: dst, type });

      const relsName = findPart(deck, relsPathOf(src));
      if (relsName === undefined) continue;
      const rels: Rel[] = [];
      for (const rel of parseRels(xmlText(read(deck, relsName)))) {
        if (rel.external) {
          rels.push(rel);
          continue;
        }
        const kind = relKind(rel.type);
        if (kind === "comments" || kind === "commentauthors") {
          // Comment authors live at presentation level, so comments can't come along.
          warnings.add("COMMENTS_REMOVED");
          continue;
        }
        const abs = resolvePath(dirOf(src), rel.target);
        if (abs === null) throw stop("UNREADABLE", pptxMessages.unreadable, d);
        const part = findPart(deck, abs);
        let target: string;
        if (part === undefined) {
          // Points at nothing in the original too; keep it pointing at nothing.
          rels.push({ ...rel, target: `/${abs}` });
          continue;
        } else if (kind === "slide") {
          // A link to another slide: only safe if that slide is coming along too.
          if (!deckSlides.has(part)) throw stop("UNSUPPORTED", pptxMessages.unsupported, d);
          target = renamed.get(part)!;
        } else if (kind === "notesmaster") {
          // A presentation has at most one notes master; later notes share it.
          if (notesMaster === null) {
            notesMaster = claim(part);
            newNotesMasterRid = nextRelId();
            presRels.push({ id: newNotesMasterRid, type: RT_NOTES_MASTER, target: relativePath(presDir, notesMaster), external: false });
          }
          target = notesMaster;
        } else {
          target = claim(part);
        }
        rels.push({ ...rel, target: relativePath(dirOf(dst), target) });
      }
      out.set(relsPathOf(dst), buildRels(rels));
    }

    // Register this deck's slide masters, giving them and their layouts fresh ids.
    for (const [src, dst] of renamed) {
      if (contentTypeOf(deck.types, src)?.toLowerCase() !== CT_SLIDE_MASTER) continue;
      let xml = xmlText(read(deck, src));
      const masterId = nextMasterId++;
      xml = xml.replace(new RegExp(`<${q(nsPrefix(xml, NS_PML) ?? "")}sldLayoutId\\b[^>]*>`, "g"), (t) =>
        t.replace(/(\sid\s*=\s*)(["'])\d+\2/, (_m, lead: string) => `${lead}"${nextMasterId++}"`),
      );
      if (nextMasterId > MAX_MASTER_ID) throw stop("UNSUPPORTED", pptxMessages.unsupported, d);
      out.set(dst, encoder.encode(xml));
      const rid = nextRelId();
      presRels.push({ id: rid, type: RT_SLIDE_MASTER, target: relativePath(presDir, dst), external: false });
      newMasters.push(`<${tag("sldMasterId")} id="${masterId}" ${r}:id="${rid}"/>`);
    }

    for (const slide of deck.slides) {
      if (nextSlideId > MAX_SLIDE_ID) throw stop("UNSUPPORTED", pptxMessages.unsupported, d);
      const rid = nextRelId();
      presRels.push({ id: rid, type: RT_SLIDE, target: relativePath(presDir, renamed.get(slide)!), external: false });
      newSlides.push(`<${tag("sldId")} id="${nextSlideId++}" ${r}:id="${rid}"/>`);
    }
    slideCount += deck.slides.length;
  }

  pres = pres
    .replace(new RegExp(`</${P}sldMasterIdLst>`), (m) => newMasters.join("") + m)
    .replace(new RegExp(`</${P}sldIdLst>`), (m) => newSlides.join("") + m);
  if (newNotesMasterRid) {
    pres = pres.replace(
      new RegExp(`</${P}sldMasterIdLst>`),
      (m) => `${m}<${tag("notesMasterIdLst")}><${tag("notesMasterId")} ${r}:id="${newNotesMasterRid}"/></${tag("notesMasterIdLst")}>`,
    );
  }
  out.set(base.presPath, encoder.encode(pres));
  out.set(findPart(base, relsPathOf(base.presPath)) ?? relsPathOf(base.presPath), buildRels(presRels));

  // [Content_Types].xml goes first, as Office itself writes it.
  const zip: Zippable = { "[Content_Types].xml": buildContentTypes(types) };
  for (const [name, data] of out) {
    if (name.toLowerCase() === "[content_types].xml") continue;
    zip[name] = STORE.test(name) ? [data, { level: 0 }] : data;
  }
  const bytes = zipSync(zip, { level: 6 });
  return { ok: true, bytes, slideCount, warnings: [...warnings] };
}

/** A safe output filename ending in ".pptx" (see lib/file-name.ts). Falls back to "combined.pptx". */
export function safePptxName(input: string, fallback = "combined.pptx"): string {
  return safeFileName(input, "pptx", fallback);
}
