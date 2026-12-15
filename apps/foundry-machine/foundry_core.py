#!/usr/bin/env python3
"""Shared doctrine primitives for the foundry machine. Stdlib only.

server.py carries the transport; this module carries the invariants the
transport is not allowed to invent: lane admission, verdict vocabulary,
content-hash parity, budget arithmetic and manifest identity.

The point of `content_hash` is that presentation is not content. A repack may
rename keys, add metadata and reorder objects without changing what the
artifact says. It may not change a value. If a hash excludes a key that was
real content, a lossy edit passes as lossless -- so exclusions are explicit,
renames are canonicalised, and key collisions are reported instead of merged.

Run `python3 foundry_core.py` for the parity self-test.
"""
import hashlib
import json

LANES = frozenset({"R", "C", "transport", "gate"})
VERDICTS = frozenset({"pending", "pass", "fail", "quarantined"})
REQUIRED = ("seq", "op", "t", "lane", "verdict")


def canonical(obj):
    """Order-insensitive, whitespace-free JSON. The hash input."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False, allow_nan=False)


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def _number(v):
    """Exact widening is not a change: 500 and 500.0 are the same quantity."""
    if isinstance(v, bool) or not isinstance(v, float):
        return v
    return int(v) if v.is_integer() else v


def normalize(v, *, exclude=(), rename=None, collisions=None):
    """Strip presentation from a JSON value.

    `rename` maps a presentation key to its canonical name, `exclude` drops
    metadata keys. A rename that lands on an existing key is a collision: the
    repack would silently merge two contents, so we record it.
    """
    rename = rename or {}
    if isinstance(v, dict):
        out = {}
        for k, val in v.items():
            if k in exclude:
                continue
            ck = rename.get(k, k)
            if ck in out and collisions is not None:
                collisions.append(ck)
            out[ck] = normalize(val, exclude=exclude, rename=rename,
                                collisions=collisions)
        return out
    if isinstance(v, list):
        return [normalize(x, exclude=exclude, rename=rename, collisions=collisions) for x in v]
    return _number(v)


def content_hash(obj, *, exclude=(), rename=None, collisions=None):
    """Hash what an artifact says, not how it is laid out."""
    return sha256_bytes(canonical(
        normalize(obj, exclude=exclude, rename=rename, collisions=collisions)).encode())


def parity(original, repacked, *, rename=None, meta=()):
    """Did a repack preserve content?

    Returns (ok, detail). `ok` is false on a value change *or* on a rename that
    collides with a key already carrying content -- the two ways a lossy edit
    can disguise itself as lossless.
    """
    rename = rename or {}
    meta = set(meta)
    collisions = []
    a = content_hash(original, rename=rename, exclude=meta, collisions=collisions)
    b = content_hash(repacked, exclude=meta)
    meta_clash = sorted(k for k in meta if isinstance(original, dict) and k in original)
    ok = a == b and not collisions and not meta_clash
    return ok, {"original": a, "repacked": b, "collisions": sorted(set(collisions)),
                "meta_clash": meta_clash}


def validate_entry(e):
    e = {k.strip(): (v.strip() if isinstance(v, str) else v) for k, v in e.items()}
    missing = [k for k in REQUIRED if k not in e]
    if missing:
        return None, f"missing {missing}"
    if e["lane"] not in LANES:
        return None, f"bad lane {e['lane']}"
    if e["verdict"] not in VERDICTS:
        return None, f"bad verdict {e['verdict']}"
    if isinstance(e["t"], bool) or not isinstance(e["t"], (int, float)):
        return None, "t not numeric"
    if isinstance(e["seq"], bool) or not isinstance(e["seq"], int):
        return None, "seq not int"
    return e, None


def meter(used, budget, segments=7):
    if budget <= 0:
        raise ValueError("budget must be positive")
    if used < 0:
        raise ValueError("used must be non-negative")
    ratio = used / budget
    return {"used": used, "budget": budget, "ratio": ratio,
            "filled": round(ratio * segments), "segments": segments}


# --------------------------------------------------------------------------
# self-test: the five parity cases the gate's correctness rests on
# --------------------------------------------------------------------------

def _selftest():
    checks = []

    original = {"§": {"title": "gate", "n": 500}, "kind": "intel", "tags": ["a", "b"]}
    rename = {"§": "section", "kind": "class"}
    meta = {"refactored"}

    # 1. a faithful repack passes
    repacked = {"section": {"title": "gate", "n": 500}, "class": "intel",
                "tags": ["a", "b"], "refactored": True}
    ok, d = parity(original, repacked, rename=rename, meta=meta)
    checks.append(("repack PASS", ok, d))

    # 2. a single-byte corruption fails and is quarantined
    corrupt = {"section": {"title": "gatf", "n": 500}, "class": "intel",
               "tags": ["a", "b"], "refactored": True}
    ok, d = parity(original, corrupt, rename=rename, meta=meta)
    checks.append(("corruption FAIL", not ok, d))

    # 3. exact widening (500 -> 500.0) is not a change
    widened = {"section": {"title": "gate", "n": 500.0}, "class": "intel",
               "tags": ["a", "b"], "refactored": True}
    ok, d = parity(original, widened, rename=rename, meta=meta)
    checks.append(("widening PASS", ok, d))

    # 4. an unknown lane is refused
    e, err = validate_entry({"seq": 1, "op": "x", "t": 0.0, "lane": "X", "verdict": "pass"})
    checks.append(("lane refusal", e is None and "lane" in err, err))

    # 5. a mixed-provenance patch passes when its renames are accounted for
    patch = {"section": {"title": "gate", "n": 500}, "class": "intel",
             "tags": ["a", "b"], "refactored": True, "source": "patch"}
    ok, d = parity(original, patch, rename=rename, meta=meta | {"source"})
    checks.append(("mixed patch PASS", ok, d))

    # 6. a rename that collides with real content fails (the leaky-hash trap)
    trap = {"section": "shadow", "§": {"title": "gate", "n": 500}}
    ok, d = parity(trap, {"section": {"title": "gate", "n": 500}}, rename={"§": "section"})
    checks.append(("collision FAIL", not ok, d))

    # 7. excluding a key that was content fails (the lossy-pass trap)
    lossy = {"payload": "real", "refactored": False}
    ok, d = parity(lossy, {"payload": "real", "refactored": True}, meta={"refactored"})
    checks.append(("meta-clash FAIL", not ok, d))

    # 8. budget arithmetic
    m = meter(500, 700)
    checks.append(("budget 500/700", m["filled"] == 5 and m["segments"] == 7, m))
    checks.append(("budget 750/700", meter(750, 700)["ratio"] > 1, "over"))

    bad = 0
    for label, ok, detail in checks:
        print(f"{'PASS' if ok else 'FAIL'}  {label:20s} {detail if not ok else ''}")
        bad += 0 if ok else 1
    print(f"\n{len(checks) - bad}/{len(checks)} checks passed")
    return bad == 0


if __name__ == "__main__":
    raise SystemExit(0 if _selftest() else 1)
