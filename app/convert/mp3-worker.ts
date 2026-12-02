/**
 * Turns an MP4's sound into an MP3, off the main thread so the page stays
 * responsive. The browser's own decoder (WebCodecs) reads the sound a bit
 * at a time; lamejs encodes the MP3. Started by convert-audio.ts.
 */

import { Mp3Encoder } from "@breezystack/lamejs";
import { ConversionError } from "./formats";
import { readSoundTrack } from "./mp4";

export type ToWorker = { file: File };
export type FromWorker =
  | { type: "progress"; done: number } // share of the sound converted, 0–1
  | { type: "done"; blob: Blob }
  /** message is null for an unexpected error (logged in the worker). */
  | { type: "error"; message: string | null };

/** Bitrates for the MP3: good quality at a sensible file size. */
const KBPS_STEREO = 192;
const KBPS_MONO = 128;

/** Read up to this much of the file at a time. */
const READ_BYTES = 1024 * 1024;
/** Pieces waiting to be decoded before we stop and let the decoder catch up. */
const MAX_DECODE_QUEUE = 100;
/** Gather finished MP3 bytes into Blobs of about this size, which browsers can keep out of memory. */
const BLOB_PART_BYTES = 16 * 1024 * 1024;

const NO_WEBCODECS =
  "Your browser can't take the sound out of videos. Try a recent Chrome, Edge or Firefox.";
const CANT_DECODE =
  "We couldn't read this video's sound. The file may be damaged.";

function post(message: FromWorker) {
  self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  try {
    const blob = await toMp3(event.data.file, (done) => post({ type: "progress", done }));
    post({ type: "done", blob });
  } catch (err) {
    if (err instanceof ConversionError) {
      post({ type: "error", message: err.message });
    } else {
      console.error(err);
      post({ type: "error", message: null });
    }
  }
};

async function toMp3(file: File, onProgress: (done: number) => void): Promise<Blob> {
  if (typeof AudioDecoder === "undefined") throw new ConversionError(NO_WEBCODECS);
  const track = await readSoundTrack(file);
  const support = await AudioDecoder.isConfigSupported(track.config).catch(() => null);
  if (!support?.supported) {
    throw new ConversionError(
      `Your browser can't read this video's sound (${track.label}). Try a recent Chrome, Edge or Firefox.`,
    );
  }

  const mp3 = new Mp3Writer();
  // The decoder reports problems through callbacks; keep the first one.
  let failure: unknown = null;
  let signalFailure = () => {};
  const failed = new Promise<void>((resolve) => (signalFailure = resolve));
  const fail = (err: unknown) => {
    failure ??= err;
    signalFailure();
  };

  const decoder = new AudioDecoder({
    output(data) {
      try {
        if (!failure) mp3.add(data);
      } catch (err) {
        fail(err);
      } finally {
        data.close();
      }
    },
    error: fail,
  });

  try {
    decoder.configure(track.config);
    const { offsets, sizes, durations } = track.samples;
    const total = offsets.length;
    let time = 0; // in the track's timescale
    let reported = 0;

    for (let i = 0; i < total; ) {
      // Read a run of samples that sit next to each other in the file.
      const start = offsets[i];
      let end = i + 1;
      while (
        end < total &&
        offsets[end] === offsets[end - 1] + sizes[end - 1] &&
        offsets[end] + sizes[end] - start <= READ_BYTES
      ) {
        end++;
      }
      const length = offsets[end - 1] + sizes[end - 1] - start;
      const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
      if (bytes.length < length) throw new ConversionError(CANT_DECODE);

      for (; i < end; i++) {
        if (failure) break;
        if (sizes[i] > 0) {
          decoder.decode(
            new EncodedAudioChunk({
              type: "key",
              timestamp: Math.round((time * 1e6) / track.timescale),
              data: bytes.subarray(offsets[i] - start, offsets[i] - start + sizes[i]),
            }),
          );
        }
        time += durations[i];
        // Don't run far ahead of the decoder, or memory fills with
        // pieces waiting their turn.
        while (decoder.decodeQueueSize > MAX_DECODE_QUEUE && !failure) {
          await Promise.race([roomInQueue(decoder), failed]);
        }
      }
      if (failure) break;

      const done = i / total;
      if (done - reported >= 0.01) {
        reported = done;
        onProgress(done);
      }
    }

    if (!failure) await Promise.race([decoder.flush().catch(fail), failed]);
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }

  if (failure) {
    throw failure instanceof ConversionError ? failure : decodeFailure(failure);
  }
  return mp3.finish();
}

/** Resolves when the decoder takes a piece from its queue (or shortly after, if the event isn't supported). */
function roomInQueue(decoder: AudioDecoder) {
  return new Promise<void>((resolve) => {
    decoder.addEventListener("dequeue", () => resolve(), { once: true });
    setTimeout(resolve, 50);
  });
}

function decodeFailure(err: unknown) {
  console.error(err);
  return new ConversionError(CANT_DECODE);
}

/** Encodes decoded sound to MP3, collecting the result. */
class Mp3Writer {
  private encoder: Mp3Encoder | null = null;
  private channels: 1 | 2 = 2;
  private sampleRate = 0;
  private blobs: Blob[] = [];
  private pending: BlobPart[] = [];
  private pendingBytes = 0;

  add(data: AudioData) {
    if (!this.encoder) {
      this.channels = data.numberOfChannels === 1 ? 1 : 2;
      this.sampleRate = data.sampleRate;
      // Sample rates MP3 can't hold (e.g. 96 kHz) are resampled by lamejs.
      this.encoder = new Mp3Encoder(
        this.channels,
        this.sampleRate,
        this.channels === 1 ? KBPS_MONO : KBPS_STEREO,
      );
    } else if (data.sampleRate !== this.sampleRate) {
      throw new ConversionError(
        "This video's sound changes format partway through, which can't be converted here.",
      );
    }

    const frames = data.numberOfFrames;
    const planes: Float32Array[] = [];
    for (let ch = 0; ch < data.numberOfChannels; ch++) {
      const plane = new Float32Array(frames);
      data.copyTo(plane, { planeIndex: ch, format: "f32-planar" });
      planes.push(plane);
    }
    const [left, right] = mixDown(planes, this.channels).map(toInt16);
    this.write(this.encoder.encodeBuffer(left, right));
  }

  finish(): Blob {
    if (!this.encoder) throw new ConversionError(CANT_DECODE);
    this.write(this.encoder.flush());
    return new Blob([...this.blobs, ...this.pending], { type: "audio/mpeg" });
  }

  private write(bytes: Uint8Array) {
    if (bytes.length === 0) return;
    this.pending.push(bytes as Uint8Array<ArrayBuffer>);
    this.pendingBytes += bytes.length;
    if (this.pendingBytes >= BLOB_PART_BYTES) {
      this.blobs.push(new Blob(this.pending));
      this.pending = [];
      this.pendingBytes = 0;
    }
  }
}

/**
 * Fits the sound into one or two channels. Surround sound is folded into
 * stereo, assuming the usual order (front left, front right, centre, LFE,
 * then surrounds), with the low-frequency channel left out.
 */
function mixDown(planes: Float32Array[], channels: 1 | 2): Float32Array[] {
  if (planes.length === channels) return planes;
  const frames = planes[0].length;
  if (channels === 1) {
    const mono = new Float32Array(frames);
    for (const plane of planes) {
      for (let i = 0; i < frames; i++) mono[i] += plane[i] / planes.length;
    }
    return [mono];
  }
  if (planes.length === 1) return [planes[0], planes[0]];

  const [frontLeft, frontRight, centre] = planes;
  const surrounds = planes.slice(4);
  const k = Math.SQRT1_2;
  // Scale down so the sum of channels can't clip.
  const scale = 1 / (1 + k + k * Math.ceil(surrounds.length / 2));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let l = frontLeft[i] + k * centre[i];
    let r = frontRight[i] + k * centre[i];
    surrounds.forEach((s, j) => {
      if (j % 2 === 0) l += k * s[i];
      else r += k * s[i];
    });
    left[i] = l * scale;
    right[i] = r * scale;
  }
  return [left, right];
}

function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
