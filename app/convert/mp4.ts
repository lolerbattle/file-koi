/**
 * Reads MP4 files: whether one has sound, how long it is, and where each
 * piece of its sound sits in the file, so the sound can be decoded a bit
 * at a time without loading the whole video. Used by the converter page
 * (inspectVideo) and by the MP3 worker (readSoundTrack).
 */

import { ascii, boxesIn, childBox, readBytes, type Box } from "./convert-image";
import { ConversionError } from "./formats";

/** Video facts read from the file's structure, without decoding it. */
export type VideoInfo = {
  format: "mp4";
  /** In seconds; null if the file doesn't say. */
  duration: number | null;
  hasSound: boolean;
};

/** Where each piece ("sample") of the sound is, and how long it plays. */
export type Samples = { offsets: number[]; sizes: number[]; durations: number[] };

export type SoundTrack = {
  config: AudioDecoderConfig;
  /** The sound's format, for messages ("AAC", "Opus"…). */
  label: string;
  /** Units per second that the sample durations are counted in. */
  timescale: number;
  samples: Samples;
};

/** Upper bounds, so a damaged file can't make us read or loop forever. */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const MAX_MOOF_BYTES = 16 * 1024 * 1024;
const MAX_SAMPLES = 20_000_000;

const DAMAGED = "We couldn't read this video. It may be damaged or only partly downloaded.";
export const NO_SOUND = "This video has no sound, so there's nothing to turn into an MP3.";

export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Returns null for anything that isn't a readable MP4, including AVIF and
 * HEIC images (same file family, but no movie inside).
 */
export async function inspectVideo(file: Blob): Promise<VideoInfo | null> {
  const head = await readBytes(file, 0, 12);
  if (ascii(head, 4, 4) !== "ftyp") return null;
  try {
    const movie = await readMovie(file, false);
    if (!movie) return null;
    return { format: "mp4", duration: movie.duration, hasSound: movie.sound !== null };
  } catch {
    return null; // a box pointing past its own end, or similar damage
  }
}

/** Everything needed to decode the video's sound. Throws ConversionError. */
export async function readSoundTrack(file: Blob): Promise<SoundTrack> {
  let movie: Movie | null;
  try {
    movie = await readMovie(file, true);
  } catch {
    throw new ConversionError(DAMAGED);
  }
  if (!movie) throw new ConversionError(DAMAGED);
  const { view, sound, fragments } = movie;
  if (!sound) throw new ConversionError(NO_SOUND);

  let track: SoundTrack;
  try {
    const mdia = childBox(view, sound, "mdia");
    const mdhd = mdia && childBox(view, mdia, "mdhd");
    const minf = mdia && childBox(view, mdia, "minf");
    const stbl = minf && childBox(view, minf, "stbl");
    const stsd = stbl && childBox(view, stbl, "stsd");
    // "stsd" is a full box with an entry count before its entries.
    const [entry] = stsd ? boxesIn(view, stsd.body + 8, stsd.end) : [];
    if (!mdhd || !stbl || !entry) throw new ConversionError(DAMAGED);

    const timescale = view.getUint32(mdhd.body + (view.getUint8(mdhd.body) === 1 ? 20 : 12));
    if (timescale === 0) throw new ConversionError(DAMAGED);
    const samples: Samples = { offsets: [], sizes: [], durations: [] };
    tableSamples(view, stbl, samples);

    if (fragments.length > 0) {
      const id = trackId(view, sound);
      const defaults = fragmentDefaults(view, movie.moov, id);
      for (const moof of fragments) {
        if (moof.end - moof.start > MAX_MOOF_BYTES) throw new ConversionError(DAMAGED);
        const moofView = await readBytes(file, moof.start, moof.end - moof.start);
        fragmentSamples(moofView, moof.start, id, defaults, samples);
      }
    }

    track = { ...decoderConfig(view, entry), timescale, samples };
  } catch (err) {
    if (err instanceof ConversionError) throw err;
    throw new ConversionError(DAMAGED);
  }

  if (track.samples.offsets.length === 0) throw new ConversionError(NO_SOUND);
  const last = track.samples.offsets.length - 1;
  if (track.samples.offsets[last] + track.samples.sizes[last] > file.size) {
    throw new ConversionError(DAMAGED);
  }
  return track;
}

type Movie = {
  /** The "moov" box (the movie's description), loaded. */
  view: DataView;
  moov: Box;
  duration: number | null;
  /** The first sound track's "trak" box, if there is one. */
  sound: Box | null;
  /** "moof" boxes (fragments) in the file, not loaded. */
  fragments: Box[];
};

/**
 * Walks the top-level boxes reading only their 8–16 byte headers (the
 * media data box is most of the file), and loads the movie box.
 */
async function readMovie(file: Blob, withFragments: boolean): Promise<Movie | null> {
  let moov: DataView | null = null;
  const fragments: Box[] = [];
  let offset = 0;
  for (let steps = 0; steps < 1_000_000 && offset + 8 <= file.size; steps++) {
    const head = await readBytes(file, offset, 16);
    let size = head.getUint32(0);
    let header = 8;
    if (size === 1) {
      if (head.byteLength < 16) break;
      size = Number(head.getBigUint64(8));
      header = 16;
    } else if (size === 0) {
      size = file.size - offset; // runs to the end
    }
    if (size < header || offset + size > file.size) break;

    const type = ascii(head, 4, 4);
    if (type === "moov") {
      if (size > MAX_MOOV_BYTES) return null;
      moov = await readBytes(file, offset, size);
      if (!withFragments) break;
    } else if (type === "moof") {
      fragments.push({ type, start: offset, body: offset + header, end: offset + size });
    }
    offset += size;
  }
  if (!moov) return null;

  const [box] = boxesIn(moov, 0, moov.byteLength);
  if (!box || box.type !== "moov") return null;
  const sound =
    [...boxesIn(moov, box.body, box.end)].find(
      (trak) => trak.type === "trak" && handlerType(moov, trak) === "soun",
    ) ?? null;
  return { view: moov, moov: box, duration: movieDuration(moov, box), sound, fragments };
}

/** From "mvhd", or for a fragmented file, "mvex/mehd". */
function movieDuration(view: DataView, moov: Box): number | null {
  const mvhd = childBox(view, moov, "mvhd");
  if (!mvhd) return null;
  const v1 = view.getUint8(mvhd.body) === 1;
  const timescale = view.getUint32(mvhd.body + (v1 ? 20 : 12));
  let length = v1 ? Number(view.getBigUint64(mvhd.body + 24)) : view.getUint32(mvhd.body + 16);
  if (length === 0 || length === 0xffffffff) {
    const mvex = childBox(view, moov, "mvex");
    const mehd = mvex && childBox(view, mvex, "mehd");
    if (mehd) {
      length =
        view.getUint8(mehd.body) === 1
          ? Number(view.getBigUint64(mehd.body + 4))
          : view.getUint32(mehd.body + 4);
    }
  }
  return timescale > 0 && length > 0 && length !== 0xffffffff ? length / timescale : null;
}

/** "soun" for sound, "vide" for video… from "mdia/hdlr". */
function handlerType(view: DataView, trak: Box): string | null {
  const mdia = childBox(view, trak, "mdia");
  const hdlr = mdia && childBox(view, mdia, "hdlr");
  return hdlr ? ascii(view, hdlr.body + 8, 4) : null;
}

function trackId(view: DataView, trak: Box): number {
  const tkhd = childBox(view, trak, "tkhd");
  if (!tkhd) throw new ConversionError(DAMAGED);
  return view.getUint32(tkhd.body + (view.getUint8(tkhd.body) === 1 ? 20 : 12));
}

/** Names for sound formats we can't convert, so the message can say which. */
const UNSUPPORTED: Record<string, string> = {
  "ac-3": "Dolby Digital (AC-3)",
  "ec-3": "Dolby Digital Plus (E-AC-3)",
  "ac-4": "Dolby AC-4",
  alac: "Apple Lossless",
  fLaC: "FLAC",
  lpcm: "PCM",
  sowt: "PCM",
  twos: "PCM",
};

/** The WebCodecs decoder settings for the track's sample entry. */
function decoderConfig(view: DataView, entry: Box): Omit<SoundTrack, "timescale" | "samples"> {
  // Audio sample entry: 8 bytes common to all entries, then version (QuickTime
  // files may use 1 or 2, which add fields), channels and sample rate.
  const version = view.getUint16(entry.body + 8);
  let channels = view.getUint16(entry.body + 16);
  let sampleRate = view.getUint32(entry.body + 24) >>> 16;
  if (version === 2) {
    sampleRate = Math.round(view.getFloat64(entry.body + 32));
    channels = view.getUint32(entry.body + 40);
  }
  const children: Box = {
    ...entry,
    body: entry.body + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0),
  };

  if (entry.type === "mp4a") {
    const wave = childBox(view, children, "wave"); // QuickTime wraps it
    const esds = childBox(view, children, "esds") ?? (wave && childBox(view, wave, "esds"));
    const es = esds && readEsds(view, esds);
    if (!es) throw new ConversionError(DAMAGED);
    const { objectType, config } = es;
    const base = { sampleRate, numberOfChannels: channels || 2 };
    if (objectType === 0x40 && config && config.length >= 2) {
      let profile = config[0] >> 3;
      if (profile === 31) profile = 32 + (((config[0] & 7) << 3) | (config[1] >> 5));
      return { label: "AAC", config: { ...base, codec: `mp4a.40.${profile}`, description: config } };
    }
    if (objectType >= 0x66 && objectType <= 0x68 && config) {
      return { label: "AAC", config: { ...base, codec: "mp4a.67", description: config } };
    }
    if (objectType === 0x69 || objectType === 0x6b) {
      return { label: "MP3", config: { ...base, codec: "mp3" } };
    }
    throw new ConversionError(
      "This video's sound is in a format that can't be converted here yet.",
    );
  }

  if (entry.type === "Opus") {
    const dOps = childBox(view, children, "dOps");
    if (!dOps) throw new ConversionError(DAMAGED);
    return {
      label: "Opus",
      config: {
        codec: "opus",
        sampleRate: 48_000, // Opus always decodes at 48 kHz
        numberOfChannels: view.getUint8(dOps.body + 1),
        description: opusHead(view, dOps),
      },
    };
  }

  if (entry.type === ".mp3" || entry.type === "mp3 ") {
    return { label: "MP3", config: { codec: "mp3", sampleRate, numberOfChannels: channels || 2 } };
  }

  const name = UNSUPPORTED[entry.type];
  throw new ConversionError(
    name
      ? `This video's sound is ${name}, which can't be converted here yet.`
      : "This video's sound is in a format that can't be converted here yet.",
  );
}

/**
 * The "esds" box's object type (which codec) and decoder-specific config
 * (for AAC, the AudioSpecificConfig the decoder needs).
 */
function readEsds(view: DataView, esds: Box) {
  let at = esds.body + 4; // version and flags
  const descriptor = () => {
    const tag = view.getUint8(at++);
    let size = 0;
    for (let i = 0; i < 4; i++) {
      const byte = view.getUint8(at++);
      size = (size << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) break;
    }
    return { tag, size, body: at };
  };

  let d = descriptor();
  if (d.tag === 0x03) {
    // ES descriptor: id, flags, then optional fields the flags announce.
    at += 2;
    const flags = view.getUint8(at++);
    if (flags & 0x80) at += 2;
    if (flags & 0x40) at += 1 + view.getUint8(at);
    if (flags & 0x20) at += 2;
    d = descriptor();
  }
  if (d.tag !== 0x04) return null;
  const objectType = view.getUint8(at);
  at += 13; // object type, stream type, buffer size and bitrates

  let config: Uint8Array | null = null;
  if (at < Math.min(d.body + d.size, esds.end)) {
    const info = descriptor();
    if (info.tag === 0x05 && info.body + info.size <= esds.end) {
      config = new Uint8Array(view.buffer, view.byteOffset + info.body, info.size).slice();
    }
  }
  return { objectType, config };
}

/** Rewrites MP4's "dOps" box as the OpusHead header decoders expect. */
function opusHead(view: DataView, dOps: Box): Uint8Array {
  const tail = dOps.end - (dOps.body + 11); // channel mapping table, if any
  const head = new DataView(new ArrayBuffer(19 + Math.max(0, tail)));
  "OpusHead".split("").forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
  head.setUint8(8, 1); // version
  head.setUint8(9, view.getUint8(dOps.body + 1)); // channels
  head.setUint16(10, view.getUint16(dOps.body + 2), true); // pre-skip
  head.setUint32(12, view.getUint32(dOps.body + 4), true); // input sample rate
  head.setInt16(16, view.getInt16(dOps.body + 8), true); // output gain
  head.setUint8(18, view.getUint8(dOps.body + 10)); // mapping family
  for (let i = 0; i < tail; i++) head.setUint8(19 + i, view.getUint8(dOps.body + 11 + i));
  return new Uint8Array(head.buffer);
}

function addSample(out: Samples, offset: number, size: number, duration: number) {
  if (out.offsets.length >= MAX_SAMPLES) throw new ConversionError(DAMAGED);
  out.offsets.push(offset);
  out.sizes.push(size);
  out.durations.push(duration);
}

/** Samples listed in the movie box's sample tables (empty if fragmented). */
function tableSamples(view: DataView, stbl: Box, out: Samples) {
  const stsz = childBox(view, stbl, "stsz");
  const stco = childBox(view, stbl, "stco") ?? childBox(view, stbl, "co64");
  const stsc = childBox(view, stbl, "stsc");
  const stts = childBox(view, stbl, "stts");
  if (!stsz || !stco || !stsc || !stts) return;
  const u32 = (at: number) => view.getUint32(at);

  // Sizes: one for all, or one each.
  const fixedSize = u32(stsz.body + 4);
  const count = u32(stsz.body + 8);
  if (count > MAX_SAMPLES) throw new ConversionError(DAMAGED);
  const sizeOf = (i: number) => fixedSize || u32(stsz.body + 12 + 4 * i);

  // Durations: runs of samples sharing one.
  const durations: number[] = [];
  const timeRuns = u32(stts.body + 4);
  for (let r = 0; r < timeRuns && durations.length < count; r++) {
    const runLength = u32(stts.body + 8 + 8 * r);
    const delta = u32(stts.body + 12 + 8 * r);
    for (let i = 0; i < runLength && durations.length < count; i++) durations.push(delta);
  }

  // Positions: samples are stored in chunks; "stco" says where each chunk
  // starts and "stsc" how many samples each holds, in runs of chunks.
  const wide = stco.type === "co64";
  const chunks = u32(stco.body + 4);
  const chunkOffset = (c: number) =>
    wide ? Number(view.getBigUint64(stco.body + 8 + 8 * c)) : u32(stco.body + 8 + 4 * c);
  const runs = u32(stsc.body + 4);
  let sample = 0;
  for (let r = 0; r < runs && sample < count; r++) {
    const at = stsc.body + 8 + 12 * r;
    const first = u32(at) - 1;
    const perChunk = u32(at + 4);
    const end = Math.min(chunks, r + 1 < runs ? u32(at + 12) - 1 : chunks);
    for (let c = first; c < end && sample < count; c++) {
      let offset = chunkOffset(c);
      for (let k = 0; k < perChunk && sample < count; k++, sample++) {
        const size = sizeOf(sample);
        addSample(out, offset, size, durations[sample] ?? durations.at(-1) ?? 0);
        offset += size;
      }
    }
  }
}

type Defaults = { duration: number; size: number };

/** The track's default sample duration and size, from "mvex/trex". */
function fragmentDefaults(view: DataView, moov: Box, id: number): Defaults {
  const mvex = childBox(view, moov, "mvex");
  if (mvex) {
    for (const trex of boxesIn(view, mvex.body, mvex.end)) {
      if (trex.type === "trex" && view.getUint32(trex.body + 4) === id) {
        return { duration: view.getUint32(trex.body + 12), size: view.getUint32(trex.body + 16) };
      }
    }
  }
  return { duration: 0, size: 0 };
}

/** Samples of track `id` in one fragment ("moof" box, loaded at `view`). */
function fragmentSamples(
  view: DataView,
  moofStart: number,
  id: number,
  defaults: Defaults,
  out: Samples,
) {
  const [moof] = boxesIn(view, 0, view.byteLength);
  if (!moof || moof.type !== "moof") throw new ConversionError(DAMAGED);
  const u32 = (at: number) => view.getUint32(at);

  for (const traf of boxesIn(view, moof.body, moof.end)) {
    if (traf.type !== "traf") continue;
    const tfhd = childBox(view, traf, "tfhd");
    if (!tfhd || u32(tfhd.body + 4) !== id) continue;

    // Track fragment header: optional fields, announced by its flags.
    const flags = u32(tfhd.body) & 0xffffff;
    let at = tfhd.body + 8;
    let base = moofStart;
    if (flags & 0x01) {
      base = Number(view.getBigUint64(at));
      at += 8;
    }
    if (flags & 0x02) at += 4; // sample description index
    let { duration: defaultDuration, size: defaultSize } = defaults;
    if (flags & 0x08) {
      defaultDuration = u32(at);
      at += 4;
    }
    if (flags & 0x10) defaultSize = u32(at);

    // Track runs: consecutive samples, each optionally with its own values.
    let position = base;
    for (const trun of boxesIn(view, traf.body, traf.end)) {
      if (trun.type !== "trun") continue;
      const runFlags = u32(trun.body) & 0xffffff;
      const count = u32(trun.body + 4);
      let p = trun.body + 8;
      if (runFlags & 0x01) {
        position = base + view.getInt32(p);
        p += 4;
      }
      if (runFlags & 0x04) p += 4; // first sample flags
      for (let i = 0; i < count; i++) {
        let duration = defaultDuration;
        let size = defaultSize;
        if (runFlags & 0x100) {
          duration = u32(p);
          p += 4;
        }
        if (runFlags & 0x200) {
          size = u32(p);
          p += 4;
        }
        if (runFlags & 0x400) p += 4; // sample flags
        if (runFlags & 0x800) p += 4; // composition time offset
        if (p > trun.end) throw new ConversionError(DAMAGED);
        addSample(out, position, size, duration);
        position += size;
      }
    }
  }
}
