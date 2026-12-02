/**
 * Turns whatever the user typed into a safe output filename: no hidden or
 * control characters, none of Windows' reserved characters, no trailing
 * dots/spaces, always ending in `.${ext}`. Falls back to `fallback`.
 */
export function safeFileName(input: string, ext: string, fallback: string): string {
  let name = "";
  for (const ch of input) {
    const c = ch.codePointAt(0) ?? 0;
    const hidden =
      c <= 0x1f ||
      (c >= 0x7f && c <= 0x9f) ||
      c === 0x061c ||
      (c >= 0x200b && c <= 0x200f) ||
      (c >= 0x202a && c <= 0x202e) ||
      c === 0x2060 ||
      (c >= 0x2066 && c <= 0x2069) ||
      c === 0xfeff;
    if (hidden) continue;
    name += '<>:"/\\|?*'.includes(ch) ? "-" : ch;
  }
  const suffix = new RegExp(`\\.${ext.replace(/[^A-Za-z0-9]/g, "")}$`, "i");
  name = name.trim().replace(suffix, "").replace(/[\s.]+$/, "").slice(0, 200);
  return name ? `${name}.${ext}` : fallback;
}
