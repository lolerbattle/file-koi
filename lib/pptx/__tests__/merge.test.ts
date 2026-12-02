import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { inspectPptx, mergePptx, safePptxName } from "../merge";

// --- Building small but structurally real .pptx files ---------------------------

const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.presentationml";
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

function rels(items: [id: string, type: string, target: string, external?: boolean][]): string {
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ""}/>`)
    .join("")}</Relationships>`;
}

interface DeckOptions {
  /** Text placed on each slide, used to check the order. */
  slides: string[];
  width?: number;
  /** Bytes for a picture shown on every slide (stored as ppt/media/image1.png). */
  image?: Uint8Array;
  notes?: boolean;
  comments?: boolean;
  sections?: boolean;
  fonts?: boolean;
  /** Slide 1 links to the last slide. */
  slideLink?: boolean;
  externalLink?: boolean;
  macros?: boolean;
}

function makeDeck(o: DeckOptions): Uint8Array {
  const f: Record<string, string | Uint8Array> = {};
  const n = o.slides.length;
  const overrides = [
    ["/ppt/presentation.xml", `${CT}.presentation.main+xml`],
    ["/ppt/slideMasters/slideMaster1.xml", `${CT}.slideMaster+xml`],
    ["/ppt/slideLayouts/slideLayout1.xml", `${CT}.slideLayout+xml`],
    ["/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"],
    ...o.slides.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, `${CT}.slide+xml`]),
  ];
  if (o.notes) {
    overrides.push(["/ppt/notesMasters/notesMaster1.xml", `${CT}.notesMaster+xml`]);
    overrides.push(["/ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml"]);
    overrides.push(["/ppt/notesSlides/notesSlide1.xml", `${CT}.notesSlide+xml`]);
  }
  if (o.comments) overrides.push(["/ppt/comments/comment1.xml", `${CT}.comments+xml`]);

  f["[Content_Types].xml"] = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${overrides
    .map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`)
    .join("")}</Types>`;
  f["_rels/.rels"] = rels([["rId1", "officeDocument", "ppt/presentation.xml"]]);

  const presRels: [string, string, string][] = [["rId1", "slideMaster", "slideMasters/slideMaster1.xml"]];
  o.slides.forEach((_, i) => presRels.push([`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`]));
  if (o.notes) presRels.push(["rIdN", "notesMaster", "notesMasters/notesMaster1.xml"]);
  f["ppt/_rels/presentation.xml.rels"] = rels(presRels);
  f["ppt/presentation.xml"] =
    `${XML}<p:presentation ${NS}>` +
    `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    (o.notes ? `<p:notesMasterIdLst><p:notesMasterId r:id="rIdN"/></p:notesMasterIdLst>` : "") +
    `<p:sldIdLst>${o.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst>` +
    `<p:sldSz cx="${o.width ?? 12192000}" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>` +
    (o.fonts ? `<p:embeddedFontLst><p:embeddedFont><p:font typeface="X"/></p:embeddedFont></p:embeddedFontLst>` : "") +
    (o.sections
      ? `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Intro" id="{00000000-0000-0000-0000-000000000001}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>`
      : "") +
    `</p:presentation>`;

  f["ppt/slideMasters/slideMaster1.xml"] = `${XML}<p:sldMaster ${NS}><p:cSld><p:spTree/></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
  f["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([
    ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
    ["rId2", "theme", "../theme/theme1.xml"],
  ]);
  f["ppt/slideLayouts/slideLayout1.xml"] = `${XML}<p:sldLayout ${NS}><p:cSld><p:spTree/></p:cSld></p:sldLayout>`;
  f["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]);
  f["ppt/theme/theme1.xml"] = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"/>`;
  if (o.image) f["ppt/media/image1.png"] = o.image;

  o.slides.forEach((text, i) => {
    const sr: [string, string, string, boolean?][] = [["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]];
    let extra = "";
    if (o.image) {
      sr.push(["rId2", "image", "../media/image1.png"]);
      extra += `<p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>`;
    }
    if (o.slideLink && i === 0) {
      sr.push(["rId3", "slide", `slide${n}.xml`]);
      extra += `<a:hlinkClick r:id="rId3" action="ppaction://hlinksldjump"/>`;
    }
    if (o.externalLink && i === 0) {
      sr.push(["rId4", "hyperlink", "https://example.com/?a=1&amp;b=2", true]);
      extra += `<a:hlinkClick r:id="rId4"/>`;
    }
    if (o.notes && i === 0) sr.push(["rId5", "notesSlide", "../notesSlides/notesSlide1.xml"]);
    if (o.comments && i === 0) sr.push(["rId6", "comments", "../comments/comment1.xml"]);
    f[`ppt/slides/slide${i + 1}.xml`] = `${XML}<p:sld ${NS}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>${extra}</p:spTree></p:cSld></p:sld>`;
    f[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels(sr);
  });

  if (o.notes) {
    f["ppt/notesMasters/notesMaster1.xml"] = `${XML}<p:notesMaster ${NS}><p:cSld><p:spTree/></p:cSld></p:notesMaster>`;
    f["ppt/notesMasters/_rels/notesMaster1.xml.rels"] = rels([["rId1", "theme", "../theme/theme2.xml"]]);
    f["ppt/theme/theme2.xml"] = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="N"/>`;
    f["ppt/notesSlides/notesSlide1.xml"] = `${XML}<p:notes ${NS}><p:cSld><p:spTree/></p:cSld></p:notes>`;
    f["ppt/notesSlides/_rels/notesSlide1.xml.rels"] = rels([
      ["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"],
      ["rId2", "slide", "../slides/slide1.xml"],
    ]);
  }
  if (o.comments) f["ppt/comments/comment1.xml"] = `${XML}<p:cmLst ${NS}/>`;
  if (o.macros) f["ppt/vbaProject.bin"] = new Uint8Array([1, 2, 3]);

  const zip: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(f)) zip[name] = typeof data === "string" ? strToU8(data) : data;
  return zipSync(zip);
}

// --- Reading the result back -----------------------------------------------------

type Files = Record<string, Uint8Array>;
const text = (files: Files, name: string) => new TextDecoder().decode(files[name]);
const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const relsOf = (p: string) => `${dirOf(p) ? `${dirOf(p)}/` : ""}_rels/${p.slice(p.lastIndexOf("/") + 1)}.rels`;
function resolve(from: string, target: string): string {
  const out: string[] = [];
  for (const s of (target.startsWith("/") ? target.slice(1) : `${from}/${target}`).split("/")) {
    if (s === "..") out.pop();
    else if (s && s !== ".") out.push(s);
  }
  return out.join("/");
}
function parseRels(xml: string) {
  return [...xml.matchAll(/<Relationship Id="([^"]+)" Type="([^"]+)" Target="([^"]*)"( TargetMode="External")?/g)].map(
    (m) => ({ id: m[1], type: m[2], target: m[3], external: !!m[4] }),
  );
}

async function merged(inputs: Uint8Array[]) {
  const result = await mergePptx(inputs);
  if (!result.ok) throw new Error(`merge failed: ${result.code}`);
  return { result, files: unzipSync(result.bytes) };
}

/** Slide texts in presentation order. */
function slideTexts(files: Files): string[] {
  const pres = text(files, "ppt/presentation.xml");
  const presRels = parseRels(text(files, "ppt/_rels/presentation.xml.rels"));
  const list = /<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/.exec(pres)![1];
  return [...list.matchAll(/r:id="([^"]+)"/g)].map((m) => {
    const rel = presRels.find((r) => r.id === m[1])!;
    return /<a:t>([^<]*)<\/a:t>/.exec(text(files, resolve("ppt", rel.target)))![1];
  });
}

/** Every link resolves, every part has a content type, every r:id exists, ids are unique. */
function expectValidPackage(files: Files) {
  const ct = text(files, "[Content_Types].xml");
  const defaults = new Set([...ct.matchAll(/Extension="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  const overrides = new Set([...ct.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  for (const name of Object.keys(files)) {
    if (name === "[Content_Types].xml") continue;
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    expect(overrides.has(name.toLowerCase()) || defaults.has(ext), `content type for ${name}`).toBe(true);
    if (name.endsWith(".rels")) continue;
    const relsName = name.startsWith("_rels/") ? name : relsOf(name);
    const ids = new Set(files[relsName] ? parseRels(text(files, relsName)).map((r) => r.id) : []);
    if (name.endsWith(".xml")) {
      for (const m of text(files, name).matchAll(/\br:(?:id|embed|link)="([^"]+)"/g)) {
        expect(ids.has(m[1]), `${name} refers to ${m[1]}`).toBe(true);
      }
    }
  }
  for (const name of Object.keys(files).filter((n) => n.endsWith(".rels"))) {
    const owner = name.replace(/_rels\/([^/]*)\.rels$/, "$1"); // "_rels/.rels" → "" (the package root)
    for (const rel of parseRels(text(files, name))) {
      if (rel.external) continue;
      expect(files[resolve(dirOf(owner), rel.target)], `${name} → ${rel.target}`).toBeDefined();
    }
  }
  const pres = text(files, "ppt/presentation.xml");
  const slideIds = [...pres.matchAll(/<p:sldId id="(\d+)"/g)].map((m) => m[1]);
  expect(new Set(slideIds).size).toBe(slideIds.length);
  const masterIds = [
    ...[...pres.matchAll(/<p:sldMasterId id="(\d+)"/g)].map((m) => m[1]),
    ...Object.keys(files)
      .filter((n) => /^ppt\/slideMasters\/[^/]+\.xml$/.test(n))
      .flatMap((n) => [...text(files, n).matchAll(/<p:sldLayoutId id="(\d+)"/g)].map((m) => m[1])),
  ];
  expect(new Set(masterIds).size).toBe(masterIds.length);
  for (const id of masterIds) expect(Number(id)).toBeGreaterThanOrEqual(2147483648);
}

// --- Tests -------------------------------------------------------------------------

describe("inspectPptx", () => {
  it("returns the slide count", async () => {
    expect(await inspectPptx(makeDeck({ slides: ["a", "b", "c"] }))).toEqual({ ok: true, slideCount: 3 });
  });

  it("flags password-protected files", async () => {
    const encrypted = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(await inspectPptx(encrypted)).toMatchObject({ ok: false, code: "ENCRYPTED" });
  });

  it("flags macros", async () => {
    expect(await inspectPptx(makeDeck({ slides: ["a"], macros: true }))).toMatchObject({ ok: false, code: "MACROS" });
  });

  it("flags presentations with no slides", async () => {
    expect(await inspectPptx(makeDeck({ slides: [] }))).toMatchObject({ ok: false, code: "NO_SLIDES" });
  });

  it("flags unreadable data without throwing", async () => {
    expect(await inspectPptx(new Uint8Array([1, 2, 3, 4]))).toMatchObject({ ok: false, code: "UNREADABLE" });
    expect(await inspectPptx(zipSync({ "hello.txt": strToU8("hi") }))).toMatchObject({ ok: false, code: "UNREADABLE" });
  });
});

describe("expectValidPackage (the checker used below)", () => {
  it("catches broken links and missing r:ids", () => {
    const files = unzipSync(makeDeck({ slides: ["A"], image: new Uint8Array([1]) }));
    expectValidPackage(files);
    const noPicture = { ...files };
    delete noPicture["ppt/media/image1.png"];
    expect(() => expectValidPackage(noPicture)).toThrow();
    const badRef = { ...files, "ppt/slides/slide1.xml": strToU8(text(files, "ppt/slides/slide1.xml").replace('r:embed="rId2"', 'r:embed="rId99"')) };
    expect(() => expectValidPackage(badRef)).toThrow();
  });
});

describe("mergePptx", () => {
  it("merges slides in the given order into a valid package", async () => {
    const a = makeDeck({ slides: ["A1", "A2"] });
    const b = makeDeck({ slides: ["B1", "B2", "B3"] });
    const c = makeDeck({ slides: ["C1"] });
    const { result, files } = await merged([b, a, c]);
    expect(result.slideCount).toBe(6);
    expect(result.warnings).toEqual([]);
    expect(slideTexts(files)).toEqual(["B1", "B2", "B3", "A1", "A2", "C1"]);
    expectValidPackage(files);
  });

  it("keeps each presentation's own design (one slide master each)", async () => {
    const { files } = await merged([makeDeck({ slides: ["A"] }), makeDeck({ slides: ["B"] })]);
    const pres = text(files, "ppt/presentation.xml");
    expect(pres.match(/<p:sldMasterId /g)).toHaveLength(2);
    // The second deck's slide points at its own (copied) layout, which points at the copied master.
    const presRels = parseRels(text(files, "ppt/_rels/presentation.xml.rels"));
    const slide2 = resolve("ppt", presRels.filter((r) => r.type.endsWith("/slide"))[1].target);
    const layout = resolve(dirOf(slide2), parseRels(text(files, relsOf(slide2)))[0].target);
    expect(layout).not.toBe("ppt/slideLayouts/slideLayout1.xml");
    const master = resolve(dirOf(layout), parseRels(text(files, relsOf(layout)))[0].target);
    expect(master).not.toBe("ppt/slideMasters/slideMaster1.xml");
    expect(presRels.some((r) => resolve("ppt", r.target) === master)).toBe(true);
  });

  it("can combine the same file with itself", async () => {
    const a = makeDeck({ slides: ["A1", "A2"], image: new Uint8Array([9]) });
    const { files } = await merged([a, a, a]);
    expect(slideTexts(files)).toEqual(["A1", "A2", "A1", "A2", "A1", "A2"]);
    expectValidPackage(files);
  });

  it("keeps each deck's pictures separate when their names clash", async () => {
    const a = makeDeck({ slides: ["A"], image: new Uint8Array([1, 1, 1]) });
    const b = makeDeck({ slides: ["B"], image: new Uint8Array([2, 2, 2]) });
    const { files } = await merged([a, b]);
    const presRels = parseRels(text(files, "ppt/_rels/presentation.xml.rels")).filter((r) => r.type.endsWith("/slide"));
    const pictures = presRels.map((r) => {
      const slide = resolve("ppt", r.target);
      const img = parseRels(text(files, relsOf(slide))).find((x) => x.type.endsWith("/image"))!;
      return [...files[resolve(dirOf(slide), img.target)]];
    });
    expect(pictures).toEqual([[1, 1, 1], [2, 2, 2]]);
    expectValidPackage(files);
  });

  it("re-points links between slides, and keeps web links", async () => {
    const a = makeDeck({ slides: ["A"] });
    const b = makeDeck({ slides: ["B1", "B2", "B3"], slideLink: true, externalLink: true });
    const { files } = await merged([a, b]);
    const presRels = parseRels(text(files, "ppt/_rels/presentation.xml.rels")).filter((r) => r.type.endsWith("/slide"));
    const b1 = resolve("ppt", presRels[1].target);
    const b3 = resolve("ppt", presRels[3].target);
    const b1Rels = parseRels(text(files, relsOf(b1)));
    expect(resolve(dirOf(b1), b1Rels.find((r) => r.id === "rId3")!.target)).toBe(b3);
    expect(b1Rels.find((r) => r.id === "rId4")).toMatchObject({
      external: true,
      target: "https://example.com/?a=1&amp;b=2",
    });
    expectValidPackage(files);
  });

  it("keeps speaker notes, sharing a single notes master", async () => {
    const a = makeDeck({ slides: ["A"], notes: true });
    const b = makeDeck({ slides: ["B"], notes: true });
    const { files } = await merged([a, b]);
    expect(text(files, "ppt/presentation.xml").match(/<p:notesMasterId /g)).toHaveLength(1);
    expect(Object.keys(files).filter((n) => /^ppt\/notesMasters\/[^/]+\.xml$/.test(n))).toHaveLength(1);
    expect(Object.keys(files).filter((n) => /^ppt\/notesSlides\/[^/]+\.xml$/.test(n))).toHaveLength(2);
    expectValidPackage(files);
  });

  it("adds a notes master when only a later deck has notes", async () => {
    const { files } = await merged([makeDeck({ slides: ["A"] }), makeDeck({ slides: ["B"], notes: true })]);
    const pres = text(files, "ppt/presentation.xml");
    expect(pres).toMatch(/<\/p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="[^"]+"\/><\/p:notesMasterIdLst><p:sldIdLst>/);
    expectValidPackage(files);
  });

  it("leaves out later comments and embedded fonts, and says so", async () => {
    const a = makeDeck({ slides: ["A"] });
    const b = makeDeck({ slides: ["B"], comments: true, fonts: true });
    const { result, files } = await merged([a, b]);
    expect(result.warnings).toEqual(expect.arrayContaining(["COMMENTS_REMOVED", "FONTS_NOT_INCLUDED"]));
    expect(Object.keys(files).some((n) => n.includes("comments/"))).toBe(false);
    expectValidPackage(files);
  });

  it("warns when slide sizes differ", async () => {
    const { result } = await merged([makeDeck({ slides: ["A"] }), makeDeck({ slides: ["B"], width: 9144000 })]);
    expect(result.warnings).toContain("SLIDE_SIZE_DIFFERS");
  });

  it("removes sections, which can't cover the added slides", async () => {
    const { files } = await merged([makeDeck({ slides: ["A"], sections: true }), makeDeck({ slides: ["B"] })]);
    expect(text(files, "ppt/presentation.xml")).not.toContain("sectionLst");
    expectValidPackage(files);
  });

  it("refuses a password-protected file and says which one", async () => {
    const ok = makeDeck({ slides: ["A"] });
    const encrypted = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(await mergePptx([ok, encrypted, ok])).toEqual({
      ok: false,
      code: "ENCRYPTED",
      message: "This presentation is password-protected, so it can't be combined.",
      index: 1,
    });
  });

  it("refuses macros and unreadable data, saying which file", async () => {
    const ok = makeDeck({ slides: ["A"] });
    expect(await mergePptx([ok, makeDeck({ slides: ["B"], macros: true })])).toMatchObject({ code: "MACROS", index: 1 });
    expect(await mergePptx([new Uint8Array([1, 2, 3]), ok])).toMatchObject({ code: "UNREADABLE", index: 0 });
  });

  it("needs at least two files", async () => {
    expect(await mergePptx([])).toMatchObject({ ok: false, code: "NO_FILES" });
    expect(await mergePptx([makeDeck({ slides: ["A"] })])).toMatchObject({ ok: false, code: "NO_FILES" });
  });

  it("caps the number of files and the combined size", async () => {
    const one = makeDeck({ slides: ["A"] });
    expect(await mergePptx(Array(51).fill(one))).toMatchObject({ ok: false, code: "TOO_MANY_FILES" });
    expect(await mergePptx([one, one], { maxBytes: one.byteLength })).toMatchObject({ ok: false, code: "TOO_LARGE" });
  });

  it("caps the unpacked size (zip bombs)", async () => {
    const big = makeDeck({ slides: ["A"], image: new Uint8Array(200_000) }); // compresses to almost nothing
    expect(big.byteLength).toBeLessThan(10_000);
    expect(await mergePptx([big, big], { maxUnpackedBytes: 300_000 })).toMatchObject({ ok: false, code: "TOO_LARGE" });
  });
});

describe("safePptxName", () => {
  it.each([
    ["deck", "deck.pptx"],
    ["deck.PPTX", "deck.pptx"],
    ["", "combined.pptx"],
    ["a/b:c", "a-b-c.pptx"],
    ["evil‮txt.exe", "eviltxt.exe.pptx"],
  ])("%j -> %j", (input, expected) => {
    expect(safePptxName(input)).toBe(expected);
  });
});
