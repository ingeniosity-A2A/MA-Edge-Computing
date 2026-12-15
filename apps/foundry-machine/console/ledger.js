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

  // A verdict is the one mutable field: the gate records it on the entry.
  verdict(seq, verdict, extra = {}) {
    const e = this.entries.find((x) => x.seq === seq);
    if (!e) return null;
    e.verdict = verdict;
    if (extra && typeof extra === "object") Object.assign(e, extra);
    for (const fn of this._subs) {
      try { fn(e); } catch (_) { /* a subscriber never breaks the ledger */ }
    }
    return e;
  }

  filter(query = {}) {
    const keys = Object.keys(query);
    return this.entries.filter((e) => keys.every((k) => e[k] === query[k]));
  }

  replay() { return this.entries.slice(); }

  last(n = 1) { return this.entries.slice(-n); }
}
