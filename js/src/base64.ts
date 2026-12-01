/** Decodes a standard Base64 string into a Uint8Array without Node/DOM globals. */
export function decodeBase64(s: string): Uint8Array {
  const len = s.length;
  if (len === 0) return new Uint8Array(0);
  let pad = 0;
  if (s.charCodeAt(len - 1) === 61) pad++;
  if (len > 1 && s.charCodeAt(len - 2) === 61) pad++;
  const out = new Uint8Array(((len * 3) >>> 2) - pad);
  const val = (c: number): number => {
    if (c >= 65 && c <= 90) return c - 65;
    if (c >= 97 && c <= 122) return c - 71;
    if (c >= 48 && c <= 57) return c + 4;
    if (c === 43) return 62;
    if (c === 47) return 63;
    return 0;
  };
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const a = val(s.charCodeAt(i));
    const b0 = val(s.charCodeAt(i + 1));
    const c = val(s.charCodeAt(i + 2));
    const d = val(s.charCodeAt(i + 3));
    const tri = (a << 18) | (b0 << 12) | (c << 6) | d;
    out[o++] = (tri >>> 16) & 0xff;
    if (o < out.length) out[o++] = (tri >>> 8) & 0xff;
    if (o < out.length) out[o++] = tri & 0xff;
  }
  return out;
}
