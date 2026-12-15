// Content addressing for Lane R: normalise, canonicalise, digest.
// A repack may rename keys, add metadata and reorder objects; it may not
// change a value. A rename that collides with real content, or a metadata key
// excluded while it still held content, is a failure, not a merge.
import { canonical, digest } from "./determinism.js";

export function normalize(v, { rename = {}, exclude = new Set(), collisions = [] } = {}) {
  if (Array.isArray(v)) return v.map((x) => normalize(x, { rename, exclude, collisions }));
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (exclude.has(k)) continue;
      const ck = rename[k] ?? k;
      if (Object.prototype.hasOwnProperty.call(out, ck)) collisions.push(ck);
      out[ck] = normalize(val, { rename, exclude, collisions });
    }
    return out;
  }
  return v;
}

export function contentHash(obj, { rename = {}, exclude = [], collisions } = {}) {
  const ex = new Set(exclude);
  const c = collisions ?? [];
  return digest(canonical(normalize(obj, { rename, exclude: ex, collisions: c })));
}

export function parity(original, repacked, { rename = {}, meta = [] } = {}) {
  const collisions = [];
  const a = contentHash(original, { rename, exclude: meta, collisions });
  const b = contentHash(repacked, { exclude: meta });
  const metaClash = meta.filter(
    (k) => original && typeof original === "object" && !Array.isArray(original)
      && Object.prototype.hasOwnProperty.call(original, k));
  return {
    ok: a === b && collisions.length === 0 && metaClash.length === 0,
    original: a,
    repacked: b,
    collisions: [...new Set(collisions)],
    metaClash,
  };
}
