// Lane R output: write to file through the container's mounted volume.
// The server owns the filesystem; this class only speaks to it and mirrors
// the meter it reports. Budget and verdict are enforced server-side.
export class Emit {
  constructor({ ledger, budgetBytes = 700e6, segments = 7 } = {}) {
    this.ledger = ledger;
    this.budgetBytes = budgetBytes;
    this.segments = segments;
    this.used = 0;
    this.grantDir = async () => {};
    this.writeRemote = async () => { throw new Error("no emit transport mounted"); };
  }

  meter(used = this.used) {
    return {
      used,
      budget: this.budgetBytes,
      ratio: used / this.budgetBytes,
      filled: Math.round((used / this.budgetBytes) * this.segments),
      segments: this.segments,
    };
  }

  async write(payload) {
    const res = await this.writeRemote(payload);
    if (res?.meter) this.used = res.meter.used;
    this.ledger?.append({
      op: res?.ok ? "emit" : "quarantine",
      lane: payload.lane ?? "R",
      verdict: res?.ok ? "pass" : "quarantined",
      raw: `${payload.name} · ${payload.bytes?.length ?? 0} B · ${res?.ok ? "written" : res?.reason ?? "held"}`,
    });
    return res;
  }
}
