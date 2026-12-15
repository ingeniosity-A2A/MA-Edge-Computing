const $ = (s) => document.querySelector(s),
  audio = new Audio();
lucide.createIcons();
let ctx,
  an,
  pan,
  filt = [],
  tracks = [],
  cur = -1,
  mode = "I",
  rep = false,
  eqI = 0,
  remain = false,
  SC = 1,
  seeking = false;
let visible = window.parent === window;
const mmss = (s) =>
  isFinite(s)
    ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")
    : "0:00";
const EQ = [
  ["EQ", [0, 0, 0]],
  ["BASS", [9, -1, -2]],
  ["VOCAL", [-3, 5, 1]],
  ["TREBLE", [-2, 0, 9]]
];

/* ---------- layout scale ---------- */
function fit() {
  const st = $("#stage");
  SC = Math.min(1, (innerWidth - 24) / 940);
  st.style.transform = "scale(" + SC + ")";
  $("#fit").style.width = 940 * SC + "px";
  $("#fit").style.height = st.offsetHeight * SC + "px";
}
addEventListener("resize", fit);
new ResizeObserver(fit).observe($("#stage"));
fit();

/* ---------- audio graph ---------- */
function initAudio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const s = ctx.createMediaElementSource(audio);
  an = ctx.createAnalyser();
  an.fftSize = 2048;
  an.smoothingTimeConstant = 0.62;
  const f = (t, fr) => {
    const b = ctx.createBiquadFilter();
    b.type = t;
    b.frequency.value = fr;
    return b;
  };
  filt = [f("lowshelf", 140), f("peaking", 1200), f("highshelf", 6000)];
  filt[1].Q.value = 0.9;
  let n = s;
  filt.forEach((x) => {
    n.connect(x);
    n = x;
  });
  if (ctx.createStereoPanner) {
    pan = ctx.createStereoPanner();
    n.connect(pan);
    n = pan;
  }
  n.connect(an);
  an.connect(ctx.destination);
}

/* ---------- ID3 + MPEG header ---------- */
async function meta(t) {
  if (t.m) return;
  t.m = 1;
  try {
    const b = new DataView(await t.file.slice(0, 400000).arrayBuffer());
    let o = 0;
    const dec = (e, a) =>
      new TextDecoder(
        ["iso-8859-1", "utf-16", "utf-16be", "utf-8"][e] || "utf-8"
      )
        .decode(a)
        .replace(/\0/g, "")
        .trim();
    if (b.getUint8(0) == 73 && b.getUint8(1) == 68 && b.getUint8(2) == 51) {
      const v = b.getUint8(3),
        end =
          10 +
          ((b.getUint8(6) << 21) |
            (b.getUint8(7) << 14) |
            (b.getUint8(8) << 7) |
            b.getUint8(9));
      o = 10;
      while (o + 10 < end) {
        const id = String.fromCharCode(
          b.getUint8(o),
          b.getUint8(o + 1),
          b.getUint8(o + 2),
          b.getUint8(o + 3)
        );
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        const sz =
          v == 4
            ? (b.getUint8(o + 4) << 21) |
              (b.getUint8(o + 5) << 14) |
              (b.getUint8(o + 6) << 7) |
              b.getUint8(o + 7)
            : b.getUint32(o + 4);
        if (o + 10 + sz > b.byteLength) break;
        if (id[0] == "T" && sz > 1) {
          const s = dec(
            b.getUint8(o + 10),
            new Uint8Array(b.buffer, o + 11, sz - 1)
          );
          if (id == "TIT2" && s) t.title = s;
          if (id == "TPE1" && s) t.artist = s;
          if ((id == "TYER" || id == "TDRC") && s) t.year = s.slice(0, 4);
        }
        o += 10 + sz;
      }
      o = end;
    }
    for (let i = o; i < Math.min(b.byteLength - 4, o + 4000); i++) {
      if (b.getUint8(i) == 255 && (b.getUint8(i + 1) & 224) == 224) {
        const ver = (b.getUint8(i + 1) >> 3) & 3,
          sr = (b.getUint8(i + 2) >> 2) & 3;
        if (sr < 3 && ver != 1) {
          t.sr = [
            [11025, 12000, 8000],
            0,
            [22050, 24000, 16000],
            [44100, 48000, 32000]
          ][ver][sr];
          t.mono = b.getUint8(i + 3) >> 6 == 3;
          break;
        }
      }
    }
  } catch (e) {}
}

/* ---------- playlist ---------- */
function add(files) {
  const list = [...files].filter(
    (f) =>
      /^audio/.test(f.type) || /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(f.name)
  );
  if (!list.length) return;
  initAudio();
  if (ctx.state == "suspended") ctx.resume();
  const first = tracks.length;
  list.forEach((f) => {
    const t = {
      file: f,
      url: URL.createObjectURL(f),
      title: f.name.replace(/\.[^.]+$/, ""),
      artist: "Unknown artist",
      year: "",
      dur: 0
    };
    tracks.push(t);
    const p = new Audio();
    p.preload = "metadata";
    p.src = t.url;
    p.onloadedmetadata = () => {
      t.dur = p.duration;
      renderPL();
    };
  });
  renderPL();
  if (cur < 0 || !audio.src || audio.paused) load(first);
}
function renderPL() {
  $("#pl").innerHTML = tracks.length
    ? tracks
        .map(
          (t, i) =>
            `<div class="it${i == cur ? " cur" : ""}" data-i="${i}"><i>${
              i + 1
            }</i><span>${t.title.replace(/</g, "&lt;")}</span><em>${
              t.dur ? mmss(t.dur) : "--:--"
            }</em></div>`
        )
        .join("")
    : '<div class="empty">Playlist is empty. Press Load to add music.</div>';
}
$("#pl").onclick = (e) => {
  const r = e.target.closest(".it");
  if (r) load(+r.dataset.i);
};
async function load(i) {
  if (i < 0 || i >= tracks.length) return;
  initAudio();
  cur = i;
  const t = tracks[i];
  audio.src = t.url;
  await meta(t);
  if (cur != i) return;
  $("#title").textContent = t.title;
  $("#artist").textContent = t.artist;
  $("#year").textContent = t.year || "\u00a0";
  setChan(!t.mono);
  renderPL();
  if (ctx.state == "suspended") await ctx.resume();
  audio.play().catch(() => {});
}
function setChan(st) {
  $("#st").classList.toggle("on", st);
  $("#mo").classList.toggle("on", !st);
}
function info() {
  const t = tracks[cur];
  if (!t) return;
  t.dur = audio.duration;
  const kb = Math.round((t.file.size * 8) / audio.duration / 1000),
    sr = t.sr || (ctx && ctx.sampleRate) || 44100;
  $("#rate").textContent = kb + " kbps / " + +(sr / 1000).toFixed(1) + " kHz";
  $("#dur").textContent = "[" + mmss(audio.duration) + "]";
  renderPL();
}
audio.onloadedmetadata = info;
const setS = (s) => {
  $("#state").dataset.s = s;
  $("#play").classList.toggle("on", s == "play");
  $("#pause").classList.toggle("on", s == "pause");
};
audio.onplay = () => setS("play");
audio.onpause = () =>
  setS(audio.currentTime === 0 || audio.ended ? "stop" : "pause");
audio.onended = () => {
  if (cur < tracks.length - 1) load(cur + 1);
  else if (rep) load(0);
  else {
    audio.currentTime = 0;
    setS("stop");
  }
};

/* ---------- controls ---------- */
$("#load").onclick = () => $("#file").click();
$("#file").onchange = (e) => {
  add(e.target.files);
  e.target.value = "";
};
$("#play").onclick = () => {
  initAudio();
  if (!tracks.length) return $("#file").click();
  if (cur < 0) load(0);
  else {
    ctx.resume();
    audio.play();
  }
};
$("#pause").onclick = () => audio.pause();
$("#stop").onclick = () => {
  audio.pause();
  audio.currentTime = 0;
  setS("stop");
};
$("#next").onclick = () => {
  if (cur < tracks.length - 1) load(cur + 1);
  else if (rep && tracks.length) load(0);
};
$("#prev").onclick = () => {
  if (audio.currentTime > 3 || cur <= 0) audio.currentTime = 0;
  else load(cur - 1);
};
$("#rep").onclick = (e) => {
  rep = !rep;
  e.currentTarget.classList.toggle("on", rep);
  e.currentTarget.setAttribute("aria-pressed", rep);
};
$("#plb").onclick = (e) => {
  $("#pl").classList.toggle("open");
  e.currentTarget.classList.toggle("on");
};
$("#eq").onclick = (e) => {
  initAudio();
  eqI = (eqI + 1) % EQ.length;
  EQ[eqI][1].forEach((g, i) => (filt[i].gain.value = g));
  e.currentTarget.textContent = EQ[eqI][0];
  e.currentTarget.classList.toggle("on", eqI > 0);
};
$("#time").onclick = () => (remain = !remain);
$("#modes").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  mode = b.dataset.m;
  [...$("#modes").children].forEach((x) => x.classList.toggle("on", x == b));
};

function slider(el, fn) {
  let d = 0;
  const kw = () => parseFloat(getComputedStyle(el).getPropertyValue("--kw"));
  const set = (e) => {
    const r = el.getBoundingClientRect(),
      k = kw() * SC;
    let v = (e.clientX - r.left - k / 2) / (r.width - k);
    v = Math.max(0, Math.min(1, v));
    fn(v, e.type);
  };
  el.onpointerdown = (e) => {
    d = 1;
    el.setPointerCapture(e.pointerId);
    set(e);
  };
  el.onpointermove = (e) => d && set(e);
  el.onpointerup = (e) => {
    d = 0;
    set(e);
  };
}
const setV = (el, v) => el.style.setProperty("--v", v);
slider($("#vol"), (v) => {
  audio.volume = v;
  setV($("#vol"), v);
});
audio.volume = 0.8;
slider($("#bal"), (v) => {
  if (Math.abs(v - 0.5) < 0.05) v = 0.5;
  setV($("#bal"), v);
  if (pan) pan.pan.value = v * 2 - 1;
  else initAudio();
});
$("#bal").ondblclick = () => {
  setV($("#bal"), 0.5);
  if (pan) pan.pan.value = 0;
};
slider($("#seek"), (v, type) => {
  seeking = type != "pointerup";
  setV($("#seek"), v);
  if (isFinite(audio.duration)) audio.currentTime = v * audio.duration;
});

addEventListener("keydown", (e) => {
  if (e.code == "Space") {
    e.preventDefault();
    audio.paused ? $("#play").click() : audio.pause();
  }
  if (e.code == "ArrowRight") audio.currentTime += 5;
  if (e.code == "ArrowLeft") audio.currentTime -= 5;
  if (e.code == "ArrowUp") {
    audio.volume = Math.min(1, audio.volume + 0.05);
    setV($("#vol"), audio.volume);
  }
  if (e.code == "ArrowDown") {
    audio.volume = Math.max(0, audio.volume - 0.05);
    setV($("#vol"), audio.volume);
  }
});
["dragenter", "dragover"].forEach((n) =>
  addEventListener(n, (e) => {
    e.preventDefault();
    $("#player").classList.add("drag");
  })
);
["dragleave", "drop"].forEach((n) =>
  addEventListener(n, (e) => {
    e.preventDefault();
    $("#player").classList.remove("drag");
    if (n == "drop") add(e.dataTransfer.files);
  })
);

/* ---------- visualizer ---------- */
const cv = $("#cv"),
  g = cv.getContext("2d"),
  W = cv.width,
  H = cv.height,
  N = 26,
  R = 11;
const lv = new Float32Array(N),
  pk = new Float32Array(N),
  hold = new Int16Array(N);
let fd, td, tmx;
function bands() {
  if (!an || audio.paused) {
    for (let i = 0; i < N; i++) lv[i] = Math.max(0, lv[i] - 0.04);
    return;
  }
  fd = fd || new Uint8Array(an.frequencyBinCount);
  an.getByteFrequencyData(fd);
  const hz = ctx.sampleRate / an.fftSize,
    lo = Math.log(45),
    hi = Math.log(15000);
  for (let i = 0; i < N; i++) {
    const a = Math.max(1, Math.floor(Math.exp(lo + ((hi - lo) * i) / N) / hz)),
      b = Math.max(
        a + 1,
        Math.floor(Math.exp(lo + ((hi - lo) * (i + 1)) / N) / hz)
      );
    let m = 0,
      s = 0;
    for (let k = a; k < b; k++) {
      s += fd[k];
      if (fd[k] > m) m = fd[k];
    }
    let v = (0.55 * m + (0.45 * s) / (b - a)) / 255;
    v = Math.pow(v, 1.5) * (1 + (i / N) * 0.7);
    v = Math.min(1, v);
    lv[i] = v > lv[i] ? v : Math.max(v, lv[i] - 0.045);
  }
}
function peaks() {
  for (let i = 0; i < N; i++) {
    if (lv[i] >= pk[i]) {
      pk[i] = lv[i];
      hold[i] = 22;
    } else if (hold[i] > 0) hold[i]--;
    else pk[i] = Math.max(0, pk[i] - 0.014);
  }
}
function draw() {
  if (!visible) return;
  bands();
  peaks();
  g.clearRect(0, 0, W, H);
  const pitch = W / N,
    bw = pitch * 0.68,
    rh = H / R,
    sh = rh * 0.62,
    W_ = "#f1f5f2",
    A = "#f5a02c";
  const seg = (i, r, c) => {
    g.fillStyle = c;
    g.fillRect(
      i * pitch + (pitch - bw) / 2,
      H - (r + 1) * rh + (rh - sh) / 2,
      bw,
      sh
    );
  };
  if (mode == "I" || mode == "D") {
    for (let i = 0; i < N; i++) {
      const n = Math.max(1, Math.round(lv[i] * R)),
        p = Math.min(R - 1, Math.round(pk[i] * R));
      for (let r = 0; r < R; r++)
        if (mode == "I" && r < n) seg(i, r, W_);
        else if (mode == "D" && r == n - 1) seg(i, r, W_);
        else seg(i, r, "rgba(255,255,255,.05)");
      if (p >= n && p > 0) seg(i, p, A);
    }
  } else if (mode == "V") {
    const half = Math.floor(R / 2),
      mid = H / 2,
      h2 = H / R;
    for (let i = 0; i < N; i++) {
      const n = Math.max(1, Math.round(lv[i] * half));
      for (let r = 0; r < n; r++) {
        g.fillStyle = r == n - 1 && n > 3 ? A : W_;
        const x = i * pitch + (pitch - bw) / 2;
        g.fillRect(x, mid - (r + 1) * h2 + 3, bw, h2 - 5);
        g.fillRect(x, mid + r * h2 + 2, bw, h2 - 5);
      }
    }
  } else if (mode == "A") {
    g.beginPath();
    g.moveTo(0, H);
    for (let i = 0; i < N; i++) {
      const x = i * pitch + pitch / 2,
        y = H - Math.max(0.04, lv[i]) * H * 0.95;
      g.lineTo(x, y);
    }
    g.lineTo(W, H);
    g.closePath();
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, "rgba(241,245,242,.55)");
    gr.addColorStop(1, "rgba(241,245,242,.04)");
    g.fillStyle = gr;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = W_;
    g.beginPath();
    for (let i = 0; i < N; i++) {
      const x = i * pitch + pitch / 2,
        y = H - Math.max(0.04, lv[i]) * H * 0.95;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    for (let i = 0; i < N; i++)
      if (pk[i] > 0.08) {
        g.fillStyle = A;
        g.fillRect(i * pitch + pitch / 2 - 8, H - pk[i] * H * 0.95 - 8, 16, 4);
      }
  } else {
    g.lineWidth = 3;
    g.strokeStyle = W_;
    g.beginPath();
    if (an && !audio.paused) {
      td = td || new Uint8Array(an.fftSize);
      an.getByteTimeDomainData(td);
      for (let x = 0; x < W; x += 3) {
        const v = td[Math.floor((x / W) * 512)] / 255;
        x ? g.lineTo(x, v * H) : g.moveTo(x, v * H);
      }
    } else {
      g.moveTo(0, H / 2);
      g.lineTo(W, H / 2);
    }
    g.stroke();
  }
  const dur = audio.duration,
    ct = audio.currentTime;
  const tx = mmss(remain && isFinite(dur) ? dur - ct : ct).replace(
    /^(\d):/,
    "0$1:"
  );
  if (tx !== tmx) {
    tmx = tx;
    $("#time").innerHTML = [...tx]
      .map(
        (c) => "<span" + (c == ":" ? ' class="c"' : "") + ">" + c + "</span>"
      )
      .join("");
  }
  if (!seeking && isFinite(dur) && dur > 0) setV($("#seek"), ct / dur);
  requestAnimationFrame(draw);
}
addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  if (e.data === "lab:pause") {
    visible = false;
    audio.pause();
  }
  if (e.data === "lab:play" && !visible) {
    visible = true;
    requestAnimationFrame(draw);
  }
});
renderPL();
if (visible) draw();
if (window.parent !== window)
  parent.postMessage({ type: "ready", source: "audio-player" }, location.origin);
