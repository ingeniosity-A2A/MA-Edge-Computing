import base64, json, os, shutil, socket, subprocess, sys, tempfile, time, unittest
import http.client
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class Machine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.port = free_port()
        cls.env = dict(os.environ, FOUNDRY_ROOT=cls.tmp, PORT=str(cls.port),
                       BUDGET_BYTES="1000", GATE_COVERAGE="0.62",
                       WRITTEN_MODEL=str(Path(cls.tmp) / "model.json"))
        cls._start()

    @classmethod
    def _start(cls):
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / "server.py")], env=cls.env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                cls._req("GET", "/ledger")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def _req(cls, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=5)
        h = {"Content-Type": "application/json"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, data

    def j(self, method, path, obj=None, headers=None):
        s, d = self._req(method, path,
                         json.dumps(obj).encode() if obj is not None else None, headers)
        return s, json.loads(d) if d else {}

    def test_01_console_module_served(self):
        s, d = self._req("GET", "/ledger.js")
        self.assertEqual(s, 200)

    def test_02_root_served(self):
        s, _ = self._req("GET", "/")
        self.assertEqual(s, 200)

    def test_03_traversal_dotdot(self):
        s, _ = self._req("GET", "/../server.py")
        self.assertEqual(s, 404)

    def test_04_traversal_encoded(self):
        s, _ = self._req("GET", "/%2e%2e/server.py")
        self.assertEqual(s, 404)

    def test_05_traversal_deep(self):
        s, _ = self._req("GET", "/console/../../server.py")
        self.assertEqual(s, 404)

    def test_06_unsafe_emit_name(self):
        s, b = self.j("POST", "/emit", {"name": "../x", "bytes_b64": "", "verdict": "pass"})
        self.assertEqual(s, 400)

    def test_07_unsafe_ingest_name(self):
        s, _ = self._req("POST", "/ingest", b"x", {"X-Filename": "../x"})
        self.assertEqual(s, 400)

    def test_08_verdict_hold(self):
        s, b = self.j("POST", "/emit", {"name": "hold.bin",
                                       "bytes_b64": base64.b64encode(b"x").decode(),
                                       "verdict": "pending"})
        self.assertFalse(b["ok"])
        self.assertEqual(b["reason"], "verdict")

    def test_09_gate_below(self):
        s, b = self.j("POST", "/gate", {"seq": 1, "coverage": 0.1})
        self.assertFalse(b["released"])

    def test_10_gate_above(self):
        s, b = self.j("POST", "/gate", {"seq": 1, "coverage": 0.9})
        self.assertTrue(b["released"])

    def test_11_manifest_parity(self):
        rows = [{"id": "b1", "match": True}]
        s, b = self.j("POST", "/emit", {"name": "p.bin",
                                       "bytes_b64": base64.b64encode(b"y").decode(),
                                       "verdict": "pass", "rows": rows})
        self.assertTrue(b["ok"])
        self.assertEqual(b["manifest"]["parity"], rows)

    def test_12_budget_refusal(self):
        big = base64.b64encode(b"z" * 2000).decode()
        s, b = self.j("POST", "/emit", {"name": "big.bin", "bytes_b64": big, "verdict": "pass"})
        self.assertFalse(b["ok"])
        self.assertEqual(b["reason"], "budget")

    def test_13_budget_survives_restart(self):
        s, b = self.j("GET", "/ledger")
        used = b["meter"]["used"]
        self.proc.terminate()
        self.proc.wait()
        self._start()
        s, b2 = self.j("GET", "/ledger")
        self.assertEqual(b2["meter"]["used"], used)

    def test_14_score_503_without_model(self):
        s, _ = self.j("POST", "/score", {"question": "q", "options": ["a", "b"]})
        self.assertEqual(s, 503)

    @unittest.skipUnless(shutil.which("ava-written"), "ava-written binary not on PATH")
    def test_15_score_with_model(self):
        facts = Path(self.tmp) / "facts.txt"
        facts.write_text("FACT bird hollow => fly\nPAIR adaptation fly => hollow bones\n")
        model = Path(self.tmp) / "model.json"
        subprocess.run(["ava-written", "build", "--facts", str(facts), "--out", str(model)],
                       check=True)
        self.proc.terminate()
        self.proc.wait()
        self._start()
        s, b = self.j("POST", "/score",
                      {"question": "Which adaptation helps a bird fly?",
                       "options": ["larger feet", "bigger eyes", "longer beaks", "hollow bones"]})
        self.assertEqual(s, 200)
        self.assertEqual(b["best"], 3)

    def test_16_artifact_and_manifest_on_disk(self):
        root = Path(self.tmp)
        artifacts = root / "artifacts"
        names = sorted(p.name for p in artifacts.iterdir()) if artifacts.exists() else []
        self.assertIn("p.bin", names)
        self.assertIn("p.bin.manifest.json", names)
        manifest = json.loads((artifacts / "p.bin.manifest.json").read_text())
        self.assertEqual(manifest["name"], "p.bin")
        self.assertEqual(manifest["verdict"], "pass")


if __name__ == "__main__":
    unittest.main()
