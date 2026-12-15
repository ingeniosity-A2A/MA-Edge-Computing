#!/usr/bin/env python3
"""The machine's backend. Stdlib only. Serves the console, receives intelligence
(stream or upload), refactors, gates, emits to file. Fail-closed throughout."""
import json, os, base64, hashlib, threading, queue, time, mimetypes, subprocess
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(os.environ.get("FOUNDRY_ROOT", "/foundry"))
BUDGET = int(os.environ.get("BUDGET_BYTES", 700_000_000))
COVERAGE = float(os.environ.get("GATE_COVERAGE", 0.62))
PORT = int(os.environ.get("PORT", "8080"))
CONSOLE = Path(__file__).parent / "console"
LEDGER_F = ROOT / "ledger" / "master.jsonl"

_lock = threading.Lock()
_emit_lock = threading.Lock()   # budget check + reservation must be atomic
_seq = 0
_used = 0
_subs = []          # SSE subscribers
REQUIRED = {"seq", "op", "t", "lane", "verdict"}
LANES = {"R", "C", "transport", "gate"}
VERDICTS = {"pending", "pass", "fail", "quarantined"}


def sha(b): return hashlib.sha256(b).hexdigest()


def _trim(o):
    return {k.strip(): (v.strip() if isinstance(v, str) else v) for k, v in o.items()}


def _validate(e):
    e = _trim(e)
    missing = REQUIRED - e.keys()
    if missing: return None, f"missing {sorted(missing)}"
    if e["lane"] not in LANES: return None, f"bad lane {e['lane']}"
    if e["verdict"] not in VERDICTS: return None, f"bad verdict {e['verdict']}"
    if not isinstance(e["t"], (int, float)): return None, "t not numeric"
    return e, None


def append(op, t, lane="transport", **extra):
    """Append-only. Malformed entries are rejected, never silently repaired."""
    global _seq
    with _lock:
        e, err = _validate({"seq": _seq + 1, "op": op, "t": t,
                            "lane": lane, "verdict": "pending", **extra})
        if err: raise ValueError(err)
        _seq = e["seq"]
        LEDGER_F.parent.mkdir(parents=True, exist_ok=True)
        with LEDGER_F.open("a") as f:
            f.write(json.dumps(e, sort_keys=True) + "\n")
    for q in list(_subs):
        try: q.put_nowait(e)
        except Exception: pass
    return e


def verdict(seq, v, evidence=None):
    with _lock:
        lines = LEDGER_F.read_text().splitlines() if LEDGER_F.exists() else []
        out = []
        hit = None
        for ln in lines:
            e = json.loads(ln)
            if e["seq"] == seq:
                e["verdict"] = v
                if evidence is not None: e["evidence"] = evidence
                hit = e
            out.append(json.dumps(e, sort_keys=True))
        LEDGER_F.write_text("\n".join(out) + "\n")
    if hit:
        for q in list(_subs):
            try: q.put_nowait(hit)
            except Exception: pass
    return hit


def boot():
    """Replay ledger on start. Sequence and budget are recovered, not reset."""
    global _seq, _used
    if LEDGER_F.exists():
        for ln in LEDGER_F.read_text().splitlines():
            e, err = _validate(json.loads(ln))
            if err: continue
            _seq = max(_seq, e["seq"])
            if e["op"] == "emit" and e.get("verdict") == "pass":
                _used += int(e.get("bytes", 0))


def _safe_name(name):
    """An artifact name is a leaf, never a path. Reject traversal outright."""
    name = str(name)
    if name != Path(name).name or name in ("", ".", ".."):
        return None
    return name


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, code, body=b"", ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if body: self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, sort_keys=True).encode())

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,X-Filename")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        p = self.path.split("?")[0]

        # ---- OUTPUT: the ledger, replayable ----
        if p == "/ledger":
            rows = []
            if LEDGER_F.exists():
                for ln in LEDGER_F.read_text().splitlines():
                    e, err = _validate(json.loads(ln))
                    if not err: rows.append(e)
            return self._json(200, {"entries": rows, "seq": _seq,
                                    "meter": {"used": _used, "budget": BUDGET,
                                              "ratio": _used / BUDGET,
                                              "filled": round(_used / BUDGET * 7), "segments": 7}})

        # ---- INPUT: streaming. SSE. Every line is a ledger entry. ----
        if p == "/stream":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            q = queue.Queue(maxsize=1000)
            _subs.append(q)
            append("stream-open", time.time(), "transport", peer=self.client_address[0])
            try:
                while True:
                    try:
                        e = q.get(timeout=15)
                        self.wfile.write(f"data: {json.dumps(e)}\n\n".encode())
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
            except Exception:
                pass
            finally:
                if q in _subs: _subs.remove(q)
            return

        # ---- the console itself ----
        f = CONSOLE / ("index.html" if p == "/" else p.lstrip("/"))
        if f.is_file() and CONSOLE in f.resolve().parents or f == CONSOLE / "index.html":
            ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
            return self._send(200, f.read_bytes(), ctype)
        self._json(404, {"error": "not found"})

    def do_POST(self):
        global _used
        p = self.path.split("?")[0]
        n = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(n) if n else b""

        # ---- INPUT: upload. Raw bytes + X-Filename. No multipart ambiguity. ----
        if p == "/ingest":
            name = _safe_name(self.headers.get("X-Filename", "upload.bin"))
            if name is None:
                return self._json(400, {"error": "name"})
            digest = sha(raw)
            e = append("ingest", time.time(), "R",
                       name=name, bytes=len(raw), sha256=digest)
            (ROOT / "inbox").mkdir(parents=True, exist_ok=True)
            return self._json(200, {"seq": e["seq"], "sha256": digest,
                                    "name": name, "bytes": len(raw)})

        # ---- a line pushed from outside (agent, tail, hook) ----
        if p == "/line":
            body = json.loads(raw or b"{}")
            raw_line = str(body.get("raw", ""))
            sev = ("fail" if any(k in raw_line.lower() for k in
                                 ("error", "invariant failed", "failed"))
                   else "pending" if "warn" in raw_line.lower() else "pass")
            e = append("stream-line", time.time(), "transport", raw=raw_line, severity=sev)
            if sev == "fail": e = verdict(e["seq"], "fail", {"raw": raw_line}) or e
            return self._json(200, e)

        # ---- GATE: the scratch review. Coverage is the verdict. ----
        if p == "/gate":
            body = json.loads(raw or b"{}")
            seq = int(body.get("seq", 0))
            cov = float(body.get("coverage", 0))
            ok = cov >= COVERAGE
            e = verdict(seq, "pass" if ok else "quarantined",
                        {"coverage": cov, "threshold": COVERAGE})
            append("gate-review", time.time(), "gate",
                   target=seq, coverage=cov, threshold=COVERAGE, released=ok)
            return self._json(200, {"released": ok, "coverage": cov,
                                    "threshold": COVERAGE, "entry": e})

        # ---- SCORE: ask the written memory, if a model is mounted ----
        if p == "/score":
            model = os.environ.get("WRITTEN_MODEL", "")
            if not model or not Path(model).is_file():
                return self._json(503, {"error": "no written model"})
            b = json.loads(raw or b"{}")
            question = str(b.get("question", ""))
            options = b.get("options", [])
            if not isinstance(options, list):
                return self._json(400, {"error": "options must be a list"})
            exe = os.environ.get("AVA_WRITTEN_BIN", "ava-written")
            try:
                proc = subprocess.run(
                    [exe, "score", "--model", model, "--question", question,
                     "--options", ",".join(str(o) for o in options)],
                    capture_output=True, text=True, timeout=30)
            except FileNotFoundError:
                return self._json(503, {"error": "ava-written not installed"})
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "ava-written timed out"})
            if proc.returncode != 0:
                return self._json(500, {"error": (proc.stderr or "score failed").strip()})
            try:
                out = json.loads(proc.stdout)
            except ValueError:
                return self._json(500, {"error": "ava-written returned non-JSON"})
            return self._json(200, out)

        # ---- OUTPUT: automatic write to file. Budget + verdict gated. ----
        if p == "/emit":
            b = json.loads(raw or b"{}")
            data = base64.b64decode(b.get("bytes_b64", ""))
            name = _safe_name(b.get("name", "out.bin"))
            lane, seq = b.get("lane", "R"), int(b.get("seq", 0))
            v = b.get("verdict", "pending")

            if name is None:
                return self._json(400, {"ok": False, "reason": "name"})

            with _emit_lock:
                if v != "pass":
                    d = ROOT / "quarantine"; d.mkdir(parents=True, exist_ok=True)
                    (d / name).write_bytes(data)
                    e = append("quarantine", time.time(), "gate", name=name, target=seq, reason="verdict")
                    verdict(e["seq"], "quarantined", {"reason": "verdict"})
                    return self._json(200, {"ok": False, "reason": "verdict", "seq": e["seq"]})

                if _used + len(data) > BUDGET:
                    d = ROOT / "quarantine"; d.mkdir(parents=True, exist_ok=True)
                    (d / name).write_bytes(data)
                    e = append("quarantine", time.time(), "gate", name=name, target=seq,
                               reason="budget", need=_used + len(data), have=BUDGET)
                    verdict(e["seq"], "quarantined", {"reason": "budget"})
                    return self._json(200, {"ok": False, "reason": "budget", "seq": e["seq"]})

                digest = sha(data)
                manifest = {"artifact_id": digest[:16], "name": name, "lane": lane, "seq": seq,
                            "sha256": digest, "bytes": len(data),
                            "parity": b.get("parity", b.get("rows")),
                            "rows": len(b.get("rows") or []) if isinstance(b.get("rows"), list) else b.get("rows"),
                            "verdict": v, "emitted_at": time.time()}
                d = ROOT / "artifacts"; d.mkdir(parents=True, exist_ok=True)
                (d / name).write_bytes(data)
                (d / (name + ".manifest.json")).write_text(json.dumps(manifest, indent=1))
                _used += len(data)
                e = append("emit", time.time(), lane, name=name, sha256=digest,
                           bytes=len(data), target=seq)
                verdict(e["seq"], "pass", {"manifest": manifest["artifact_id"]})
            return self._json(200, {"ok": True, "manifest": manifest,
                                    "meter": {"used": _used, "budget": BUDGET,
                                              "ratio": _used / BUDGET,
                                              "filled": round(_used / BUDGET * 7), "segments": 7}})

        self._json(404, {"error": "not found"})

    def log_message(self, *a): pass


if __name__ == "__main__":
    boot()
    append("boot", time.time(), "transport", budget=BUDGET, coverage=COVERAGE)
    print(f"machine on :{PORT} — ledger seq {_seq}, {_used}/{BUDGET} bytes")
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
