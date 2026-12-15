const R = 450;
const S = R * 2 + 1;
const SQ3 = Math.sqrt(3);
const FULL = R * 0.85;
const CELLS_PER_MM = (FULL * 2) / 3;
const GROW_SECONDS = 45;
const T_MAX = 25;
const V_MAX = 0.3;
const BASE = { alpha: 0.2, theta: 0.025, kappa: 0.005, mu: 0.03, gamma: 0.0001 };
const BETA_T = [[0, 1.9], [2, 1.95], [3.5, 2.1], [5, 2.45], [8, 2.45], [10, 2], [12, 1.55], [14, 1.25], [16, 1.25], [18, 1.45], [21, 1.75], [25, 1.95]];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function interp(table, x) {
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

function paramsAt(t, v) {
  const beta = clamp(interp(BETA_T, t) + 3 * (0.22 - v), 1.05, 2.6);
  return { ...BASE, rho: 0.4 + 0.85 * v, beta };
}

const CAPTIONS = {
  columns: "Columns. In this band the crystal grows long toward the lens instead of outward, so from above it hardly spreads.",
  plate: "Hexagonal plate. Dry air keeps the six faces flat, and growth is slow.",
  sectored: "Sectored plate. Six broad arms, each with ridges down the middle.",
  stellar: "Stellar dendrite. Long arms that keep throwing off side branches.",
  fern: "Fernlike dendrite. The fastest growth, with side branches packed like a fern.",
};
const doneCaption = (mm) => `Fully grown, ${mm} mm across. Breathe on it to melt the tips, or start a new crystal.`;

function describe(t, v) {
  const { beta } = paramsAt(t, v);
  if (t > 4.5 && t < 9.5) return CAPTIONS.columns;
  if (beta >= 2.1) return CAPTIONS.plate;
  if (beta >= 1.6) return CAPTIONS.sectored;
  if (beta >= 1.35) return CAPTIONS.stellar;
  return CAPTIONS.fern;
}


function createSim() {
  const W = R + 2;
  const grid = new Int32Array(W * W).fill(-1);
  const cells = [];
  for (let q = 0; q <= R; q++) {
    for (let r = 0; r <= q; r++) {
      const d2 = q * q + q * r + r * r;
      if (d2 <= R * R) cells.push([q, r, Math.sqrt(d2)]);
    }
  }
  cells.sort((a, b) => a[2] - b[2]);
  const M = cells.length;
  const rad = new Float32Array(M);
  cells.forEach(([q, r, d], i) => {
    grid[q * W + r] = i;
    rad[i] = d;
  });
  const lookup = (q, r) => {
    const A = Math.abs(q);
    const B = Math.abs(q + r);
    const C = Math.abs(r);
    let u = A;
    let w = B;
    if (A >= B && A >= C) {
      u = B;
      w = C;
    } else if (B >= C) w = C;
    const X = u > w ? u : w;
    if (X > R) return M;
    const g = grid[X * W + (u > w ? w : u)];
    return g < 0 ? M : g;
  };
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const nb = new Int32Array(M * 6);
  cells.forEach(([q, r], i) => {
    dirs.forEach(([dq, dr], k) => {
      nb[i * 6 + k] = lookup(q + dq, r + dr);
    });
  });

  const a = new Uint8Array(M + 1);
  const b = new Float32Array(M + 1);
  const c = new Float32Array(M + 1);
  let d = new Float32Array(M + 1);
  let d2 = new Float32Array(M + 1);
  const natt = new Uint8Array(M + 1);
  const list = new Int32Array(M);

  const countWithin = (limit) => {
    let lo = 0;
    let hi = M;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (rad[m] <= limit) lo = m + 1;
      else hi = m;
    }
    return lo;
  };

  const sim = { M, a, c, lookup, steps: 0, maxRad: 0, active: 0 };

  sim.reset = (p) => {
    a.fill(0);
    b.fill(0);
    c.fill(0);
    d.fill(p.rho);
    d2.fill(p.rho);
    a[0] = 1;
    c[0] = 1;
    d[0] = 0;
    sim.steps = 0;
    sim.maxRad = 0;
    sim.active = countWithin(90);
  };

  sim.step = (p) => {
    const { rho, beta, alpha, theta, kappa, mu, gamma } = p;
    const N = sim.active;
    d[M] = rho;
    for (let i = 0; i < N; i++) {
      if (a[i]) {
        d2[i] = 0;
        continue;
      }
      const di = d[i];
      const o = i * 6;
      let s = di;
      let n = 0;
      for (let k = 0; k < 6; k++) {
        const j = nb[o + k];
        if (a[j]) {
          s += di;
          n++;
        } else s += d[j];
      }
      d2[i] = s / 7;
      natt[i] = n;
    }
    for (let i = N; i <= M; i++) d2[i] = d[i];
    const swap = d;
    d = d2;
    d2 = swap;

    for (let i = 0; i < N; i++) {
      if (a[i] || !natt[i]) continue;
      b[i] += (1 - kappa) * d[i];
      c[i] += kappa * d[i];
      d[i] = 0;
    }

    let count = 0;
    for (let i = 0; i < N; i++) {
      const n = natt[i];
      if (a[i] || !n) continue;
      let join = false;
      if (n >= 4) join = true;
      else if (n === 3) {
        if (b[i] >= 1) join = true;
        else if (b[i] >= alpha) {
          const o = i * 6;
          let s = d[i];
          for (let k = 0; k < 6; k++) s += d[nb[o + k]];
          if (s < theta) join = true;
        }
      } else if (b[i] >= beta) join = true;
      if (join) list[count++] = i;
    }
    for (let k = 0; k < count; k++) {
      const i = list[k];
      a[i] = 1;
      c[i] += b[i];
      b[i] = 0;
      if (rad[i] > sim.maxRad) sim.maxRad = rad[i];
    }

    for (let i = 0; i < N; i++) {
      if (a[i]) continue;
      const o = i * 6;
      let n = 0;
      for (let k = 0; k < 6; k++) n += a[nb[o + k]];
      if (!n) continue;
      const bi = b[i];
      const ci = c[i];
      b[i] = (1 - mu) * bi;
      c[i] = (1 - gamma) * ci;
      d[i] += mu * bi + gamma * ci;
    }

    sim.steps++;
    sim.active = Math.min(M, countWithin(sim.maxRad + 90));
  };

  sim.melt = (amount, rho) => {
    const N = sim.active;
    let count = 0;
    for (let i = 1; i < N; i++) {
      if (!a[i]) continue;
      const o = i * 6;
      let n = 0;
      for (let k = 0; k < 6; k++) n += a[nb[o + k]];
      if (n === 6) continue;
      c[i] -= (amount * (7 - n)) / 6;
      if (c[i] < 0.6) list[count++] = i;
    }
    for (let k = 0; k < count; k++) {
      const i = list[k];
      a[i] = 0;
      b[i] = 0;
      c[i] = 0;
      d[i] = rho * 0.5;
    }
    if (count) {
      let m = 0;
      for (let i = 0; i < N; i++) if (a[i] && rad[i] > m) m = rad[i];
      sim.maxRad = m;
    }
    return count;
  };

  return sim;
}

const sim = createSim();
const canvas = document.querySelector("canvas");
const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false });
const ctx = gl ? null : canvas.getContext("2d");
const texData = new Uint8Array(S * S * 2);
const glState = gl && setupGL();

function setupGL() {
  const vert = `
    attribute vec2 p;
    varying vec2 v;
    void main() {
      v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
      gl_Position = vec4(p, 0.0, 1.0);
    }`;
  const frag = `
    precision highp float;
    uniform sampler2D tex;
    uniform vec3 view;
    uniform float aa;
    uniform float size;
    uniform float radius;
    varying vec2 v;
    vec2 cell(vec2 p) {
      float rf = (p.y - radius) * 1.1547005;
      vec2 qr = vec2(p.x - radius - rf * 0.5, rf);
      vec2 b = floor(qr);
      vec2 f = qr - b;
      vec2 base = (b + radius + 0.5) / size;
      float t = 1.0 / size;
      if (f.x + f.y < 1.0) {
        return texture2D(tex, base).ra * (1.0 - f.x - f.y)
          + texture2D(tex, base + vec2(t, 0.0)).ra * f.x
          + texture2D(tex, base + vec2(0.0, t)).ra * f.y;
      }
      return texture2D(tex, base + vec2(t, t)).ra * (f.x + f.y - 1.0)
        + texture2D(tex, base + vec2(0.0, t)).ra * (1.0 - f.x)
        + texture2D(tex, base + vec2(t, 0.0)).ra * (1.0 - f.y);
    }
    void main() {
      vec2 p = (view.xy + v * view.z) * size - 0.5;
      vec2 c = cell(p);
      float cover = smoothstep(0.45 - aa, 0.45 + aa, c.y);
      if (cover <= 0.0) {
        gl_FragColor = vec4(0.0);
        return;
      }
      vec2 e = cell(p + vec2(0.6, 0.0));
      vec2 w = cell(p - vec2(0.6, 0.0));
      vec2 s = cell(p + vec2(0.0, 0.6));
      vec2 n = cell(p - vec2(0.0, 0.6));
      float mass = c.x * 2.5 / max(c.y, 0.01);
      float relief = (w.x - e.x + n.x - s.x) * 3.5;
      float detail = (4.0 * c.x - e.x - w.x - s.x - n.x) * 2.5;
      float edge = 4.0 - (e.y + w.y + s.y + n.y);
      float l = clamp(0.56 + 0.28 * clamp((mass - 1.0) / 0.8, 0.0, 1.0) + 0.38 * relief + 0.5 * detail + edge * 0.3, 0.0, 1.0);
      vec3 col = vec3(40.0, 52.0, 66.0) / 255.0 + l * vec3(215.0, 203.0, 189.0) / 255.0;
      float alpha = clamp(0.5 + 0.7 * l, 0.0, 1.0) * cover;
      gl_FragColor = vec4(col * alpha, alpha);
    }`;
  const compile = (type, src) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vert));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, S, S, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, texData);
  gl.clearColor(0, 0, 0, 0);
  return {
    view: gl.getUniformLocation(program, "view"),
    aa: gl.getUniformLocation(program, "aa"),
    size: gl.getUniformLocation(program, "size"),
    radius: gl.getUniformLocation(program, "radius"),
  };
}

const source = document.createElement("canvas");
source.width = S;
source.height = S;
const sourceCtx = source.getContext("2d");
const image = sourceCtx.createImageData(S, S);
const px = new Uint32Array(image.data.buffer);
const height = new Float32Array(S * S);

function cellMap(scale) {
  const size = S * scale;
  const map = new Int32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / scale - 0.5 - R;
      const dy = (y + 0.5) / scale - 0.5 - R;
      const rf = (dy * 2) / SQ3;
      const qf = dx - rf / 2;
      let q = Math.round(qf);
      let r = Math.round(rf);
      const s = Math.round(-qf - rf);
      const eq = Math.abs(q - qf);
      const er = Math.abs(r - rf);
      const es = Math.abs(s + qf + rf);
      if (eq > er && eq > es) q = -r - s;
      else if (er > es) r = -q - s;
      map[y * size + x] = dx * dx + dy * dy <= R * R ? sim.lookup(q, r) : sim.M;
    }
  }
  return map;
}

const pixelCell = gl ? null : cellMap(1);
const axialCell = gl ? new Int32Array(S * S) : null;
if (gl) {
  for (let r = -R; r <= R; r++) {
    for (let q = -R; q <= R; q++) axialCell[(r + R) * S + q + R] = sim.lookup(q, r);
  }
}

let drawnLimit = 0;

function render() {
  const { a, c, M } = sim;
  const limit = Math.min(R - 2, Math.ceil(sim.maxRad) + 3);
  const L = Math.max(limit, drawnLimit);
  drawnLimit = limit;
  const lo = R - L;
  const hi = R + L;
  if (gl) {
    const reach = Math.min(R, Math.ceil(L * 1.16) + 2);
    const top = R - reach;
    const bottom = R + reach + 1;
    for (let y = top; y < bottom; y++) {
      for (let x = top; x < bottom; x++) {
        const k = y * S + x;
        const i = axialCell[k];
        const on = i < M && a[i];
        texData[k * 2] = on ? Math.min(255, c[i] * 102) : 0;
        texData[k * 2 + 1] = on ? 255 : 0;
      }
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, top, S, bottom - top, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, texData.subarray(top * S * 2, bottom * S * 2));
    draw();
    return;
  }
  for (let y = lo - 1; y <= hi + 1; y++) {
    for (let x = lo - 1; x <= hi + 1; x++) {
      const k = y * S + x;
      const i = pixelCell[k];
      height[k] = i < M && a[i] ? c[i] : 0;
    }
  }
  for (let y = lo; y <= hi; y++) {
    for (let x = lo; x <= hi; x++) {
      const k = y * S + x;
      const v = height[k];
      if (!v) {
        px[k] = 0;
        continue;
      }
      const e = height[k + 1];
      const w = height[k - 1];
      const so = height[k + S];
      const n = height[k - S];
      const edge = (e === 0) + (w === 0) + (so === 0) + (n === 0);
      let l = 0.56 + 0.28 * clamp((v - 1) / 0.8, 0, 1) + 0.38 * (w - e + n - so) + edge * 0.3;
      l = clamp(l, 0, 1);
      const red = (40 + 215 * l) | 0;
      const green = (52 + 203 * l) | 0;
      const blue = (66 + 189 * l) | 0;
      const alpha = (255 * Math.min(1, 0.5 + l * 0.7)) | 0;
      px[k] = ((alpha << 24) | (blue << 16) | (green << 8) | red) >>> 0;
    }
  }
  sourceCtx.putImageData(image, 0, 0, lo, lo, hi - lo + 1, hi - lo + 1);
  draw();
}

const view = { zoom: 1, panX: 0, panY: 0 };
const MAX_ZOOM = 4;
const SCALE_STEPS = [1, 0.5, 0.2, 0.1];

function draw() {
  const W = canvas.width;
  const span = S / view.zoom;
  if (gl) {
    gl.viewport(0, 0, W, W);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform3f(glState.view, (S / 2 - span / 2 + view.panX) / S, (S / 2 - span / 2 + view.panY) / S, 1 / view.zoom);
    gl.uniform1f(glState.size, S);
    gl.uniform1f(glState.radius, R);
    gl.uniform1f(glState.aa, clamp((0.5 * span) / W, 0.01, 0.5));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return;
  }
  ctx.clearRect(0, 0, W, W);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, S / 2 - span / 2 + view.panX, S / 2 - span / 2 + view.panY, span, span, 0, 0, W, W);
}

function sizeCanvas() {
  const w = Math.min(2048, Math.round(canvas.clientWidth * devicePixelRatio));
  if (w && canvas.width !== w) {
    canvas.width = w;
    canvas.height = w;
    draw();
  }
}

new ResizeObserver(sizeCanvas).observe(canvas);

const svgNS = "http://www.w3.org/2000/svg";
const chart = document.querySelector(".chart");
const X0 = 46;
const X1 = 348;
const Y0 = 10;
const Y1 = 194;
const xOf = (t) => X0 + (t / T_MAX) * (X1 - X0);
const yOf = (v) => Y1 - (v / V_MAX) * (Y1 - Y0);

function el(name, attrs, text) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  chart.append(node);
  return node;
}

function waterExcess(t) {
  const T = -t;
  const ew = 6.112 * Math.exp((17.62 * T) / (243.12 + T));
  const ei = 6.112 * Math.exp((22.46 * T) / (272.62 + T));
  return (((ew - ei) * 100) / (461.5 * (273.15 + T))) * 1000;
}

function buildChart() {
  for (const [from, to] of [[0, 4.5], [9.5, 22]]) {
    el("rect", { class: "band", x: xOf(from), y: Y0, width: xOf(to) - xOf(from), height: Y1 - Y0 });
  }
  for (let v = 0; v <= V_MAX + 1e-9; v += 0.1) {
    el("line", { class: "grid", x1: X0, x2: X1, y1: yOf(v), y2: yOf(v) });
    el("text", { x: X0 - 6, y: yOf(v) + 4, "text-anchor": "end" }, v.toFixed(1));
  }
  for (let t = 0; t <= T_MAX; t += 5) {
    el("line", { class: "grid", x1: xOf(t), x2: xOf(t), y1: Y1, y2: Y1 + 4 });
    el("text", { x: xOf(t), y: Y1 + 17, "text-anchor": "middle" }, t ? `−${t}` : "0");
  }
  for (const t of [4.5, 9.5, 22]) {
    el("line", { class: "divide", x1: xOf(t), x2: xOf(t), y1: Y0, y2: Y1 });
  }
  el("text", { x: (X0 + X1) / 2, y: 230, "text-anchor": "middle" }, "Temperature (°C)");
  el("text", { x: 12, y: (Y0 + Y1) / 2, "text-anchor": "middle", transform: `rotate(-90 12 ${(Y0 + Y1) / 2})` }, "Extra water vapor (g/m³)");

  const points = [];
  for (let t = 0; t <= T_MAX; t += 0.5) points.push(`${xOf(t).toFixed(1)},${yOf(waterExcess(t)).toFixed(1)}`);
  el("polyline", { class: "water", points: points.join(" ") });
  el("text", { class: "water-label", x: xOf(2.6), y: yOf(0.205), "text-anchor": "middle" }, "Water");
  el("text", { class: "water-label", x: xOf(2.6), y: yOf(0.205) + 13, "text-anchor": "middle" }, "saturation");

  const labels = [
    [2.25, 0.04, "Plates"],
    [7, 0.04, "Columns"],
    [15.75, 0.035, "Plates"],
    [15.75, 0.115, "Sectored plates"],
    [15.75, 0.262, "Dendrites"],
    [23.5, 0.04, "Plates"],
  ];
  for (const [t, v, text] of labels) el("text", { class: "region", x: xOf(t), y: yOf(v), "text-anchor": "middle" }, text);
}

buildChart();
const trace = el("polyline", { class: "trace", points: "" });
const halo = el("circle", { class: "halo", r: 14 });
const dot = el("circle", { class: "dot", r: 6 });
const dragHint = el("text", { class: "drag-hint" }, "Drag");
const markUsed = (name) => {
  document.documentElement.dataset[name] = "";
};

const out = {
  temp: document.querySelector('[data-out="temp"]'),
  vapor: document.querySelector('[data-out="vapor"]'),
  size: document.querySelector('[data-out="size"]'),
};
const caption = document.querySelector(".caption-live");
for (const text of [...Object.values(CAPTIONS), doneCaption("0.0")]) {
  const sizer = document.createElement("span");
  sizer.setAttribute("aria-hidden", "true");
  sizer.textContent = text;
  caption.before(sizer);
}
const eyepiece = document.querySelector(".eyepiece");
const breatheButton = document.querySelector('[data-action="breathe"]');
const driftButton = document.querySelector('[data-action="drift"]');
const newButton = document.querySelector('[data-action="new"]');

const state = {
  t: 15,
  v: 0.2,
  drift: !reduceMotion,
  driftTime: 0,
  phases: [0, 0, 0, 0],
  breathing: false,
  done: false,
  stepCarry: 0,
  rate: 0.05,
  sampleRad: 0,
  sampleSteps: 0,
  tracePoints: [],
  traceRad: -10,
  lastCaption: "",
};

function driftPosition() {
  const [p1, p2, p3, p4] = state.phases;
  const tau = state.driftTime;
  state.t = clamp(16 + 4.5 * Math.sin(0.19 * tau + p1) + 1.5 * Math.sin(0.47 * tau + p2), 10, 23);
  state.v = clamp(0.18 + 0.075 * Math.sin(0.16 * tau + p3) + 0.03 * Math.sin(0.39 * tau + p4), 0.06, 0.29);
}

function newCrystal() {
  state.phases = state.phases.map(() => Math.random() * Math.PI * 2);
  state.driftTime = 0;
  if (state.drift) driftPosition();
  sim.reset(paramsAt(state.t, state.v));
  state.done = false;
  state.stepCarry = 0;
  state.rate = 0.05;
  state.sampleRad = 0;
  state.sampleSteps = 0;
  state.tracePoints = [];
  state.traceRad = -10;
  drawnLimit = R - 2;
  render();
  updateUI();
}

function updateUI() {
  const x = xOf(state.t);
  const y = yOf(state.v);
  dot.setAttribute("cx", x);
  dot.setAttribute("cy", y);
  halo.setAttribute("cx", x);
  halo.setAttribute("cy", y);
  const right = x > X1 - 50;
  dragHint.setAttribute("x", right ? x - 14 : x + 14);
  dragHint.setAttribute("y", y + 4);
  dragHint.setAttribute("text-anchor", right ? "end" : "start");
  if (sim.maxRad - state.traceRad >= 2 || !state.tracePoints.length) {
    state.tracePoints.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    state.traceRad = sim.maxRad;
  }
  trace.setAttribute("points", [...state.tracePoints, `${x.toFixed(1)},${y.toFixed(1)}`].join(" "));
  out.temp.textContent = `−${state.t.toFixed(1)} °C`;
  out.vapor.textContent = `${state.v.toFixed(2)} g/m³`;
  out.size.textContent = `${((sim.maxRad * 2) / CELLS_PER_MM).toFixed(1)} mm`;
  let text = describe(state.t, state.v);
  if (state.done) text = doneCaption(((sim.maxRad * 2) / CELLS_PER_MM).toFixed(1));
  if (text !== state.lastCaption) {
    caption.textContent = text;
    state.lastCaption = text;
  }
}

function grow(dt) {
  if (sim.steps - state.sampleSteps >= 120) {
    const r = (sim.maxRad - state.sampleRad) / (sim.steps - state.sampleSteps);
    state.rate = state.rate * 0.6 + Math.max(r, 0.0004) * 0.4;
    state.sampleRad = sim.maxRad;
    state.sampleSteps = sim.steps;
  }
  state.stepCarry += (FULL / GROW_SECONDS) * dt / state.rate;
  let n = Math.min(Math.floor(state.stepCarry), 80);
  state.stepCarry -= Math.floor(state.stepCarry);
  if (!n) return false;
  const p = paramsAt(state.t, state.v);
  const start = performance.now();
  while (n-- > 0 && performance.now() - start < 10) {
    sim.step(p);
    if (sim.maxRad >= FULL) {
      state.done = true;
      break;
    }
  }
  return true;
}

let last = performance.now();
let dirty = false;
let lastRender = 0;
let visible = window.parent === window;

function frame(now) {
  if (!visible) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state.drift && !state.breathing) {
    state.driftTime += dt;
    driftPosition();
  }
  let changed = false;
  if (state.breathing) {
    changed = sim.melt(dt * 2.4, paramsAt(state.t, state.v).rho) > 0;
    if (sim.maxRad < FULL) state.done = false;
    state.sampleRad = sim.maxRad;
    state.sampleSteps = sim.steps;
  } else if (!state.done) {
    changed = grow(dt);
  }
  if (changed) dirty = true;
  if (dirty && now - lastRender >= (gl ? 40 : 0)) {
    render();
    dirty = false;
    lastRender = now;
  }
  updateUI();
  requestAnimationFrame(frame);
}

function setDrift(on) {
  state.drift = on;
  driftButton.setAttribute("aria-pressed", String(on));
}

function setFromPointer(event) {
  const ctm = chart.getScreenCTM();
  if (!ctm) return;
  const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  state.t = clamp(((pt.x - X0) / (X1 - X0)) * T_MAX, 0, T_MAX);
  state.v = clamp(((Y1 - pt.y) / (Y1 - Y0)) * V_MAX, 0.02, V_MAX);
}

chart.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  markUsed("chartUsed");
  setDrift(false);
  chart.setPointerCapture(event.pointerId);
  setFromPointer(event);
});
chart.addEventListener("pointermove", (event) => {
  if (chart.hasPointerCapture(event.pointerId)) setFromPointer(event);
});
chart.addEventListener("keydown", (event) => {
  const moves = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, 0.01], ArrowDown: [0, -0.01] };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  markUsed("chartUsed");
  setDrift(false);
  state.t = clamp(state.t + move[0], 0, T_MAX);
  state.v = clamp(state.v + move[1], 0.02, V_MAX);
});

function breathe(on) {
  state.breathing = on;
  if (on) {
    eyepiece.dataset.breath = "";
    breatheButton.dataset.held = "";
  } else {
    delete eyepiece.dataset.breath;
    delete breatheButton.dataset.held;
  }
}

breatheButton.addEventListener("pointerdown", (event) => {
  breatheButton.setPointerCapture(event.pointerId);
  breathe(true);
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  breatheButton.addEventListener(type, () => breathe(false));
}
breatheButton.addEventListener("contextmenu", (event) => event.preventDefault());
breatheButton.addEventListener("keydown", (event) => {
  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
    event.preventDefault();
    breathe(true);
  }
});
breatheButton.addEventListener("keyup", (event) => {
  if (event.key === " " || event.key === "Enter") breathe(false);
});
breatheButton.addEventListener("blur", () => breathe(false));

const dial = document.querySelector(".dial");
const scaleBar = document.querySelector(".scale");
const scaleLabel = scaleBar.querySelector("span");

function clampPan() {
  const limit = S / 2 - S / (2 * view.zoom);
  view.panX = clamp(view.panX, -limit, limit);
  view.panY = clamp(view.panY, -limit, limit);
}

function setZoom(z, fx = 0.5, fy = 0.5) {
  const before = S / view.zoom;
  view.zoom = clamp(z, 1, MAX_ZOOM);
  const after = S / view.zoom;
  view.panX += (fx - 0.5) * (before - after);
  view.panY += (fy - 0.5) * (before - after);
  clampPan();
  const turn = -120 + ((view.zoom - 1) / (MAX_ZOOM - 1)) * 240;
  dial.style.setProperty("--turn", `${turn}deg`);
  const label = `${view.zoom.toFixed(1).replace(/\.0$/, "")}×`;
  dial.setAttribute("aria-valuenow", view.zoom.toFixed(2));
  dial.setAttribute("aria-valuetext", label);
  const mm = SCALE_STEPS.find((len) => (len * CELLS_PER_MM * view.zoom) / S <= 0.4) ?? 0.1;
  scaleBar.style.width = `${((mm * CELLS_PER_MM * view.zoom) / S) * 100}%`;
  scaleLabel.textContent = `${mm} mm`;
  if (view.zoom > 1.001) {
    eyepiece.dataset.zoomed = "";
    markUsed("zoomUsed");
  }
  else delete eyepiece.dataset.zoomed;
  draw();
}

let dialAngle = 0;
const angleTo = (event) => {
  const box = dial.getBoundingClientRect();
  return Math.atan2(event.clientY - (box.top + box.height / 2), event.clientX - (box.left + box.width / 2));
};

dial.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  markUsed("zoomUsed");
  dial.setPointerCapture(event.pointerId);
  dialAngle = angleTo(event);
});
dial.addEventListener("pointermove", (event) => {
  if (!dial.hasPointerCapture(event.pointerId)) return;
  const angle = angleTo(event);
  let delta = angle - dialAngle;
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  dialAngle = angle;
  setZoom(view.zoom + (delta / ((240 * Math.PI) / 180)) * (MAX_ZOOM - 1));
});
dial.addEventListener("wheel", (event) => {
  event.preventDefault();
  setZoom(view.zoom - Math.sign(event.deltaY) * 0.25);
}, { passive: false });
dial.addEventListener("keydown", (event) => {
  const keys = { ArrowUp: 0.25, ArrowRight: 0.25, ArrowDown: -0.25, ArrowLeft: -0.25 };
  if (event.key in keys) setZoom(view.zoom + keys[event.key]);
  else if (event.key === "Home") setZoom(1);
  else if (event.key === "End") setZoom(MAX_ZOOM);
  else return;
  event.preventDefault();
});

const touches = new Map();
let pinch = null;

const pinchDistance = () => {
  const [a, b] = [...touches.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

eyepiece.addEventListener("pointerdown", (event) => {
  touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (touches.size === 2) pinch = { distance: pinchDistance(), zoom: view.zoom };
  if (view.zoom > 1.001 || touches.size === 2) eyepiece.setPointerCapture(event.pointerId);
});
eyepiece.addEventListener("pointermove", (event) => {
  const prev = touches.get(event.pointerId);
  if (!prev) return;
  const next = { x: event.clientX, y: event.clientY };
  touches.set(event.pointerId, next);
  if (touches.size === 2 && pinch) {
    const [p1, p2] = [...touches.values()];
    const box = eyepiece.getBoundingClientRect();
    setZoom(pinch.zoom * (pinchDistance() / pinch.distance), ((p1.x + p2.x) / 2 - box.left) / box.width, ((p1.y + p2.y) / 2 - box.top) / box.height);
  } else if (touches.size === 1 && view.zoom > 1.001) {
    const perPixel = S / view.zoom / eyepiece.clientWidth;
    view.panX -= (next.x - prev.x) * perPixel;
    view.panY -= (next.y - prev.y) * perPixel;
    clampPan();
    draw();
  }
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  eyepiece.addEventListener(type, (event) => {
    touches.delete(event.pointerId);
    if (touches.size < 2) pinch = null;
  });
}
eyepiece.addEventListener("wheel", (event) => {
  event.preventDefault();
  const box = eyepiece.getBoundingClientRect();
  const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
  setZoom(view.zoom * Math.exp(-clamp(delta, -100, 100) * (event.ctrlKey ? 0.01 : 0.002)), (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
}, { passive: false });

driftButton.addEventListener("click", () => setDrift(!state.drift));
newButton.addEventListener("click", newCrystal);

setDrift(state.drift);
setZoom(1);
newCrystal();
addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  if (e.data === "lab:pause") visible = false;
  if (e.data === "lab:play" && !visible) {
    visible = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }
});
if (visible) requestAnimationFrame(frame);
if (window.parent !== window)
  parent.postMessage({ type: "ready", source: "snowflake" }, location.origin);
