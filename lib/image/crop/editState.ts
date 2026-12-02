/**
 * The editable state of a crop: how the picture is turned/flipped/tilted
 * and where the crop box is. `intent` is the box the person chose; `rect`
 * is that box after shrinking to fit the current tilt. Untilting gives
 * them their original box back.
 */
import { baseSize, fitRect, fits, flip, IDENTITY, largest, turn, type Rect, type Transform } from "./geometry";

export type EditState = { transform: Transform; intent: Rect; rect: Rect };

export function initialEdit(w: number, h: number): EditState {
  const rect = { x: 0, y: 0, w, h };
  return { transform: { ...IDENTITY }, intent: rect, rect };
}

export function withRect(s: EditState, rect: Rect): EditState {
  return { ...s, intent: rect, rect };
}

export function withAngle(s: EditState, angle: number, w: number, h: number): EditState {
  const transform = { ...s.transform, angle };
  const { bw, bh } = baseSize(w, h, transform);
  return { ...s, transform, rect: fitRect(s.intent, bw, bh, angle) };
}

/** Largest box of this shape (null = any shape), centred. */
export function withAspect(s: EditState, aspect: number | null, w: number, h: number): EditState {
  const { bw, bh } = baseSize(w, h, s.transform);
  const rect = aspect === null && !s.transform.angle ? { x: 0, y: 0, w: bw, h: bh } : largest(bw, bh, s.transform.angle, aspect);
  return { ...s, intent: rect, rect };
}

/**
 * A box of exactly w × h pixels, centred where the current box is (or in
 * the middle). If the picture is too small for that, the biggest box of
 * that shape is used instead, and the result is resized when saving.
 */
export function withExactSize(s: EditState, w: number, h: number, pw: number, ph: number): EditState {
  const { bw, bh } = baseSize(pw, ph, s.transform);
  const angle = s.transform.angle;
  for (const [cx, cy] of [
    [s.rect.x + s.rect.w / 2, s.rect.y + s.rect.h / 2],
    [bw / 2, bh / 2],
  ]) {
    const rect = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
    if (fits(rect, bw, bh, angle)) return withRect(s, rect);
  }
  return withRect(s, largest(bw, bh, angle, w / h));
}

export function turned(s: EditState, w: number, h: number, dir: 1 | -1): EditState {
  const { transform, rects } = turn(s.transform, [s.intent, s.rect], w, h, dir);
  return { transform, intent: rects[0], rect: rects[1] };
}

export function flipped(s: EditState, w: number, h: number, axis: "h" | "v"): EditState {
  const { transform, rects } = flip(s.transform, [s.intent, s.rect], w, h, axis);
  return { transform, intent: rects[0], rect: rects[1] };
}
