// One seam. Components are iframes; the console owns the ledger + transport.
// HALCYON already speaks lab:pause/lab:play. Every instrument adopts the same
// protocol; each keeps its own state and reports verdicts up.
export class Bridge {
  constructor({ ledger, gate, transport, onEntry, container } = {}) {
    this.ledger = ledger;
    this.gate = gate;
    this.transport = transport;
    this.onEntry = onEntry;
    this.container =
      container ||
      document.getElementById("specHost") ||
      document.getElementById("spec-viewport");
    this.frames = new Map(); // name -> HTMLIFrameElement
    this.ready = new Set();
    this.active = null;
    this._onMsg = (e) => {
      if (e.origin !== location.origin) return; // same-origin only, like HALCYON
      const d = e.data;
      if (d && d.type === "verdict") this._verdict(d);
      if (d && d.type === "ready") this._handshake(e.source, d);
    };
    addEventListener("message", this._onMsg);
  }

  _time() {
    const t =
      typeof this.transport?.time === "function"
        ? this.transport.time()
        : this.transport?.time;
    return Number.isFinite(t) ? t : Date.now() / 1000;
  }

  mount(name, src, seed = this.ledger?.seq ?? 0) {
    const f = document.createElement("iframe");
    f.src = `${src}${src.includes("?") ? "&" : "?"}seed=${seed}`;
    f.dataset.name = name;
    f.title = name;
    f.loading = "lazy";
    f.hidden = true;
    f.addEventListener("load", () => {
      this.ready.add(name);
      this._post(name, name === this.active ? "lab:play" : "lab:pause");
    });
    this.container.appendChild(f);
    this.frames.set(name, f);
    return f;
  }

  // mode select -> swap the active component, pause the old one
  select(name) {
    if (this.active === name) return;
    if (this.active) this._post(this.active, "lab:pause");
    const f = this.frames.get(name);
    if (!f) return;
    for (const [n, el] of this.frames) el.hidden = n !== name;
    f.hidden = false;
    this.active = name;
    this._post(name, "lab:play");
    const e = this.ledger?.append({
      op: "viewport",
      t: this._time(),
      lane: "transport",
      verdict: "pass",
      raw: `viewport ${name}`,
      name,
    });
    if (e) this.onEntry?.(e);
  }

  _post(name, msg) {
    this.frames.get(name)?.contentWindow?.postMessage(msg, location.origin);
  }

  _handshake(source, d) {
    for (const [name, f] of this.frames) {
      if (f.contentWindow !== source) continue;
      this.ready.add(name);
      this._post(name, name === this.active ? "lab:play" : "lab:pause");
      return;
    }
  }

  // transport seek -> broadcast to the active component for replay
  seek(t) {
    this._post(this.active, { type: "seek", t });
  }

  // component verdict -> ledger entry, verdict pending until the gate releases it
  _verdict(d) {
    const released =
      d.disposition === "RELEASED" ||
      d.disposition === "pass" ||
      d.disposition === "clean";
    const t = Number.isFinite(d.t) ? d.t : Date.now() / 1000;
    const e = this.ledger.append({
      op: d.op ?? "verdict",
      t,
      lane: d.lane || "gate",
      verdict: "pending",
      raw: `${d.source ?? "component"} ${d.op ?? "verdict"} ${d.id ?? ""}`.trim(),
      source: d.source,
      id: d.id,
      evidence: d.evidence,
      disposition: d.disposition,
    });
    // RELEASED routes straight to the scratch gate; the rest hold as quarantined.
    if (released) this.gate?.arm?.(e, d);
    else this.ledger.verdict(e.seq, "quarantined", { reason: d.disposition });
    this.onEntry?.(e);
  }

  destroy() {
    removeEventListener("message", this._onMsg);
    if (this.active) this._post(this.active, "lab:pause");
  }
}
