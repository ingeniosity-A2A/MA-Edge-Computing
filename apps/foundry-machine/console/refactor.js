// Lane R: repack presentation without touching content, then prove it.
// The proof is contentHash: it excludes exactly the metadata keys and
// canonicalises exactly the renamed keys. A renamed key leaking into the hash
// fails every repack; a content key excluded lets a lossy edit pass as
// lossless. Collisions and metadata clashes are failures, not merges.
// The proof itself lives in content-hash.js so the server, tests and console
// can share one definition.
import { parity } from "./content-hash.js";
export { contentHash } from "./content-hash.js";
export { parity };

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
