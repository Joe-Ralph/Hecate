/**
 * How vectors are stored in `node_embedding.vec`.
 *
 * The column is declared BLOB, but vectors are written as base64 TEXT of
 * the little-endian Float32 bytes. Reason: the desktop adapter sends SQL
 * parameters to Rust as JSON, where a Uint8Array does not survive, and it
 * returns real BLOBs as arrays of numbers. A string round-trips unchanged
 * on both adapters (SQLite keeps a TEXT value in a BLOB column as TEXT),
 * at a cost of one third more bytes: 2,048 characters for 384 dimensions.
 * `decodeVector` still accepts bytes or number arrays, so rows written as
 * true BLOBs by any other tool remain readable.
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

function littleEndianBytes(v: Float32Array): Uint8Array {
  const bytes = new Uint8Array(v.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < v.length; i++) view.setFloat32(i * 4, v[i], true);
  return bytes;
}

function floatsFromBytes(bytes: ArrayLike<number>): Float32Array {
  const buf = Uint8Array.from(bytes);
  const view = new DataView(buf.buffer);
  const out = new Float32Array(Math.floor(buf.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

export function encodeVector(v: Float32Array): string {
  const bytes = littleEndianBytes(v);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

/** Returns null when the stored value cannot be a vector of `dim` numbers. */
export function decodeVector(stored: unknown, dim?: number): Float32Array | null {
  let v: Float32Array | null = null;
  if (typeof stored === 'string') {
    const clean = stored.replace(/=+$/, '');
    const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
    let bits = 0;
    let acc = 0;
    let o = 0;
    for (const ch of clean) {
      const val = B64_INDEX.get(ch);
      if (val === undefined) return null;
      acc = (acc << 6) | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes[o++] = (acc >> bits) & 0xff;
      }
    }
    v = floatsFromBytes(bytes);
  } else if (stored instanceof Uint8Array || Array.isArray(stored)) {
    v = floatsFromBytes(stored as ArrayLike<number>);
  } else if (stored instanceof ArrayBuffer) {
    v = floatsFromBytes(new Uint8Array(stored));
  }
  if (!v || v.length === 0 || (dim !== undefined && v.length !== dim)) return null;
  return v;
}

/** Short stable fingerprint of a text (two FNV-1a passes, 16 hex digits). */
export function textHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0;
    b = ((b << 13) | (b >>> 19)) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
