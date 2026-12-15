#!/usr/bin/env python3
"""End-to-end tests for the machine. Stdlib only.

    python3 -m unittest discover -s tests -v

The server is started in-process on an ephemeral port with a throwaway
FOUNDRY_ROOT, so the tests never touch the mounted volumes.
"""
import base64
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = tempfile.mkdtemp(prefix="foundry-test-")
os.environ["FOUNDRY_ROOT"] = ROOT
os.environ["BUDGET_BYTES"] = "20"
os.environ["GATE_COVERAGE"] = "0.62"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402
from http.server import ThreadingHTTPServer  # noqa: E402


class MachineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.H)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        shutil.rmtree(ROOT, ignore_errors=True)

    def setUp(self):
        # fresh ledger and counters for every test
        server._seq = 0
        server._used = 0
        if server.LEDGER_F.exists():
            server.LEDGER_F.unlink()
        for d in ("artifacts", "quarantine"):
            shutil.rmtree(Path(ROOT) / d, ignore_errors=True)

    # ---- helpers ----
    def call(self, method, path, data=None, headers=None):
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers=headers or {})

        def parse(body):
            try:
                return json.loads(body or b"{}")
            except ValueError:
                return body.decode("utf-8", "replace")

        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, parse(r.read())
        except urllib.error.HTTPError as e:
            return e.code, parse(e.read())

    def ingest(self, payload=b'{"a": 1}'):
        return self.call("POST", "/ingest", payload, {"X-Filename": "in.json"})[1]["seq"]

    def emit(self, name, verdict="pass", data=b"hello machine"):
        body = json.dumps({"name": name, "lane": "R", "seq": 1, "verdict": verdict,
                           "bytes_b64": base64.b64encode(data).decode()}).encode()
        return self.call("POST", "/emit", body, {"Content-Type": "application/json"})

    # ---- tests ----
    def test_console_is_served(self):
        status, _ = self.call("GET", "/")
        self.assertEqual(status, 200)

    def test_dotdot_is_not_a_path(self):
        status, _ = self.call("GET", "/../server.py")
        self.assertEqual(status, 404)

    def test_gate_releases_only_at_threshold(self):
        seq = self.ingest()
        _, low = self.call("POST", "/gate",
                           json.dumps({"seq": seq, "coverage": 0.30}).encode(),
                           {"Content-Type": "application/json"})
        self.assertFalse(low["released"])
        self.assertEqual(low["entry"]["verdict"], "quarantined")
        _, high = self.call("POST", "/gate",
                            json.dumps({"seq": seq, "coverage": 0.62}).encode(),
                            {"Content-Type": "application/json"})
        self.assertTrue(high["released"])
        self.assertEqual(high["entry"]["verdict"], "pass")

    def test_emit_writes_artifact_and_manifest(self):
        status, out = self.emit("ok.json")
        self.assertEqual(status, 200)
        self.assertTrue(out["ok"])
        self.assertEqual(out["meter"]["used"], 13)
        self.assertTrue((Path(ROOT) / "artifacts" / "ok.json").exists())
        manifest = json.loads((Path(ROOT) / "artifacts" / "ok.json.manifest.json").read_text())
        self.assertEqual(manifest["bytes"], 13)
        self.assertEqual(manifest["verdict"], "pass")

    def test_budget_refuses_second_emit(self):
        self.assertTrue(self.emit("a.json")[1]["ok"])
        _, out = self.emit("b.json")
        self.assertFalse(out["ok"])
        self.assertEqual(out["reason"], "budget")
        self.assertTrue((Path(ROOT) / "quarantine" / "b.json").exists())

    def test_verdict_holds_when_not_pass(self):
        _, out = self.emit("held.json", verdict="pending")
        self.assertFalse(out["ok"])
        self.assertEqual(out["reason"], "verdict")

    def test_artifact_name_must_be_a_leaf(self):
        status, out = self.emit("../escape.json")
        self.assertEqual(status, 400)
        self.assertEqual(out["reason"], "name")
        self.assertFalse((Path(ROOT).parent / "escape.json").exists())

    def test_budget_is_recovered_on_boot(self):
        self.emit("ok.json")
        used = server._used
        server._used = 0
        server.boot()
        self.assertEqual(server._used, used)


if __name__ == "__main__":
    unittest.main()
