// Lane R: repack presentation without touching content, then prove it.
// The proof is contentHash: it excludes exactly the metadata keys and
// canonicalises exactly the renamed keys. A renamed key leaking into the hash
// fails every repack; a content key excluded lets a lossy edit pass as
// lossless. Collisions and metadata clashes are failures, not merges.
const enc = new TextEncoder();

export class Refactor {
  constructor({ ledger, rubric } = {}) {
    this.ledger = ledger;
    this.rubric = rubric || {};
  }

  repackJSON(payload, { nameMap = {}, metaSet = {}, order = "reverse" } = {}) {
    const source = payload.text ?? new TextDecoder().decode(payload.bytes ?? new Uint8Array());
    const parsed = parseIntelligence(source);
    const meta = Object.keys(metaSet);
    const rename = (k) => nameMap[k] ?? k;

    const walk = (v) => {
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") {
        let entries = Object.entries(v).map(([k, val]) => [rename(k), walk(val)]);
        if (order === "reverse") entries.reverse();
        const out = {};
        for (const [k, val] of entries) out[k] = val;
        return out;
      }
      return v;
    };

    let repacked = walk(parsed);
    if (repacked && typeof repacked === "object" && !Array.isArray(repacked)) {
      repacked = { ...repacked, ...metaSet };
    }

    const text = JSON.stringify(repacked, null, 2);
    const bytes = enc.encode(text);
    const proof = parity(parsed, repacked, { rename: nameMap, meta });
    const rows = flatten(repacked);

    this.ledger?.append({
      op: "refactor",
      lane: "R",
      verdict: proof.ok ? "pass" : "fail",
      raw: `repack ${proof.ok ? "parity" : "PARITY FAIL"} · ${rows.length} rows · ${bytes.length} B`,
    });

    return {
      rows,
      text,
      bytes,
      sourceText: source,
      seq: payload.seq ?? 0,
      lane: "R",
      parity: proof.ok,
      proof,
    };
  }
}

function parseIntelligence(text) {
  try { return JSON.parse(text); } catch (_) { /* maybe JSONL */ }
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 1) {
    try { return lines.map((l) => JSON.parse(l)); } catch (_) { /* no */ }
  }
  throw new Error("payload is not JSON or JSONL");
}

export function flatten(obj, prefix = "", out = []) {
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.push({ path: prefix || "$", value: obj, type: obj === null ? "null" : typeof obj });
  }
  return out;
}

function normalize(v, { rename = {}, exclude = new Set(), collisions = [] } = {}) {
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

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

// 64-bit FNV-1a over the canonical form: synchronous, deterministic, and
// independent of key order. (SubtleCrypto is async and would leak into the UI.)
function digest(s) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822519) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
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
