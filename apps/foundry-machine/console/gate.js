// The gate's hand. Opaque layer eroded by pointer. Coverage is review percentage.
// Below threshold the artifact stays quarantined. Same removal primitive as sim.melt().
export class ScratchGate {
  constructor(canvas, { threshold = 0.62, onRelease, onCoverage, onArm } = {}) {
    // One gate per canvas: a new review replaces the old one instead of
    // stacking a second set of pointer listeners on the same element.
    if (canvas.__scratchGate) canvas.__scratchGate.destroy();
    canvas.__scratchGate = this;
    this.cv = canvas;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true });
    this.threshold = threshold;
    this.onRelease = onRelease;
    this.onCoverage = onCoverage;
    this.onArm = onArm;
    this.armed = null;
    this.released = false;
    this._down = false;
    this._samples = 0;
    this._ac = new AbortController();
    this.paint();
    this._bind();
  }

  destroy() {
    this._ac?.abort();
    if (this.cv.__scratchGate === this) delete this.cv.__scratchGate;
  }

  // Arm the plate for a pending payload or component verdict. Repaints the
  // opaque layer so every release must be earned by a fresh scratch.
  arm(entry, verdict = {}) {
    this.armed = { entry, verdict };
    this.paint();
    this.onCoverage?.(0);
    this.onArm?.(entry, verdict);
    return this.armed;
  }

  paint() {
    const { width: w, height: h } = this.cv;
    this.ctx.globalCompositeOperation = "source-over";
    const g = this.ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#2b303a"); g.addColorStop(1, "#13161b");
    this.ctx.fillStyle = g;
    this.ctx.fillRect(0, 0, w, h);
    this.released = false;
    this._samples = 0;
  }

  _erase(x, y) {
    const c = this.ctx;
    c.globalCompositeOperation = "destination-out";
    c.beginPath();
    c.arc(x, y, 22, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = "source-over";
    if (++this._samples % 6 === 0) this._measure();
  }

  _measure() {
    const { width: w, height: h } = this.cv;
    const d = this.ctx.getImageData(0, 0, w, h).data;
    let clear = 0, total = 0;
    for (let i = 3; i < d.length; i += 4 * 17) { total++; if (d[i] < 32) clear++; }
    const cov = clear / total;
    this.onCoverage?.(cov);
    if (!this.released && cov >= this.threshold) {
      this.released = true;
      this.onRelease?.(cov, this.armed);
    }
    return cov;
  }

  coverage() { return this._measure(); }

  _bind() {
    const { signal } = this._ac;
    const at = (e) => {
      const r = this.cv.getBoundingClientRect();
      return [(e.clientX - r.left) * (this.cv.width / r.width),
              (e.clientY - r.top) * (this.cv.height / r.height)];
    };
    this.cv.addEventListener("pointerdown", (e) => {
      this._down = true; this.cv.setPointerCapture(e.pointerId); this._erase(...at(e));
    }, { signal });
    this.cv.addEventListener("pointermove", (e) => { if (this._down) this._erase(...at(e)); }, { signal });
    ["pointerup", "pointercancel"].forEach(n =>
      this.cv.addEventListener(n, () => { this._down = false; this._measure(); }, { signal }));
  }
}
