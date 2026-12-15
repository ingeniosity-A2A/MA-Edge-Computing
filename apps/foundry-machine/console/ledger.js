// The machine remembers. Append-only, replayable, subscribable.
export class Ledger {
  constructor(entries = []) {
    this.entries = [];
    this.seq = 0;
    this._subs = new Set();
    entries.forEach((e) => this.append(e));
  }

  append(entry = {}) {
    const seq = Number.isInteger(entry.seq) ? entry.seq : this.seq + 1;
    this.seq = Math.max(this.seq, seq);
    const e = {
      ...entry,
      seq,
      t: typeof entry.t === "number" ? entry.t : Date.now() / 1000,
      lane: entry.lane ?? "transport",
      verdict: entry.verdict ?? "pending",
      op: entry.op ?? "note",
    };
    this.entries.push(e);
    for (const fn of this._subs) {
      try { fn(e); } catch (_) { /* a subscriber never breaks the ledger */ }
    }
    return e;
  }

  on(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  replay() { return this.entries.slice(); }

  last(n = 1) { return this.entries.slice(-n); }
}
