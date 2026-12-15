import { Ledger } from "./ledger.js";
import { Ingest } from "./ingest.js";
import { Refactor } from "./refactor.js";
import { Emit } from "./emit.js";
import { ScratchGate } from "./gate.js";
import { Bridge } from "./bridge.js";
import { mountTransport } from "./transport.js";

const API = location.origin;
const ledger = new Ledger();
// Read-only snapshot for same-origin instruments (the console owns the ledger).
window.__ledgerSnapshot = () => ledger.replay();
const emit = new Emit({ ledger, budgetBytes: 700e6, segments: 7 });
const refactor = new Refactor({ ledger, rubric: window.__rubric });
let transportTime = null;

// Uint8Array -> base64 without spreading a million arguments.
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

// OUTPUT: automatic to file, through the container's mounted volume
emit.grantDir = async () => {};                       // server owns the filesystem
emit.writeRemote = async (payload) => {
  const r = await fetch(`${API}/emit`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, bytes_b64: b64(payload.bytes) })
  });
  return r.json();
};

// THE GATE: one scratch plate for payload releases and component verdicts.
const gate = new ScratchGate(document.getElementById("gateCanvas"), {
  threshold: 0.62,
  onCoverage: (c) => window.renderCoverage(c),
  onArm: (_entry, verdict) => {
    if (verdict?.kind === "payload") return;
    const hint = document.getElementById("gateHint");
    if (hint) {
      hint.textContent =
        `pending ${verdict?.source ?? "component"} ${verdict?.op ?? "verdict"} ` +
        `${verdict?.id ?? ""} · scratch to pass`;
    }
  },
  onRelease: async (cov, armed) => {
    if (!armed) return;
    const { entry, verdict } = armed;
    if (verdict?.kind === "payload") {
      const { payload, r } = verdict;
      // Fail closed: a repack without a parity proof is reviewed, not released.
      if (!r.parity) { window.renderHold({ ok: false, reason: "parity" }); return; }
      await fetch(`${API}/gate`, { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seq: r.seq, coverage: cov }) });
      const out = await emit.writeRemote({
        name: payload.name.replace(/\.json$/, "") + ".refactored.json",
        bytes: r.bytes, lane: r.lane, seq: r.seq, rows: r.rows,
        parity: r.parity, verdict: "pass"
      });
      if (out.ok) window.renderFolder(out.meter, out.manifest);
      else window.renderHold(out);
      return;
    }
    // Component verdict: the scratch is the release.
    if (!entry) return;
    ledger.verdict(entry.seq, "pass", { coverage: cov });
    window.updateLogVerdict?.(entry, `${entry.raw ?? entry.op} · released by scratch`);
    const hint = document.getElementById("gateHint");
    if (hint) {
      hint.textContent =
        `released ${verdict?.source ?? "component"} verdict by scratch · ` +
        `coverage ${Math.round(cov * 100)}%`;
    }
  }
});
window.__pendingGate = gate;

// THE SEAM: mount every mode once, swap the active iframe, carry verdicts up.
const bridge = new Bridge({
  ledger,
  gate,
  transport: {
    time: () => transportTime ?? (ledger.last(1)[0]?.t ?? Date.now() / 1000)
  },
  onEntry: (e) => window.renderLogLine(e.raw ?? e.op, e)
});

const MODES = {
  snowflake: "./instruments/snowflake/index.html",
  "spatial-hash": "./instruments/spatial-hash/index.html",
  "spectral-line": "./instruments/spectral-line/index.html",
  "audio-player": "./instruments/audio-player/index.html",
  calendar: "./instruments/calendar/index.html",
  scanner: "./instruments/scanner/index.html"
};
for (const [name, src] of Object.entries(MODES)) bridge.mount(name, src);
const modeSelect = document.getElementById("modeSelect");
modeSelect?.addEventListener("change", () => {
  if (MODES[modeSelect.value]) bridge.select(modeSelect.value);
});
bridge.select("snowflake");

// INPUT 1: streaming — the container's SSE port
const ingest = new Ingest({
  ledger,
  onStatus: (s) => window.setConn?.(s),
  onLine: (raw, entry) => {
    window.renderLogLine(raw, entry);                 // text viewport
    window.__substrate?.tick(entry.t);                // snowflake sim.step on ledger time
    window.__hash?.pulse(entry.seq);                  // spatial hash cell highlight
  },
  onPayload: async (payload) => {
    const r = await refactor.repackJSON(payload, {
      nameMap: { "§": "section", kind: "class" },
      metaSet: { refactored: true }, order: "reverse"
    });
    // GATE: quarantined until the operator scratches through it
    gate.arm({ seq: r.seq }, { kind: "payload", payload, r });
    window.renderTiles(r.rows);
    window.renderPositions(payload.text, r.text);
    window.__pendingGate = gate;
  }
});

// INPUT 2: upload — drag-drop or file picker, straight to the container
ingest.dropZone(document.getElementById("player"), (on) =>
  document.getElementById("player").classList.toggle("drag", on));

document.getElementById("file").addEventListener("change", async (e) => {
  for (const f of e.target.files) {
    const buf = new Uint8Array(await f.arrayBuffer());
    const res = await fetch(`${API}/ingest`, {
      method: "POST", headers: { "X-Filename": f.name }, body: buf });
    const { seq, sha256 } = await res.json();
    ingest.onPayload({ name: f.name, bytes: buf,
      text: new TextDecoder().decode(buf), sha256, seq });
  }
  e.target.value = "";
});

// CLOCK: the sight-glass replaces the seek slider
mountTransport({
  gaugeEl: document.getElementById("oilSightGauge"),
  audioEl: window.audio, ledger,
  onTime: (t) => {
    transportTime = t;
    bridge.seek(t);
    window.__dial?.seekToTime(t);
  }
});

// the container's live stream
ingest.stream(`${API}/stream`, { mode: "sse" });

// ledger replay on boot — the machine remembers
fetch(`${API}/ledger`).then(r => r.json()).then(({ entries, meter }) => {
  entries.forEach(e => window.renderLogLine(e.raw ?? e.op, e));
  window.renderFolder(meter, null);
});
