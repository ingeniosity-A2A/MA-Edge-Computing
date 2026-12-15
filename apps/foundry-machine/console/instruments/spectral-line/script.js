import { seeded } from "../../determinism.js";

(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (id) => document.getElementById(id);
  const DPR = () => Math.min(devicePixelRatio || 1, 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // State entropy comes from the seed the console bridge passes in; display
  // noise (sparklines, spectral grain) stays unseeded and never advances state.
  const SEED = (Number(new URLSearchParams(location.search).get("seed")) | 0) || 1;
  const rng = seeded(SEED);
  const rand = (a, b) => a + rng() * (b - a);
  const stateGauss = () => {
    let u = 0,
      v = 0;
    while (!u) u = rng();
    while (!v) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const gauss = () => {
    let u = 0,
      v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const fmtTime = (d) => d.toLocaleTimeString([], { hour12: false });

  /* ---------- domain: 316L stainless and its emission lines ---------- */
  const ELEMENTS = [
    {
      sym: "Fe",
      name: "Iron",
      z: 26,
      min: 62,
      max: 72,
      nominal: 66.4,
      sd: 0.7,
      bal: true
    },
    {
      sym: "Cr",
      name: "Chromium",
      z: 24,
      min: 16,
      max: 18,
      nominal: 17.2,
      sd: 0.42
    },
    {
      sym: "Ni",
      name: "Nickel",
      z: 28,
      min: 10,
      max: 14,
      nominal: 12.1,
      sd: 0.55
    },
    {
      sym: "Mo",
      name: "Molybdenum",
      z: 42,
      min: 2,
      max: 3,
      nominal: 2.45,
      sd: 0.17
    },
    {
      sym: "Mn",
      name: "Manganese",
      z: 25,
      min: 0,
      max: 2,
      nominal: 1.4,
      sd: 0.2
    },
    {
      sym: "Si",
      name: "Silicon",
      z: 14,
      min: 0,
      max: 0.75,
      nominal: 0.45,
      sd: 0.08
    }
  ];
  const LINES = [
    { el: "Si", nm: 288.2, k: 0.5, label: true },
    { el: "Cu", nm: 324.7, k: 0.12 },
    { el: "Ni", nm: 341.5, k: 0.55 },
    { el: "Ni", nm: 352.5, k: 0.62, label: true },
    { el: "Fe", nm: 358.1, k: 0.45 },
    { el: "Fe", nm: 371.9, k: 0.5 },
    { el: "Mo", nm: 379.8, k: 0.6 },
    { el: "Mo", nm: 386.4, k: 0.7, label: true },
    { el: "Mn", nm: 403.1, k: 0.55 },
    { el: "Fe", nm: 404.6, k: 0.9, label: true },
    { el: "Cr", nm: 425.4, k: 0.95, label: true },
    { el: "Cr", nm: 427.5, k: 0.8 },
    { el: "Fe", nm: 438.4, k: 0.75, label: true },
    { el: "Fe", nm: 495.7, k: 0.35 },
    { el: "Cr", nm: 520.8, k: 0.6, label: true }
  ];
  const NM0 = 240,
    NM1 = 540,
    N = 760;
  const nmAt = (i) => NM0 + ((NM1 - NM0) * i) / (N - 1);
  const byEl = Object.fromEntries(ELEMENTS.map((e) => [e.sym, e]));
  const outOfSpec = (e, v) => v < e.min || v > e.max;
  const label = (p) => "A-" + p.id;

  function synth(comp, noise = 1) {
    const y = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const nm = nmAt(i);
      let v =
        0.04 +
        0.03 * Math.sin(nm / 37) +
        0.05 * Math.exp(-((nm - 470) ** 2) / 9000);
      for (const L of LINES) {
        const share = byEl[L.el] ? comp[L.el] / byEl[L.el].nominal : 1;
        const d = nm - L.nm;
        v += L.k * share * Math.exp(-(d * d) / 1.2);
      }
      y[i] = v + gauss() * 0.007 * noise;
    }
    return y;
  }

  function spectral(nm, a = 1) {
    let r = 0,
      g = 0,
      b = 0;
    if (nm < 380) {
      r = 0.42;
      g = 0.2;
      b = 0.95;
    } else if (nm < 440) {
      r = -(nm - 440) / 60;
      b = 1;
    } else if (nm < 490) {
      g = (nm - 440) / 50;
      b = 1;
    } else if (nm < 510) {
      g = 1;
      b = -(nm - 510) / 20;
    } else if (nm < 580) {
      r = (nm - 510) / 70;
      g = 1;
    } else if (nm < 645) {
      r = 1;
      g = -(nm - 645) / 65;
    } else r = 1;
    const f = nm < 420 ? 0.6 + 0.4 * clamp((nm - 360) / 60, 0, 1) : 1;
    const c = (v) => Math.round(255 * Math.pow(clamp(v * f, 0, 1), 0.8));
    return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
  }

  /* ---------- state ---------- */
  const nominal = Object.fromEntries(ELEMENTS.map((e) => [e.sym, e.nominal]));
  const reference = synth(nominal, 0);
  const YMAX = Math.max(...reference) * 1.25;
  let target = synth(nominal),
    shown = Float32Array.from(target);
  let paused = false,
    replayId = null,
    current = null;
  let partNo = 20930,
    parts = 0,
    passes = 0;
  const belt$ = []; // parts on the belt; index 0 is furthest downstream

  function makePart() {
    partNo += 1;
    const comp = {};
    ELEMENTS.forEach((e) => {
      comp[e.sym] = Math.max(0.02, e.nominal + stateGauss() * e.sd);
    });
    if (rng() < 0.1) {
      const e = ELEMENTS[1 + Math.floor(rng() * 3)];
      comp[e.sym] = e.min - rand(0.1, 0.35) * (e.max - e.min);
    }
    const ok = !ELEMENTS.some((e) => outOfSpec(e, comp[e.sym]));
    const flaw =
      ok && rng() > 0.3
        ? null
        : { x: rand(1.5, 6.5), y: rand(1, 4), r: rand(0.8, 1.6) };
    return {
      id: partNo,
      comp,
      ok,
      flaw,
      inspected: false,
      cells: new Float32Array(40).fill(-1)
    };
  }

  /* ---------- spectrum ---------- */
  const spec = $("spec"),
    sctx = spec.getContext("2d"),
    plot = $("plot"),
    readout = $("readout");
  const bars = $("bars"),
    bctx = bars.getContext("2d");
  let sw = 0,
    sh = 0,
    bw = 0,
    bh = 0,
    hoverX = null;
  const TOP = 40;
  const sx = (nm) => ((nm - NM0) / (NM1 - NM0)) * sw;
  const sy = (v) => TOP + (1 - v / YMAX) * (sh - TOP - 6);

  function drawSpectrum() {
    const c = sctx;
    c.clearRect(0, 0, sw, sh);
    c.strokeStyle = "#3a3c41";
    c.lineWidth = 1;
    c.setLineDash([3, 4]);
    c.beginPath();
    for (let i = 0; i < N; i += 2) {
      const x = sx(nmAt(i)),
        y = sy(reference[i]);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    c.setLineDash([]);
    const grad = c.createLinearGradient(0, 0, sw, 0);
    for (let nm = NM0; nm <= NM1; nm += 15)
      grad.addColorStop((nm - NM0) / (NM1 - NM0), spectral(nm));
    const path = new Path2D();
    for (let i = 0; i < N; i++) {
      const x = sx(nmAt(i)),
        y = sy(shown[i]);
      i ? path.lineTo(x, y) : path.moveTo(x, y);
    }
    const area = new Path2D(path);
    area.lineTo(sw, sy(0));
    area.lineTo(0, sy(0));
    area.closePath();
    c.save();
    c.globalAlpha = 0.1;
    c.fillStyle = grad;
    c.fill(area);
    c.restore();
    c.save();
    c.globalCompositeOperation = "lighter";
    c.shadowBlur = 14;
    c.shadowColor = "rgba(160,170,255,.5)";
    c.strokeStyle = grad;
    c.lineWidth = 1.6;
    c.stroke(path);
    c.restore();
    // element names on leader lines, nudged apart so they never collide
    c.font = "500 13px Saira, sans-serif";
    c.textAlign = "center";
    let lastX = -99;
    LINES.filter((L) => L.label).forEach((L) => {
      const i = Math.round(((L.nm - NM0) / (NM1 - NM0)) * (N - 1));
      const x = sx(L.nm),
        y = sy(shown[i]);
      const lx = Math.max(x, lastX + 30);
      lastX = lx;
      c.strokeStyle = "#34363a";
      c.beginPath();
      c.moveTo(x, y - 6);
      c.lineTo(x, 30);
      c.lineTo(lx, 22);
      c.stroke();
      c.fillStyle = tileBy[L.el]?.li.classList.contains("out")
        ? "#ff5468"
        : "#d7d6d2";
      c.fillText(L.el, lx, 16);
    });
    if (hoverX != null && hoverX >= 0 && hoverX <= sw) {
      const i = clamp(Math.round((hoverX / sw) * (N - 1)), 0, N - 1),
        x = Math.round(sx(nmAt(i))) + 0.5,
        y = sy(shown[i]);
      c.strokeStyle = "#ffffff55";
      c.beginPath();
      c.moveTo(x, TOP);
      c.lineTo(x, sh);
      c.stroke();
      c.fillStyle = spectral(nmAt(i));
      c.beginPath();
      c.arc(x, y, 4, 0, Math.PI * 2);
      c.fill();
      const nm = nmAt(i);
      const near = LINES.reduce(
        (b, L) => (Math.abs(L.nm - nm) < Math.abs(b.nm - nm) ? L : b),
        LINES[0]
      );
      readout.innerHTML = `<b>${
        Math.abs(near.nm - nm) < 2.2
          ? `${near.el} I, ${near.nm.toFixed(1)} nm`
          : `${nm.toFixed(1)} nm`
      }</b><span>intensity ${shown[i].toFixed(3)}, ${(
        (shown[i] / Math.max(reference[i], 0.01) - 1) *
        100
      ).toFixed(1)}% vs spec</span>`;
      readout.style.left =
        (x + readout.offsetWidth + 16 > sw
          ? x - readout.offsetWidth - 12
          : x + 2) + "px";
      readout.style.top = TOP + "px";
    }
  }

  // the same reading as a spectrograph would show it: bright lines on black
  function drawBarcode() {
    const c = bctx;
    c.clearRect(0, 0, bw, bh);
    const h = bh - 16;
    for (let x = 0; x < bw; x++) {
      const i = Math.round((x / bw) * (N - 1)),
        v = clamp(shown[i] / (YMAX * 0.78), 0, 1);
      c.fillStyle = spectral(nmAt(i), Math.pow(v, 1.6));
      c.fillRect(x, 0, 1, h);
    }
    c.fillStyle = "#55575d";
    c.font = "11px Saira, sans-serif";
    c.textAlign = "center";
    for (let nm = 260; nm <= 520; nm += 40)
      c.fillText(nm + " nm", ((nm - NM0) / (NM1 - NM0)) * bw, bh - 2);
  }

  plot.addEventListener("pointermove", (e) => {
    hoverX = e.clientX - plot.getBoundingClientRect().left;
    readout.classList.add("show");
  });
  plot.addEventListener("pointerleave", () => {
    hoverX = null;
    readout.classList.remove("show");
  });

  /* ---------- element tiles ---------- */
  const tiles = $("tiles");
  const tileRefs = ELEMENTS.map((e) => {
    const span = e.bal ? e.max * 1.15 : e.max * 1.35;
    const li = document.createElement("li");
    li.className = "tile";
    li.id = "tile-" + e.sym;
    li.innerHTML = `<span class="z">${e.z}</span><span class="range">${
      e.bal ? "balance" : `${e.min}–${e.max}%`
    }</span>
      <div class="sym">${e.sym}</div><div class="name">${
      e.name
    }</div><div class="val">0.00%</div>
      <div class="meter"><s style="left:${(e.min / span) * 100}%;width:${
      ((e.max - e.min) / span) * 100
    }%"></s><i></i></div>`;
    tiles.appendChild(li);
    return {
      e,
      li,
      span,
      val: li.querySelector(".val"),
      mark: li.querySelector(".meter i"),
      shown: e.nominal,
      target: e.nominal
    };
  });
  const tileBy = Object.fromEntries(tileRefs.map((t) => [t.e.sym, t]));
  function showComposition(p) {
    tileRefs.forEach((t) => {
      const v = p.comp[t.e.sym];
      t.target = v;
      t.li.classList.toggle("out", outOfSpec(t.e, v));
      t.mark.style.left = clamp((v / t.span) * 100, 0, 100) + "%";
    });
  }

  /* ---------- laser readouts ---------- */
  const METRICS = [
    { label: "Pulse energy", unit: "mJ", base: 48.2, sd: 0.3, dp: 1 },
    { label: "Repetition", unit: "Hz", base: 20, sd: 0.02, dp: 2 },
    { label: "Crystal temp.", unit: "°C", base: 31.4, sd: 0.05, dp: 1 },
    { label: "Beam quality", unit: "M²", base: 1.12, sd: 0.01, dp: 2 }
  ];
  const laser = $("laser");
  METRICS.forEach((m) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${m.label}</span><b class="x"><span class="v">0</span><small>${m.unit}</small></b><canvas></canvas>`;
    laser.appendChild(li);
    m.v = li.querySelector(".v");
    m.canvas = li.querySelector("canvas");
    m.ctx = m.canvas.getContext("2d");
    m.series = Array.from({ length: 48 }, () => m.base + gauss() * m.sd);
    m.value = m.shown = m.base;
  });
  function drawSpark(m) {
    const c = m.ctx,
      w = m.canvas.clientWidth,
      h = m.canvas.clientHeight;
    c.clearRect(0, 0, w, h);
    const min = Math.min(...m.series),
      max = Math.max(...m.series),
      span = max - min || 1;
    c.beginPath();
    m.series.forEach((v, i) => {
      const x = (i / (m.series.length - 1)) * w,
        y = h - 2 - ((v - min) / span) * (h - 4);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    });
    c.strokeStyle = "#6d6f75";
    c.lineWidth = 1;
    c.stroke();
  }

  /* ---------- the production line: parts travel right to left under the laser ---------- */
  const belt = $("belt"),
    lctx = belt.getContext("2d"),
    hits = $("hits"),
    tip = $("tip");
  let lw = 0,
    lh = 0;
  const PITCH = 150,
    MOVE = 0.55,
    DWELL = 0.95;
  let phase = "dwell",
    phaseT = 0,
    slide = 0,
    flash = 0,
    scanStep = 0;
  for (let i = 0; i < 17; i++) belt$.push(makePart());
  const LASER_AT = 8;

  function markInspected(p, at) {
    p.inspected = true;
    p.at = at;
    parts += 1;
    if (p.ok) passes += 1;
    p.spectrum = synth(p.comp);
    // report the verdict up the seam; the console owns the ledger and gate
    if (window.parent !== window && visible)
      parent.postMessage(
        {
          type: "verdict",
          op: "inspect",
          t: at.getTime() / 1000,
          lane: "R",
          source: "halcyon",
          id: label(p),
          evidence: ELEMENTS.filter((e) => outOfSpec(e, p.comp[e.sym])).map(
            (e) => `${e.sym} ${p.comp[e.sym] < e.min ? "low" : "high"}`
          ),
          disposition: p.ok ? "RELEASED" : "SEALED"
        },
        location.origin
      );
  }
  function inspect(p) {
    if (p.inspected) return;
    markInspected(p, new Date());
    current = p;
    if (replayId == null) show(p);
    flash = 1;
    scanStep = 0;
  }
  function show(p) {
    target = p.spectrum;
    showComposition(p);
    $("part").textContent = label(p);
    const bad = ELEMENTS.filter((e) => outOfSpec(e, p.comp[e.sym])).map(
      (e) => `${e.sym} ${p.comp[e.sym] < e.min ? "low" : "high"}`
    );
    const v = $("verdict");
    v.textContent = p.ok ? "Pass" : `Fail, ${bad.join(", ")}`;
    v.className = "verdict " + (p.ok ? "pass" : "fail");
    $("meta").textContent = "Inspected " + fmtTime(p.at);
  }
  function replay(id) {
    const p = belt$.find((q) => q.id === id && q.inspected);
    if (!p) return;
    replayId = id;
    show(p);
    $("replay").classList.add("show");
  }
  $("live").addEventListener("click", () => {
    replayId = null;
    $("replay").classList.remove("show");
    if (current) show(current);
  });

  function cellScore(p, i) {
    const x = i % 8,
      y = Math.floor(i / 8),
      base = 0.08 + rng() * 0.12;
    if (!p.flaw) return base;
    const d = Math.hypot(x - p.flaw.x, (y - p.flaw.y) * 1.2);
    return clamp(base + Math.max(0, 1 - d / (p.flaw.r * 2)) * 0.9, 0, 1);
  }
  function heat(v) {
    if (v < 0) return "#141518";
    const stops = [
      [0, [32, 44, 52]],
      [0.4, [46, 120, 110]],
      [0.7, [255, 170, 70]],
      [1, [255, 59, 122]]
    ];
    for (let i = 1; i < stops.length; i++)
      if (v <= stops[i][0]) {
        const [a, ca] = stops[i - 1],
          [b, cb] = stops[i],
          t = (v - a) / (b - a);
        return `rgb(${ca
          .map((c, k) => Math.round(lerp(c, cb[k], t)))
          .join(",")})`;
      }
    return "rgb(255,59,122)";
  }

  function stepLine(dt) {
    if (paused) return;
    phaseT += dt;
    if (phase === "dwell") {
      const p = belt$[LASER_AT];
      if (phaseT > 0.1) inspect(p);
      const goal = Math.floor(clamp((phaseT - 0.1) / (DWELL - 0.2), 0, 1) * 40);
      while (scanStep < goal) {
        p.cells[scanStep] = cellScore(p, scanStep);
        scanStep++;
      }
      if (phaseT >= DWELL) {
        phase = "move";
        phaseT = 0;
      }
    } else {
      slide = clamp(phaseT / MOVE, 0, 1);
      if (phaseT >= MOVE) {
        belt$.shift();
        belt$.push(makePart());
        slide = 0;
        phase = "dwell";
        phaseT = 0;
      }
    }
  }

  const hitButtons = new Map();
  function hitFor(p) {
    let b = hitButtons.get(p.id);
    if (b) return b;
    b = document.createElement("button");
    b.type = "button";
    b.setAttribute(
      "aria-label",
      `Part ${label(p)}, ${p.ok ? "pass" : "fail"}. Replay its reading`
    );
    b.onclick = () => replay(p.id);
    b.onpointerenter = () => {
      tip.textContent = `${label(p)}   Cr ${p.comp.Cr.toFixed(
        1
      )}%   Ni ${p.comp.Ni.toFixed(1)}%   Mo ${p.comp.Mo.toFixed(2)}%`;
      tip.style.left = b.tipAt[0] + "px";
      tip.style.top = b.tipAt[1] + "px";
      tip.classList.add("show");
    };
    b.onpointerleave = () => tip.classList.remove("show");
    hits.appendChild(b);
    hitButtons.set(p.id, b);
    return b;
  }

  function rr(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
  }
  const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

  function drawLine() {
    const c = lctx;
    c.clearRect(0, 0, lw, lh);
    const mid = lw / 2,
      beltY = lh - 86;
    const off = easeIO(slide) * PITCH;
    // belt: a rail and treads that move with the parts
    c.fillStyle = "#1c1d20";
    c.fillRect(0, beltY + 36, lw, 1);
    c.fillStyle = "#26272b";
    const t0 = off % 24;
    for (let x = -24 + (24 - t0); x < lw + 24; x += 24)
      c.fillRect(Math.round(lw - x), beltY + 40, 10, 2);
    // laser head
    c.fillStyle = "#16171a";
    rr(c, mid - 30, 40, 60, 24, 4);
    c.fill();
    c.strokeStyle = "#34363a";
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = "#6d6f75";
    c.font = "11px Saira, sans-serif";
    c.textAlign = "center";
    c.fillText("1064 nm", mid, 56);
    const firing = phase === "dwell" && phaseT > 0.1 && !paused;
    if (firing) {
      const fl = 0.6 + 0.4 * Math.sin(performance.now() / 22);
      const g = c.createLinearGradient(0, 64, 0, beltY);
      g.addColorStop(0, `rgba(255,59,122,${0.12 * fl})`);
      g.addColorStop(1, `rgba(255,59,122,${0.95 * fl})`);
      c.fillStyle = g;
      c.fillRect(mid - 1.5, 64, 3, beltY - 60);
    }
    const onBelt = new Set();
    belt$.forEach((p, i) => {
      // index 0 is furthest left (already inspected), the laser sits at LASER_AT
      const x = mid + (i - LASER_AT) * PITCH - off;
      if (x < -80 || x > lw + 80) return;
      const w = 96,
        h = 56,
        px = x - w / 2,
        py = beltY - h / 2 + 6;
      c.fillStyle = p.inspected ? "#141518" : "#0f1012";
      rr(c, px, py, w, h, 6);
      c.fill();
      c.strokeStyle = p.inspected ? (p.ok ? "#2c5a46" : "#6a2633") : "#232427";
      c.stroke();
      const cw = (w - 16) / 8,
        ch = (h - 14) / 5;
      for (let k = 0; k < 40; k++) {
        c.fillStyle = heat(p.cells[k]);
        c.fillRect(
          px + 8 + (k % 8) * cw + 0.5,
          py + 7 + Math.floor(k / 8) * ch + 0.5,
          cw - 1.5,
          ch - 1.5
        );
      }
      if (i === LASER_AT && firing) {
        const k = Math.min(scanStep, 39),
          gx = px + 8 + (k % 8) * cw + cw / 2,
          gy = py + 7 + Math.floor(k / 8) * ch + ch / 2;
        const g = c.createRadialGradient(gx, gy, 0, gx, gy, 22);
        g.addColorStop(0, "rgba(255,210,235,.95)");
        g.addColorStop(0.3, "rgba(255,59,122,.6)");
        g.addColorStop(1, "rgba(255,59,122,0)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(gx, gy, 22, 0, Math.PI * 2);
        c.fill();
      }
      c.textAlign = "center";
      c.font = "12px Saira, sans-serif";
      c.fillStyle = p.inspected ? "#8a8c92" : "#45474c";
      c.fillText(label(p), x, py + h + 18);
      if (p.inspected) {
        c.fillStyle = p.ok ? "#5ee6a8" : "#ff5468";
        c.fillText(p.ok ? "pass" : "fail", x, py + h + 33);
        const b = hitFor(p);
        onBelt.add(p.id);
        Object.assign(b.style, {
          left: px + "px",
          top: py + "px",
          width: w + "px",
          height: h + 40 + "px"
        });
        b.toggleAttribute("aria-current", replayId === p.id);
        b.tipAt = [x, py - 8];
      }
    });
    for (const [id, b] of hitButtons)
      if (!onBelt.has(id)) {
        b.remove();
        hitButtons.delete(id);
      }
    if (flash > 0) {
      const g = c.createRadialGradient(
        mid,
        beltY,
        0,
        mid,
        beltY,
        120 * flash + 20
      );
      g.addColorStop(0, `rgba(255,255,255,${0.5 * flash})`);
      g.addColorStop(0.25, `rgba(190,170,255,${0.25 * flash})`);
      g.addColorStop(1, "rgba(120,120,255,0)");
      c.fillStyle = g;
      c.fillRect(mid - 160, beltY - 160, 320, 320);
    }
  }

  /* ---------- totals ---------- */
  const tot = { parts: 0, ppm: 0, pass: 0 };
  function totals(dt) {
    const goal = {
      parts: 18240 + parts,
      ppm: 60 / (MOVE + DWELL),
      pass: ((17656 + passes) / (18240 + parts)) * 100
    };
    for (const k in tot)
      tot[k] = reduce.matches
        ? goal[k]
        : lerp(tot[k], goal[k], 1 - Math.pow(0.003, dt));
    $("t-parts").textContent = Math.round(tot.parts).toLocaleString("en-US");
    $("t-ppm").textContent = tot.ppm.toFixed(0);
    $("t-pass").textContent = tot.pass.toFixed(1) + "%";
  }

  /* ---------- loop ---------- */
  let last = 0,
    metricT = 0;
  function frame(now) {
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
    last = now;
    stepLine(dt);
    flash = Math.max(0, flash - dt * 3);
    if (!paused && (metricT -= dt) <= 0) {
      metricT = 0.3;
      METRICS.forEach((m) => {
        m.value =
          m.base +
          gauss() * m.sd +
          (m.unit === "°C" ? Math.sin(now / 9000) * 0.25 : 0);
        m.series.push(m.value);
        m.series.shift();
      });
    }
    const k = reduce.matches ? 1 : 1 - Math.pow(0.0006, dt);
    for (let i = 0; i < N; i++) shown[i] += (target[i] - shown[i]) * k;
    tileRefs.forEach((t) => {
      t.shown = reduce.matches
        ? t.target
        : lerp(t.shown, t.target, 1 - Math.pow(0.004, dt));
      t.val.textContent = t.shown.toFixed(2) + "%";
    });
    METRICS.forEach((m) => {
      m.shown = lerp(m.shown, m.value, 1 - Math.pow(0.01, dt));
      m.v.textContent = m.shown.toFixed(m.dp);
      drawSpark(m);
    });
    totals(dt);
    drawSpectrum();
    drawBarcode();
    drawLine();
    $("clock").textContent = fmtTime(new Date());
    if (visible) requestAnimationFrame(frame);
  }
  // when embedded in the portfolio, stop animating while scrolled out of view
  let visible = window.parent === window;
  addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    if (e.data === "lab:pause") visible = false;
    if (e.data === "lab:play" && !visible) {
      visible = true;
      last = 0;
      requestAnimationFrame(frame);
    }
    if (e.data && e.data.type === "seek") {
      // replay from the belt: ledger time maps to the part under the laser
      const t = Number(e.data.t) || 0;
      const id = 20930 + Math.round(t / (DWELL + MOVE));
      const p = belt$.find((q) => q.id === id && q.inspected);
      if (p) replay(p.id);
    }
  });

  function setPaused(p) {
    paused = p;
    $("app").classList.toggle("paused", p);
    $("pause").textContent = p ? "Resume line" : "Pause line";
    $("pause").setAttribute("aria-pressed", String(p));
    $("armed").textContent = p ? "Laser idle" : "Laser armed";
  }
  $("pause").addEventListener("click", () => setPaused(!paused));
  addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target === document.body) {
      e.preventDefault();
      setPaused(!paused);
    }
  });

  function size(cv, ctx) {
    const r = cv.getBoundingClientRect();
    cv.width = Math.round(r.width * DPR());
    cv.height = Math.round(r.height * DPR());
    ctx.setTransform(DPR(), 0, 0, DPR(), 0, 0);
    return [r.width, r.height];
  }
  function resize() {
    [sw, sh] = size(spec, sctx);
    [bw, bh] = size(bars, bctx);
    [lw, lh] = size(belt, lctx);
    METRICS.forEach((m) => size(m.canvas, m.ctx));
  }
  new ResizeObserver(resize).observe(document.body);
  resize();

  // start with the downstream half of the belt already inspected
  for (let i = 0; i < LASER_AT; i++) {
    const p = belt$[i];
    markInspected(p, new Date(Date.now() - (LASER_AT - i) * 1500));
    for (let k = 0; k < 40; k++) p.cells[k] = cellScore(p, k);
  }
  current = belt$[LASER_AT - 1];
  show(current);
  shown = Float32Array.from(current.spectrum);
  if (visible) requestAnimationFrame(frame);
  if (window.parent !== window)
    parent.postMessage({ type: "ready", source: "halcyon" }, location.origin);
})();
