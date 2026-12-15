// Every input. Streaming (SSE) and upload (raw bytes + X-Filename).
export class Ingest {
  constructor({ ledger, onLine, onPayload, onStatus } = {}) {
    this.ledger = ledger;
    this._onLine = onLine;
    this._onPayload = onPayload;
    this._onStatus = onStatus;
    this._es = null;
  }

  // ---- INPUT 1: the container's live stream ----
  stream(url, { mode = "sse" } = {}) {
    if (mode !== "sse") throw new Error(`unsupported stream mode ${mode}`);
    this._es?.close();
    const es = new EventSource(url);
    this._es = es;
    es.onopen = () => this._onStatus?.("live");
    es.onerror = () => this._onStatus?.("reconnecting");
    es.onmessage = (m) => {
      let entry;
      try { entry = JSON.parse(m.data); }
      catch (_) { entry = { op: "raw", raw: m.data }; }
      this.ledger?.append(entry);
      this._onLine?.(entry.raw ?? entry.op ?? "", entry);
    };
    return es;
  }

  // ---- INPUT 2: upload ----
  async upload(file, base = location.origin) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = await fetch(`${base}/ingest`, {
      method: "POST",
      headers: { "X-Filename": file.name, "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    if (!res.ok) throw new Error(`ingest ${res.status}`);
    const { seq, sha256 } = await res.json();
    return this.onPayload({
      name: file.name,
      bytes,
      text: new TextDecoder().decode(bytes),
      sha256,
      seq,
    });
  }

  onPayload(payload) { return this._onPayload?.(payload); }

  dropZone(el, onDrag = () => {}) {
    if (!el) return;
    const over = (on) => (e) => { e.preventDefault(); onDrag(on); };
    el.addEventListener("dragover", over(true));
    el.addEventListener("dragenter", over(true));
    el.addEventListener("dragleave", over(false));
    el.addEventListener("drop", async (e) => {
      e.preventDefault();
      onDrag(false);
      for (const f of e.dataTransfer?.files ?? []) {
        try { await this.upload(f); } catch (err) { console.error(err); }
      }
    });
  }

  close() { this._es?.close(); this._es = null; }
}
