(() => {
  'use strict';

  /* =========================================================================
     1. LOCAL SINGLE-PASS WEBGL2 DISTORTION-WAVE ENGINE (ZERO CDN / MV3 SAFE)
     ========================================================================= */
  const PALETTES = {
    aurora: [[1.0, 0.31, 0.85], [0.55, 0.48, 1.0], [0.22, 0.85, 1.0]],
    ocean:  [[0.18, 0.77, 0.84], [0.36, 0.49, 1.0], [0.55, 0.92, 1.0]],
    mint:   [[0.27, 0.84, 0.53], [0.49, 0.93, 0.69], [0.22, 0.85, 1.0]],
    ember:  [[1.0, 0.70, 0.24], [1.0, 0.36, 0.24], [1.0, 0.31, 0.55]],
  };

  function hexToRgb01(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || '').trim());
    if (!m) return [0.55, 0.48, 1.0];
    return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
  }

  function resolvePalette(pal) {
    if (Array.isArray(pal) && pal.length >= 3) return pal.slice(0, 3).map(hexToRgb01);
    return PALETTES[pal] || PALETTES.aurora;
  }

  const waveDefaults = { duration: 680, intensity: 1.0, easing: 'cubic-bezier(0.2, 1, 0.3, 1)' };
  let forcedPalette = '';

  class WebGL2WaveEngine {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'wave-webgl-overlay';
      this.canvas.hidden = true;
      this.gl = null;
      this.program = null;
      this.uniforms = {};
      this.activeRaf = 0;
      this.ready = false;
      this._initGL();
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.ready = false;
        cancelAnimationFrame(this.activeRaf);
        this.canvas.hidden = true;
      });
      this.canvas.addEventListener('webglcontextrestored', () => this._initGL());
    }

    _initGL() {
      try {
        const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
        if (!gl) return;
        const vsSrc = `#version 300 es
          in vec2 aPos;
          out vec2 vUv;
          void main() {
            vUv = aPos * 0.5 + 0.5;
            gl_Position = vec4(aPos, 0.0, 1.0);
          }`;
        const fsSrc = `#version 300 es
          precision highp float;
          in vec2 vUv;
          out vec4 outColor;
          uniform vec2 uRes;
          uniform vec2 uOrigin;
          uniform float uProgress;
          uniform float uIntensity;
          uniform vec3 uColA;
          uniform vec3 uColB;
          uniform vec3 uColC;
          void main() {
            vec2 px = vec2(vUv.x * uRes.x, (1.0 - vUv.y) * uRes.y);
            float maxR = length(uRes) * 1.12;
            float radius = uProgress * maxR;
            float dist = length(px - uOrigin);
            float bandW = mix(58.0, 150.0, uProgress) * max(0.35, uIntensity);
            float ring = exp(-pow((dist - radius) / bandW, 2.0));
            float rim = exp(-pow((dist - (radius - bandW * 0.25)) / (bandW * 0.42), 2.0));
            float angle = atan(px.y - uOrigin.y, px.x - uOrigin.x);
            float chroma = 0.5 + 0.5 * sin(angle * 2.0 + uProgress * 6.2831);
            vec3 col = mix(mix(uColA, uColB, chroma), uColC, rim * 0.65);
            float fade = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);
            float alpha = clamp((ring * 0.52 + rim * 0.34) * fade * uIntensity, 0.0, 0.88);
            outColor = vec4(col * alpha, alpha);
          }`;

        const compile = (type, src) => {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
        };
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return;
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

        this.gl = gl;
        this.program = prog;
        this.uniforms = {
          uRes: gl.getUniformLocation(prog, 'uRes'),
          uOrigin: gl.getUniformLocation(prog, 'uOrigin'),
          uProgress: gl.getUniformLocation(prog, 'uProgress'),
          uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
          uColA: gl.getUniformLocation(prog, 'uColA'),
          uColB: gl.getUniformLocation(prog, 'uColB'),
          uColC: gl.getUniformLocation(prog, 'uColC'),
        };
        this.ready = true;
      } catch (_) {
        this.ready = false;
      }
    }

    run(target, updateFn, options = {}) {
      if (typeof updateFn === 'function') updateFn();
      if (!this.ready || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return { finished: Promise.resolve() };
      }

      if (!this.canvas.parentNode) document.body.appendChild(this.canvas);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
      this.canvas.hidden = false;

      let ox = w * 0.5;
      let oy = h * 0.5;
      if (options.focus && typeof options.focus.clientX === 'number' && (options.focus.clientX || options.focus.clientY)) {
        ox = options.focus.clientX;
        oy = options.focus.clientY;
      } else if (options.source && typeof options.source.getBoundingClientRect === 'function') {
        const r = options.source.getBoundingClientRect();
        ox = r.left + r.width * 0.5;
        oy = r.top + r.height * 0.5;
      } else if (target && typeof target.getBoundingClientRect === 'function') {
        const r = target.getBoundingClientRect();
        ox = r.left + r.width * 0.5;
        oy = r.top + r.height * 0.5;
      }

      const [colA, colB, colC] = resolvePalette(forcedPalette || options.palette || 'aurora');
      const duration = Math.max(160, Number(options.duration || waveDefaults.duration || 680));
      const intensity = Number(options.intensity != null ? options.intensity : waveDefaults.intensity);

      cancelAnimationFrame(this.activeRaf);
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.uRes, this.canvas.width, this.canvas.height);
      gl.uniform2f(this.uniforms.uOrigin, ox * dpr, oy * dpr);
      gl.uniform1f(this.uniforms.uIntensity, intensity);
      gl.uniform3fv(this.uniforms.uColA, colA);
      gl.uniform3fv(this.uniforms.uColB, colB);
      gl.uniform3fv(this.uniforms.uColC, colC);

      const start = performance.now();
      const finished = new Promise((resolve) => {
        const step = (now) => {
          const rawT = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - rawT, 3);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniform1f(this.uniforms.uProgress, eased);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          if (rawT < 1) this.activeRaf = requestAnimationFrame(step);
          else {
            this.canvas.hidden = true;
            resolve();
          }
        };
        this.activeRaf = requestAnimationFrame(step);
      });
      return { finished };
    }
  }

  const waveEngine = new WebGL2WaveEngine();
  const webglStatus = document.getElementById('webgl-status');
  if (webglStatus) {
    webglStatus.textContent = waveEngine.ready ? 'WebGL2 Local Ready' : 'DOM Fallback';
  }

  function playWave(target, updateFn, options = {}) {
    return waveEngine.run(target, updateFn, options);
  }

  /* =========================================================================
     2. AVA-007 STREAMING INTELLIGENCE WAVE HEADER (3 GROUPS x 6 = 18 PATHS)
     ========================================================================= */
  const speedInput = document.getElementById('speed');
  const dynamicsInput = document.getElementById('dynamics');
  const speedValue = document.getElementById('speed-value');
  const dynamicsValue = document.getElementById('dynamics-value');
  const avaModeReadout = document.getElementById('ava-mode-readout');

  const groups = [
    { id: 'one', selector: '.wave__group--one', amplitude: 34, frequency: 1.25, phase: 0, spread: 65 },
    { id: 'two', selector: '.wave__group--two', amplitude: 30, frequency: 1.65, phase: 1.7, spread: 60 },
    { id: 'three', selector: '.wave__group--three', amplitude: 38, frequency: 1.05, phase: 3.4, spread: 70 },
  ];

  function syncLinePositions(groupEl) {
    const children = [...groupEl.children];
    const n = children.length;
    children.forEach((el, idx) => {
      const pos = (idx + 1 - 2) / Math.max(1, n - 5);
      el.style.setProperty('--line-pos', pos.toFixed(4));
    });
  }

  groups.forEach((cfg) => {
    cfg.element = document.querySelector(cfg.selector);
    if (cfg.element) syncLinePositions(cfg.element);
  });

  const particlesContainer = document.querySelector('.particles');
  if (particlesContainer && particlesContainer.children.length === 0) {
    for (let i = 0; i < 35; i++) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      p.setAttribute('cx', (Math.random() * 1000).toFixed(2));
      p.setAttribute('cy', (30 + Math.random() * 240).toFixed(2));
      p.setAttribute('r', (0.8 + Math.random() * 1.8).toFixed(2));
      p.classList.add('particle');
      const hue = 185 + Math.random() * 150;
      p.style.setProperty('--particle-color', `hsl(${hue.toFixed(1)} 100% 70%)`);
      p.style.setProperty('--duration', `${(1.5 + Math.random() * 3).toFixed(2)}s`);
      p.style.setProperty('--delay', `${(Math.random() * -4).toFixed(2)}s`);
      p.style.setProperty('--drift-x', `${((Math.random() - 0.5) * 16).toFixed(1)}px`);
      p.style.setProperty('--drift-y', `${((Math.random() - 0.5) * 20).toFixed(1)}px`);
      particlesContainer.appendChild(p);
    }
  }

  let speed = Number(speedInput.value);
  let dynamics = Number(dynamicsInput.value);
  let waveTime = 0;
  let prevTs = 0;

  function createWavePath(cfg, t, index, count) {
    const position = count > 1 ? index / (count - 1) : 0.5;
    const layer = position - 0.5;
    const pts = [];
    for (let x = 0; x <= 1000; x += 4) {
      const p = x / 1000;
      const envelope = 0.30 + 0.70 * (0.5 + 0.5 * Math.sin(p * Math.PI * 2 * 1.15 + t * 0.18 + cfg.phase));
      const spacing = 0.18 + 0.82 * Math.abs(Math.sin(p * Math.PI * 2 * 0.9 + t * 0.12 + cfg.phase));
      const linePhase = cfg.phase + layer * 0.9;
      const freq = cfg.frequency * (1 + layer * 0.06);
      const primary = Math.sin(p * Math.PI * 2 * freq + t * 0.9 + linePhase);
      const secondary = Math.sin(p * Math.PI * 2 * freq * 2.35 - t * 0.65 + linePhase * 1.6);
      const tertiary = Math.sin(p * Math.PI * 2 * freq * 4.1 + t * 0.35 + linePhase * 2.3);
      const signal = primary * 0.62 + secondary * 0.27 + tertiary * 0.11;
      const y = 150 + signal * cfg.amplitude * dynamics * envelope + layer * cfg.spread * spacing;
      pts.push(`${x},${y.toFixed(2)}`);
    }
    return 'M ' + pts.join(' L ');
  }

  function animateWave(ts) {
    if (!prevTs) prevTs = ts;
    const delta = Math.min((ts - prevTs) / 1000, 0.05);
    prevTs = ts;
    waveTime += delta * speed;
    groups.forEach((cfg) => {
      if (!cfg.element) return;
      const lines = [...cfg.element.children];
      lines.forEach((line, i) => line.setAttribute('d', createWavePath(cfg, waveTime, i, lines.length)));
    });
    requestAnimationFrame(animateWave);
  }
  requestAnimationFrame(animateWave);

  window.AVA007 = {
    setSpeed(v) {
      speed = Math.max(0.5, Math.min(2.5, Number(v) || 1));
      speedInput.value = speed;
      speedValue.textContent = `${speed.toFixed(1)}x`;
    },
    setDynamics(v) {
      dynamics = Math.max(0, Math.min(2.5, Number(v) || 1));
      dynamicsInput.value = dynamics;
      dynamicsValue.textContent = `${dynamics.toFixed(1)}x`;
    },
    setWaveCount(groupId, count) {
      const cfg = groups.find((g) => g.id === groupId);
      if (!cfg || !cfg.element) return;
      const target = Math.max(0, Math.min(10, Math.round(count)));
      while (cfg.element.children.length < target) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.classList.add('wave__line');
        cfg.element.appendChild(p);
      }
      while (cfg.element.children.length > target) cfg.element.lastElementChild.remove();
      syncLinePositions(cfg.element);
    },
    setMode(mode) {
      const presets = {
        idle: { s: 1.0, d: 1.0, label: '01 / SENSORY WAVE · IDLE' },
        listening: { s: 1.35, d: 1.4, label: '01 / SENSORY WAVE · LISTENING (NEMOTRON-3)' },
        thinking: { s: 1.8, d: 1.75, label: '01 / SENSORY WAVE · THINKING (QWYTHOS-9B-V2)' },
        streaming: { s: 2.15, d: 2.0, label: '01 / SENSORY WAVE · STREAMING' },
      };
      const p = presets[mode] || presets.idle;
      this.setSpeed(p.s);
      this.setDynamics(p.d);
      avaModeReadout.textContent = p.label;
    },
  };

  /* =========================================================================
     3. MECHANICAL AUDIO ENGINE + AVA007 PLUGIN TOOLBAR DOCK
     ========================================================================= */
  const PLUGINS = {
    tailscale: {
      name: 'Tailscale',
      desc: 'Private tailnet mesh · SSH, Serve, Exit Nodes & Aperture identity',
      url: 'https://login.tailscale.com/admin/machines',
      cli: 'tailscale status && tailscale serve status',
    },
    telnyx: {
      name: 'Telnyx',
      desc: 'Telnyx Agent Platform · CPU Sandbox microVMs & telnyx-edge CLI',
      url: 'https://portal.telnyx.com',
      cli: 'telnyx-edge sandbox-cpu list',
    },
    huggingface: {
      name: 'Hugging Face',
      desc: 'Model hub · Qwythos-9B-v2-GGUF, Nemotron-3-Diarization, Orsta-7B',
      url: 'https://huggingface.co',
      cli: 'hf download empero-ai/Qwythos-9B-v2-GGUF Qwythos-9B-v2-MTP-Q4_K_M.gguf',
    },
    opencode: {
      name: 'OpenCode',
      desc: 'Open-source terminal coding agent · TUI, LSP & local server mode',
      url: 'https://open-code.ai/en/docs/cli',
      cli: 'opencode --help',
    },
    kiri: {
      name: 'Kiri AI',
      desc: 'Kiri container runtime & isolated agent workspace',
      url: 'https://runkiri.com',
      cli: 'kiri ps',
    },
    browserpod: {
      name: 'BrowserPod.io',
      desc: 'Sandboxed in-browser WebAssembly microVMs (Node 22, Rust, Python)',
      url: 'https://browserpod.io',
      cli: 'npm i @leaningtech/browserpod',
    },
    sidebar: {
      name: 'Side Panel',
      desc: 'Open Sidebar: Gateway (Aperture · Nutrient.io), Distortion-Wave & Scroll Trace',
      url: '',
      cli: '',
    },
  };

  class MechanicalAudioEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.noiseBuffer = null;
      this.lastHoverTime = 0;
      this.hoverPitches = [932, 1046, 1174, 1318, 1396, 1568, 1760, 1975, 1480];
    }

    ensureContext() {
      if (!this.enabled) return null;
      try {
        if (!this.ctx) {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (!AudioCtx) return null;
          this.ctx = new AudioCtx();
          this.noiseBuffer = this._createNoiseBuffer(this.ctx);
        }
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return this.ctx;
      } catch (_) {
        return null;
      }
    }

    _createNoiseBuffer(ctx) {
      const len = Math.floor(ctx.sampleRate * 0.12);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    }

    playHover(index = 0) {
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      if (now - this.lastHoverTime < 0.028) return;
      this.lastHoverTime = now;
      const pitch = this.hoverPitches[index % this.hoverPitches.length];

      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.88, now + 0.022);
      oscGain.gain.setValueAtTime(0.0001, now);
      oscGain.gain.linearRampToValueAtTime(0.018, now + 0.002);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.03);
    }

    playKeyDown(index = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const jitter = 0.97 + Math.random() * 0.06;
      const baseFreq = (172 - index * 3.5) * jitter;

      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(baseFreq, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(58 * jitter, now + 0.048);
      bodyGain.gain.setValueAtTime(0.0001, now);
      bodyGain.gain.linearRampToValueAtTime(0.24, now + 0.0025);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.056);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(ctx.destination);
      bodyOsc.start(now);
      bodyOsc.stop(now + 0.06);

      if (this.noiseBuffer) {
        const snap = ctx.createBufferSource();
        snap.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1850 * jitter, now);
        filter.Q.setValueAtTime(2.0, now);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
        snap.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        snap.start(now);
        snap.stop(now + 0.02);
      }
    }

    playKeyUp(index = 0) {
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const jitter = 0.97 + Math.random() * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(255 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(115 * jitter, now + 0.024);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.075, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.032);
    }

    playToggleSwitch(isTurningOn) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(isTurningOn ? 150 : 128, now);
      body.frequency.exponentialRampToValueAtTime(isTurningOn ? 52 : 44, now + 0.055);
      bodyGain.gain.setValueAtTime(0.0001, now);
      bodyGain.gain.linearRampToValueAtTime(0.28, now + 0.003);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      body.connect(bodyGain);
      bodyGain.connect(ctx.destination);
      body.start(now);
      body.stop(now + 0.07);
    }
  }

  const audio = new MechanicalAudioEngine();
  const dockChassis = document.getElementById('dockChassis');
  const bezelBlueSpill = document.getElementById('bezelBlueSpill');
  const dockAmbientBlue = document.getElementById('dockAmbientBlue');
  const bezelOrangeSpill = document.getElementById('bezelOrangeSpill');
  const keycaps = Array.from(document.querySelectorAll('#keycapTray .keycap'));
  const selectablePluginKeys = keycaps.filter((k) => k.dataset.role === 'plugin');
  const gatewayKey = keycaps.find((k) => k.dataset.tool === 'gateway');
  const devSwitch = document.getElementById('devSwitch');

  const statusDot = document.getElementById('statusDot');
  const statusToolName = document.getElementById('statusToolName');
  const statusShortcut = document.getElementById('statusShortcut');
  const statusDevBadge = document.getElementById('statusDevBadge');

  const pluginDrawer = document.getElementById('plugin-drawer');
  const pluginDrawerTitle = document.getElementById('plugin-drawer-title');
  const pluginDrawerDesc = document.getElementById('plugin-drawer-desc');
  const pluginDrawerOpen = document.getElementById('plugin-drawer-open');
  const pluginDrawerCopy = document.getElementById('plugin-drawer-copy');

  const soundToggleBtn = document.getElementById('soundToggleBtn');
  const soundLed = document.getElementById('soundLed');
  const soundIconOn = document.getElementById('soundIconOn');
  const soundIconOff = document.getElementById('soundIconOff');
  const soundLabel = document.getElementById('soundLabel');

  let activeToolBtn = selectablePluginKeys[0] || null;
  let isGatewayOpen = false;
  let isDevMode = false;
  let activePluginCli = '';
  const dockListeners = new Set();

  function emitDockEvent(type, detail) {
    const payload = { type, ...detail, state: window.AVA007Dock.getState() };
    dockListeners.forEach((fn) => { try { fn(payload); } catch (_) {} });
    window.dispatchEvent(new CustomEvent('ava007:dock', { detail: payload }));
  }

  function positionBlueSpill(btn, immediate = false) {
    if (!btn || !dockChassis || !bezelBlueSpill || !dockAmbientBlue) return;
    const chassisRect = dockChassis.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const scale = chassisRect.width / dockChassis.offsetWidth || 1;
    const centerX = (btnRect.left - chassisRect.left + btnRect.width / 2) / scale;
    if (immediate) {
      bezelBlueSpill.style.transition = 'none';
      dockAmbientBlue.style.transition = 'none';
    }
    bezelBlueSpill.style.transform = `translateX(${(centerX - bezelBlueSpill.offsetWidth / 2).toFixed(2)}px)`;
    dockAmbientBlue.style.transform = `translateX(${(centerX - dockAmbientBlue.offsetWidth / 2).toFixed(2)}px)`;
    if (immediate) {
      void bezelBlueSpill.offsetHeight;
      bezelBlueSpill.style.transition = '';
      dockAmbientBlue.style.transition = '';
    }
  }

  function updateStatusReadout(btn, accent = 'blue') {
    if (!btn || !btn.dataset) return;
    statusToolName.textContent = btn.dataset.name || '';
    statusShortcut.textContent = btn.dataset.shortcut || '';
    statusDot.classList.toggle('is-orange', accent === 'orange');
  }


  const tailscaleWorkspace = document.getElementById('tailscale-workspace');
  const tailscaleClose = document.getElementById('tailscale-workspace-close');
  const tailscaleStatusUrl = 'http://tailscale-status:8765/api/status';
  const tailscalePollEveryMs = 15000;
  let tailscalePollTimer = null;
  let tailscaleRequest = 0;

  function renderTailscalePeers(peers) {
    const list = document.getElementById('tailscale-peer-list');
    if (!list) return;
    list.replaceChildren();
    if (!Array.isArray(peers) || peers.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'tailscale-peer-empty';
      empty.textContent = 'No peer devices were returned by the local daemon.';
      list.appendChild(empty);
      return;
    }
    peers.forEach((peer) => {
      const row = document.createElement('div');
      row.className = 'tailscale-peer';
      const identity = document.createElement('div');
      identity.className = 'tailscale-peer__identity';
      const name = document.createElement('strong');
      name.textContent = peer.name || 'Unknown device';
      const detail = document.createElement('small');
      detail.textContent = [peer.ips?.join(', '), peer.os].filter(Boolean).join(' · ') || 'No device details';
      identity.append(name, detail);
      const state = document.createElement('span');
      state.className = peer.online ? 'tailscale-peer__state is-online' : 'tailscale-peer__state';
      state.textContent = peer.online ? 'ONLINE' : 'OFFLINE';
      row.append(identity, state);
      list.appendChild(row);
    });
  }

  async function refreshTailscaleStatus() {
    if (!tailscaleWorkspace || tailscaleWorkspace.hidden) return;
    const requestId = ++tailscaleRequest;
    const state = document.getElementById('tailscale-connection-state');
    const note = document.getElementById('tailscale-status-note');
    try {
      const response = await fetch(tailscaleStatusUrl, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (requestId !== tailscaleRequest || tailscaleWorkspace.hidden) return;
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
      const self = data.self || {};
      document.getElementById('tailscale-tailnet').textContent = data.tailnet || 'Not reported';
      document.getElementById('tailscale-device').textContent = self.name || 'Not reported';
      document.getElementById('tailscale-address').textContent = (self.ips || []).join(', ') || 'Not reported';
      const counts = data.peerCounts || {};
      document.getElementById('tailscale-peers').textContent = `${counts.online ?? 0} online / ${counts.total ?? 0} total`;
      state.textContent = data.backendState === 'Running' ? 'CONNECTED' : (data.backendState || 'UNKNOWN');
      note.textContent = (data.health || []).join(' · ') || 'Live status received directly from the VPS Tailscale daemon (read-only).';
      document.getElementById('tailscale-last-updated').textContent = `UPDATED ${new Date().toLocaleTimeString()}`;
      renderTailscalePeers(data.peers);
    } catch (error) {
      if (requestId !== tailscaleRequest || tailscaleWorkspace.hidden) return;
      state.textContent = 'ADAPTER UNAVAILABLE';
      note.textContent = `No live status received: ${error.message}. Check the private adapter and tailscaled socket mount.`;
      document.getElementById('tailscale-last-updated').textContent = 'SYNC FAILED';
    }
  }

  function openTailscaleWorkspace() {
    if (!tailscaleWorkspace) return;
    pluginDrawer.hidden = true;
    tailscaleWorkspace.hidden = false;
    document.documentElement.dataset.tailscaleWorkspaceOpen = 'true';
    emitDockEvent('workspace', { workspace: 'tailscale', open: true });
    refreshTailscaleStatus();
    if (tailscalePollTimer) clearInterval(tailscalePollTimer);
    tailscalePollTimer = setInterval(refreshTailscaleStatus, tailscalePollEveryMs);
  }
  function closeTailscaleWorkspace() {
    if (!tailscaleWorkspace) return;
    tailscaleWorkspace.hidden = true;
    tailscaleRequest += 1;
    if (tailscalePollTimer) clearInterval(tailscalePollTimer);
    tailscalePollTimer = null;
    document.documentElement.dataset.tailscaleWorkspaceOpen = 'false';
    emitDockEvent('workspace', { workspace: 'tailscale', open: false });
  }
  if (tailscaleClose) tailscaleClose.addEventListener('click', closeTailscaleWorkspace);
  document.querySelectorAll('[data-ts-copy]').forEach((button) => {
    button.addEventListener('click', () => {
      const command = button.dataset.tsCopy;
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(command).then(() => {
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = 'Copy'; }, 1000);
      }).catch(() => {});
    });
  });

  function renderPluginDrawer(pluginId) {
    const meta = PLUGINS[pluginId];
    if (!meta || pluginId === 'sidebar') {
      pluginDrawer.hidden = true;
      return;
    }
    pluginDrawer.hidden = false;
    pluginDrawerTitle.textContent = meta.name;
    pluginDrawerDesc.textContent = meta.desc;
    pluginDrawerOpen.href = meta.url;
    pluginDrawerOpen.textContent = `Open ${meta.name} ↗`;
    activePluginCli = meta.cli;
    pluginDrawerCopy.textContent = 'Copy CLI';
  }

  pluginDrawerCopy.addEventListener('click', () => {
    if (!activePluginCli) return;
    if (navigator.clipboard) navigator.clipboard.writeText(activePluginCli).catch(() => {});
    pluginDrawerCopy.textContent = 'Copied ✓';
    setTimeout(() => { pluginDrawerCopy.textContent = 'Copy CLI'; }, 1200);
  });

  /* =========================================================================
     4. SIDEBAR / NATIVE MV3 SIDE PANEL CONTROLLER (GATEWAY · DISTORTION · SCROLL)
     ========================================================================= */
  const sidebarEl = document.getElementById('sidepanel-shell');
  const spTabs = Array.from(document.querySelectorAll('[data-sp-tab]'));
  const spPanes = {
    gateway: document.getElementById('pane-gateway'),
    wave: document.getElementById('pane-wave'),
    scroll: document.getElementById('pane-scroll'),
  };

  function selectSidebarTab(tabId) {
    spTabs.forEach((t) => {
      const on = t.dataset.spTab === tabId;
      t.setAttribute('aria-selected', String(on));
    });
    Object.entries(spPanes).forEach(([k, el]) => {
      if (el) el.hidden = k !== tabId;
    });
  }

  function setSidebarOpen(open, tabId) {
    if (tabId) selectSidebarTab(tabId);
    // If running inside Chrome MV3 extension with native sidePanel API, try opening native panel too
    if (open && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      try { chrome.runtime.sendMessage({ type: 'AVA007_OPEN_SIDEPANEL', tab: tabId || 'gateway' }); } catch (_) {}
    }
    document.documentElement.dataset.sidebarOpen = open ? 'true' : 'false';
    if (gatewayKey) {
      isGatewayOpen = Boolean(open);
      gatewayKey.classList.toggle('is-actions-open', isGatewayOpen);
      gatewayKey.setAttribute('aria-pressed', String(isGatewayOpen));
    }
    if (bezelOrangeSpill) {
      bezelOrangeSpill.style.opacity = open ? '1' : '0.75';
    }
  }

  spTabs.forEach((tab) => {
    tab.addEventListener('click', () => selectSidebarTab(tab.dataset.spTab));
  });
  document.getElementById('sp-close').addEventListener('click', () => setSidebarOpen(false));
  document.getElementById('btn-open-sidebar').addEventListener('click', () => {
    const currentlyOpen = document.documentElement.dataset.sidebarOpen === 'true';
    setSidebarOpen(!currentlyOpen, 'gateway');
  });

  function selectPluginKey(btn, revealDrawer = true) {
    selectablePluginKeys.forEach((key) => {
      const isTarget = key === btn;
      key.classList.toggle('is-blue', isTarget);
      key.setAttribute('aria-pressed', String(isTarget));
    });
    activeToolBtn = btn;
    positionBlueSpill(btn);
    updateStatusReadout(btn, 'blue');
    if (btn.dataset.tool === 'tailscale') {
      openTailscaleWorkspace();
    } else if (btn.dataset.tool === 'sidebar') {
      const isOpen = document.documentElement.dataset.sidebarOpen === 'true';
      setSidebarOpen(!isOpen, 'wave');
      pluginDrawer.hidden = true;
    } else if (revealDrawer) {
      renderPluginDrawer(btn.dataset.tool);
    }
    emitDockEvent('plugin', { plugin: btn.dataset.tool, name: btn.dataset.name, shortcut: btn.dataset.shortcut });
  }

  function toggleGatewayKey() {
    const nextOpen = document.documentElement.dataset.sidebarOpen !== 'true';
    gatewayKey.classList.remove('pulse-glow');
    void gatewayKey.offsetHeight;
    gatewayKey.classList.add('pulse-glow');
    setSidebarOpen(nextOpen, 'gateway');
    if (nextOpen) updateStatusReadout(gatewayKey, 'orange');
    else if (activeToolBtn) updateStatusReadout(activeToolBtn, 'blue');
    emitDockEvent('gateway', { open: nextOpen });
  }

  function setDevMode(nextVal, playAudio = true) {
    isDevMode = Boolean(nextVal);
    devSwitch.classList.toggle('is-active', isDevMode);
    devSwitch.setAttribute('aria-checked', String(isDevMode));
    if (playAudio) audio.playToggleSwitch(isDevMode);
    statusDevBadge.textContent = isDevMode ? 'Dev Mode: On' : 'Dev Mode: Off';
    statusDevBadge.classList.toggle('is-on', isDevMode);
    if (isDevMode) setSidebarOpen(true, 'scroll');
    emitDockEvent('devmode', { active: isDevMode });
  }

  keycaps.forEach((btn) => {
    const idx = Number(btn.dataset.index || 0);
    let isPointerDown = false;
    btn.addEventListener('pointerenter', () => audio.playHover(idx));
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isPointerDown = true;
      btn.classList.add('is-pressed');
      audio.playKeyDown(idx);
      if (btn === gatewayKey) toggleGatewayKey();
      else selectPluginKey(btn, true);
    });
    const handleRelease = () => {
      if (!isPointerDown) return;
      isPointerDown = false;
      btn.classList.remove('is-pressed');
      audio.playKeyUp(idx);
    };
    btn.addEventListener('pointerup', handleRelease);
    btn.addEventListener('pointerleave', () => {
      if (isPointerDown) { isPointerDown = false; btn.classList.remove('is-pressed'); }
    });
    btn.addEventListener('pointercancel', () => { isPointerDown = false; btn.classList.remove('is-pressed'); });
  });

  devSwitch.addEventListener('pointerenter', () => audio.playHover(8));
  devSwitch.addEventListener('click', () => setDevMode(!isDevMode, true));

  // Keyboard shortcuts (ignored while typing inside input/textarea/select)
  const shortcutMap = new Map();
  keycaps.forEach((btn) => {
    if (btn.dataset.shortcut) shortcutMap.set(btn.dataset.shortcut.toLowerCase(), btn);
  });
  const heldKeys = new Set();

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (key === 'd') { setDevMode(!isDevMode, true); return; }
    const targetBtn = shortcutMap.get(key);
    if (!targetBtn) return;
    heldKeys.add(key);
    const idx = Number(targetBtn.dataset.index || 0);
    targetBtn.classList.add('is-pressed');
    audio.playKeyDown(idx);
    if (targetBtn === gatewayKey) toggleGatewayKey();
    else selectPluginKey(targetBtn, true);
  });

  window.addEventListener('keyup', (e) => {
    const key = e.key.toLowerCase();
    if (!heldKeys.has(key)) return;
    heldKeys.delete(key);
    const targetBtn = shortcutMap.get(key);
    if (!targetBtn) return;
    targetBtn.classList.remove('is-pressed');
    audio.playKeyUp(Number(targetBtn.dataset.index || 0));
  });

  soundToggleBtn.addEventListener('click', () => {
    audio.enabled = !audio.enabled;
    soundToggleBtn.setAttribute('aria-pressed', String(audio.enabled));
    soundLed.classList.toggle('is-muted', !audio.enabled);
    soundIconOn.hidden = !audio.enabled;
    soundIconOff.hidden = audio.enabled;
    soundLabel.textContent = audio.enabled ? 'Sound On' : 'Muted';
    if (audio.enabled) audio.playHover(3);
  });

  ['pointerdown', 'keydown'].forEach((evt) => {
    window.addEventListener(evt, () => audio.ensureContext(), { once: true, passive: true });
  });

  window.AVA007Dock = {
    selectPlugin(id) {
      const btn = selectablePluginKeys.find((k) => k.dataset.tool === id);
      if (btn) selectPluginKey(btn, true);
    },
    openSidebar: (tab = 'gateway') => setSidebarOpen(true, tab),
    closeSidebar: () => setSidebarOpen(false),
    setDevMode: (v) => setDevMode(v, false),
    onAction(fn) {
      if (typeof fn === 'function') dockListeners.add(fn);
      return () => dockListeners.delete(fn);
    },
    getState() {
      return {
        plugin: activeToolBtn ? activeToolBtn.dataset.tool : null,
        sidebarOpen: document.documentElement.dataset.sidebarOpen === 'true',
        devMode: isDevMode,
        soundEnabled: audio.enabled,
      };
    },
  };

  requestAnimationFrame(() => positionBlueSpill(activeToolBtn, true));
  window.addEventListener('resize', () => positionBlueSpill(activeToolBtn, true));

  /* =========================================================================
     5. GATEWAY TAB HANDLERS (APERTURE BY TAILSCALE + NUTRIENT.IO)
     ========================================================================= */
  const cfgLlmUrl = document.getElementById('cfg-llm-url');
  const cfgLlmModel = document.getElementById('cfg-llm-model');
  const activeModelLabel = document.getElementById('active-model-label');
  const activeModelSub = document.getElementById('active-model-sub');

  const gwApertureUrl = document.getElementById('gw-aperture-url');
  const gwApertureModel = document.getElementById('gw-aperture-model');
  const gwApertureStatus = document.getElementById('gw-aperture-status');
  const gwNutrientMode = document.getElementById('gw-nutrient-mode');
  const gwNutrientKey = document.getElementById('gw-nutrient-key');
  const gwNutrientStatus = document.getElementById('gw-nutrient-status');

  let activeAuthHeader = '';

  document.getElementById('btn-bind-aperture').addEventListener('click', (e) => {
    const url = gwApertureUrl.value.trim() || 'http://ai/v1/chat/completions';
    const model = gwApertureModel.value.trim() || 'empero-ai/Qwythos-9B-v2-GGUF:MTP-Q4_K_M';
    cfgLlmUrl.value = url;
    cfgLlmModel.value = model;
    activeAuthHeader = '';
    playWave(document.getElementById('composer'), () => {
      activeModelLabel.textContent = 'Aperture Gateway';
      activeModelSub.textContent = `→ ${model.split('/').pop()}`;
      gwApertureStatus.textContent = `ACTIVE · Layer 0 routed to ${url} (Tailnet identity)`;
    }, { source: e.currentTarget, focus: e, palette: 'ocean' });
  });

  document.getElementById('btn-copy-aperture').addEventListener('click', (e) => {
    const base = (gwApertureUrl.value.trim() || 'http://ai/v1').replace(/\/chat\/completions$/, '');
    const snippet = `export OPENAI_BASE_URL="${base}"\nexport ANTHROPIC_BASE_URL="${base.replace(/\/v1$/, '')}"`;
    if (navigator.clipboard) navigator.clipboard.writeText(snippet).catch(() => {});
    const btn = e.currentTarget;
    btn.textContent = 'Copied ✓';
    setTimeout(() => { btn.textContent = 'Copy Env'; }, 1200);
  });

  document.getElementById('btn-bind-nutrient').addEventListener('click', (e) => {
    const url = gwNutrientMode.value;
    const key = gwNutrientKey.value.trim();
    cfgLlmUrl.value = url;
    activeAuthHeader = key ? `Bearer ${key}` : '';
    playWave(document.getElementById('composer'), () => {
      activeModelLabel.textContent = 'NUTRIENT.io DWS';
      activeModelSub.textContent = url.includes('systemone') ? '→ System One' : (url.includes('processor') ? '→ Document Processor' : '→ AI Gateway /ai/v1');
      gwNutrientStatus.textContent = `ACTIVE · Layer 0 routed to ${url}${key ? ' (Bearer key set)' : ' (set pdf_live_ key)'}`;
    }, { source: e.currentTarget, focus: e, palette: 'mint' });
  });

  document.getElementById('btn-copy-nutrient').addEventListener('click', (e) => {
    const url = gwNutrientMode.value;
    const snippet = `curl -X POST "${url}" \\\n  -H "Authorization: Bearer \${NUTRIENT_API_KEY:-pdf_live_xxx}" \\\n  -H "Content-Type: application/json"`;
    if (navigator.clipboard) navigator.clipboard.writeText(snippet).catch(() => {});
    const btn = e.currentTarget;
    btn.textContent = 'Copied ✓';
    setTimeout(() => { btn.textContent = 'Copy cURL'; }, 1200);
  });

  /* =========================================================================
     6. DISTORTION-WAVE SIDEBAR TAB + CROSS-FRAME BROADCAST CHANNEL
     ========================================================================= */
  const composer = document.getElementById('composer');

  document.getElementById('demo-fire').addEventListener('click', (e) => {
    playWave(composer, () => {
      document.getElementById('gate-drop-hint').textContent = `Wave fired · ${new Date().toLocaleTimeString()}`;
    }, { source: e.currentTarget, focus: e, palette: 'aurora' });
  });

  const likeBtn = document.getElementById('demo-like');
  likeBtn.addEventListener('click', (e) => {
    const on = likeBtn.getAttribute('aria-pressed') !== 'true';
    playWave(likeBtn, () => {
      likeBtn.setAttribute('aria-pressed', String(on));
      const span = likeBtn.querySelector('span');
      span.textContent = String(Number(span.textContent) + (on ? 1 : -1));
    }, { focus: e, palette: on ? 'ember' : 'aurora' });
  });

  const statusBtn = document.getElementById('demo-status');
  const STATUS_LIST = ['Online', 'Away', 'Busy'];
  statusBtn.addEventListener('click', (e) => {
    const next = (Number(statusBtn.dataset.i) + 1) % STATUS_LIST.length;
    playWave(statusBtn, () => {
      statusBtn.dataset.i = String(next);
      statusBtn.querySelector('span').textContent = STATUS_LIST[next];
    }, { focus: e, palette: ['#30d158', '#ffb23c', '#ff5a3c'] });
  });

  function applyTweaks() {
    const duration = Number(document.getElementById('tDur').value);
    const intensity = Number(document.getElementById('tInt').value);
    const easing = document.getElementById('tEase').value;
    forcedPalette = document.getElementById('tPal').value;
    document.getElementById('tDurOut').textContent = duration ? `${duration} ms` : 'auto';
    document.getElementById('tIntOut').textContent = intensity.toFixed(1);
    waveDefaults.duration = duration || 680;
    waveDefaults.intensity = intensity;
    waveDefaults.easing = easing;
    const opts = { duration: duration || undefined, easing, intensity };
    const shown = Object.entries(opts)
      .filter(([k, v]) => v !== undefined && !(k === 'intensity' && v === 1) && !(k === 'easing' && v.startsWith('cubic-bezier(0.2, 1')))
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : v}`);
    document.getElementById('tCode').textContent =
      `setWaveDefaults({ ${shown.join(', ')} })`.replace('({  })', '({})') +
      (forcedPalette ? `\n// forced palette: '${forcedPalette}'` : '');
  }
  ['tDur', 'tInt', 'tEase', 'tPal'].forEach((id) => document.getElementById(id).addEventListener('input', applyTweaks));
  applyTweaks();

  // Receive commands when running with native MV3 sidepanel.html via BroadcastChannel
  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel('ava007-sidepanel');
    bc.addEventListener('message', (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'FIRE_WAVE') {
        playWave(composer, () => {}, { palette: msg.palette || 'aurora', duration: msg.duration, intensity: msg.intensity });
      } else if (msg.type === 'BIND_GATEWAY') {
        if (msg.url) cfgLlmUrl.value = msg.url;
        if (msg.model) cfgLlmModel.value = msg.model;
        if (msg.auth !== undefined) activeAuthHeader = msg.auth;
        if (msg.label) activeModelLabel.textContent = msg.label;
        if (msg.sub) activeModelSub.textContent = msg.sub;
      }
    });
  }

  /* =========================================================================
     7. SCROLL TRACE SIDEBAR TAB (ZERO AI · PURE DOM/SVG TELEMETRY)
     ========================================================================= */
  const stScrollY = document.getElementById('st-scroll-y');
  const stScrollPct = document.getElementById('st-scroll-pct');
  const stViewport = document.getElementById('st-viewport');
  const stBar = document.getElementById('st-bar');
  const stLog = document.getElementById('st-log');

  function updateScrollTrace(logReason) {
    const y = Math.round(window.scrollY || 0);
    const maxY = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, Math.round((y / maxY) * 100)));
    stScrollY.textContent = `${y} px`;
    stScrollPct.textContent = `${pct}%`;
    stViewport.textContent = `${window.innerWidth}×${window.innerHeight}`;
    stBar.style.width = `${pct}%`;
    if (logReason) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = `${logReason} · ${new Date().toLocaleTimeString()}`;
      const s = document.createElement('span');
      s.textContent = `${y}px · ${pct}%`;
      li.append(b, s);
      stLog.prepend(li);
      while (stLog.children.length > 14) stLog.lastElementChild.remove();
    }
  }

  let scrollRaf = 0;
  window.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateScrollTrace(null);
    });
  }, { passive: true });
  window.addEventListener('resize', () => updateScrollTrace(null), { passive: true });
  document.getElementById('st-snap').addEventListener('click', () => updateScrollTrace('Snapshot'));
  document.getElementById('st-clear').addEventListener('click', () => {
    stLog.innerHTML = '<li><b>Cleared</b><span>0 px</span></li>';
  });
  updateScrollTrace(null);

  /* =========================================================================
     8. LAYER 0 INFORMATION GATE + NEMOTRON-3 FLANKING SPEAKERS
     ========================================================================= */
  const input = document.getElementById('input');
  const sendBtn = document.getElementById('send');
  const attachmentsEl = document.getElementById('attachments');
  const urlDrawer = document.getElementById('url-drawer');
  const docUrlInput = document.getElementById('doc-url-input');
  const pdfPicker = document.getElementById('pdf-picker');
  const imgPicker = document.getElementById('img-picker');
  const spkYou = document.getElementById('spk-you');
  const spkAi = document.getElementById('spk-ai');
  const meter0 = document.getElementById('meter-0');
  const meter1 = document.getElementById('meter-1');
  const gateOutput = document.getElementById('gate-output');
  const outRoute = document.getElementById('out-route');
  const outStatus = document.getElementById('out-status');
  const outThinkWrap = document.getElementById('out-think-wrap');
  const outThink = document.getElementById('out-think');
  const outBody = document.getElementById('out-body');

  const attachedItems = [];

  function setSpeaker(el, on, prob = null) {
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
    const meter = el === spkYou ? meter0 : meter1;
    meter.style.width = `${Math.round((prob != null ? prob : (on ? 0.86 : 0)) * 100)}%`;
  }

  function refreshSend() {
    sendBtn.disabled = !(input.value.trim() || attachedItems.length > 0);
  }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
    refreshSend();
    const hasText = Boolean(input.value.trim());
    setSpeaker(spkYou, hasText, hasText ? 0.82 : 0);
    if (hasText) window.AVA007.setMode('listening');
    else if (!spkAi.classList.contains('on')) window.AVA007.setMode('idle');
  }
  input.addEventListener('input', autoGrow);

  let aiTimer = null;
  [spkYou, spkAi].forEach((el) => {
    el.addEventListener('click', (e) => {
      const other = el === spkYou ? spkAi : spkYou;
      const nextOn = !el.classList.contains('on');
      clearTimeout(aiTimer);
      playWave(composer, () => {
        setSpeaker(el, nextOn);
        if (nextOn) setSpeaker(other, false);
        window.AVA007.setMode(nextOn ? (el === spkYou ? 'listening' : 'streaming') : 'idle');
      }, { source: el, focus: e, palette: el === spkYou ? 'ember' : 'aurora' });
    });
  });

  window.NemotronDiarizer = {
    feedLogits([p0 = 0, p1 = 0]) {
      setSpeaker(spkYou, p0 >= 0.5, Math.max(0, Math.min(1, p0)));
      setSpeaker(spkAi, p1 >= 0.5, Math.max(0, Math.min(1, p1)));
      window.AVA007.setDynamics(1.0 + Math.max(p0, p1) * 0.9);
    },
  };

  let charcoalSpeakers = true;
  const finishBtn = document.getElementById('btn-spk-finish');
  finishBtn.addEventListener('click', (e) => {
    charcoalSpeakers = !charcoalSpeakers;
    playWave(document.querySelector('.composer-row'), () => {
      finishBtn.textContent = charcoalSpeakers ? 'Charcoal Speakers' : 'Vintage Cream';
      document.getElementById('spkBody0').setAttribute('stop-color', charcoalSpeakers ? '#222226' : '#f2ecdc');
      document.getElementById('spkBody1').setAttribute('stop-color', charcoalSpeakers ? '#161619' : '#ded2b6');
      document.getElementById('spkPanel0').setAttribute('stop-color', charcoalSpeakers ? '#26262b' : '#faf6ee');
      document.getElementById('spkPanel1').setAttribute('stop-color', charcoalSpeakers ? '#1b1b1f' : '#f0eadd');
      document.getElementById('spkCabinetRect').setAttribute('stroke', charcoalSpeakers ? '#323238' : '#d5cbb7');
      document.getElementById('spkFaceRect').setAttribute('stroke', charcoalSpeakers ? '#3a3a42' : '#d4c6a6');
      document.getElementById('spkTrimMain').setAttribute('stroke', charcoalSpeakers ? '#39a06e' : '#d4af62');
      document.getElementById('spkTrimHi').setAttribute('stroke', charcoalSpeakers ? '#7dedb1' : '#f0d898');
      ['spkInd1', 'spkInd2', 'spkInd3'].forEach((id) => {
        document.getElementById(id).setAttribute('stroke', charcoalSpeakers ? '#7dedb1' : '#d9b95c');
      });
    }, { source: finishBtn, focus: e, palette: charcoalSpeakers ? 'mint' : 'ember' });
  });

  const endpointBar = document.getElementById('endpoint-bar');
  document.getElementById('btn-endpoints').addEventListener('click', (e) => {
    playWave(endpointBar, () => { endpointBar.hidden = !endpointBar.hidden; }, { source: e.currentTarget, focus: e, palette: 'ocean' });
  });

  const themeBtn = document.getElementById('btn-theme');
  themeBtn.addEventListener('click', (e) => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    playWave(document.getElementById('app'), () => {
      document.documentElement.dataset.theme = next;
      themeBtn.textContent = next === 'dark' ? 'Light Wave ☀' : 'Dark Wave ☾';
    }, { source: themeBtn, focus: e, palette: 'aurora' });
  });

  function renderAttachments() {
    attachmentsEl.innerHTML = '';
    attachedItems.forEach((item, idx) => {
      const chip = document.createElement('span');
      chip.className = 'att-chip';
      const badge = document.createElement('span');
      badge.className = `kind ${item.kind}`;
      badge.textContent = item.kind;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.name;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `Remove ${item.name}`);
      rm.addEventListener('click', () => {
        attachedItems.splice(idx, 1);
        renderAttachments();
        refreshSend();
      });
      chip.append(badge, name, rm);
      attachmentsEl.appendChild(chip);
    });
    refreshSend();
  }

  function ingestFiles(files, sourceEl) {
    const list = [...files];
    if (!list.length) return;
    playWave(composer, () => {
      list.forEach((file) => {
        const isImg = file.type.startsWith('image/');
        const item = { kind: isImg ? 'img' : 'pdf', name: file.name, size: file.size, dataUrl: null };
        if (isImg) {
          const reader = new FileReader();
          reader.onload = () => { item.dataUrl = reader.result; };
          reader.readAsDataURL(file);
        }
        attachedItems.push(item);
      });
      renderAttachments();
    }, { source: sourceEl || composer, palette: 'ocean' });
  }

  document.getElementById('btn-pdf').addEventListener('click', () => pdfPicker.click());
  document.getElementById('btn-img').addEventListener('click', () => imgPicker.click());
  pdfPicker.addEventListener('change', (e) => { ingestFiles(e.target.files, document.getElementById('btn-pdf')); pdfPicker.value = ''; });
  imgPicker.addEventListener('change', (e) => { ingestFiles(e.target.files, document.getElementById('btn-img')); imgPicker.value = ''; });

  document.getElementById('btn-url').addEventListener('click', (e) => {
    playWave(composer, () => {
      urlDrawer.hidden = !urlDrawer.hidden;
      if (!urlDrawer.hidden) docUrlInput.focus();
    }, { source: e.currentTarget, focus: e, palette: 'mint' });
  });

  document.getElementById('doc-url-add').addEventListener('click', (e) => {
    const val = docUrlInput.value.trim();
    if (!val) return;
    playWave(composer, () => {
      attachedItems.push({ kind: 'url', name: val });
      docUrlInput.value = '';
      urlDrawer.hidden = true;
      renderAttachments();
    }, { source: e.currentTarget, focus: e, palette: 'mint' });
  });

  composer.addEventListener('dragover', (e) => { e.preventDefault(); composer.classList.add('drag-over'); });
  composer.addEventListener('dragleave', () => composer.classList.remove('drag-over'));
  composer.addEventListener('drop', (e) => {
    e.preventDefault();
    composer.classList.remove('drag-over');
    if (e.dataTransfer.files && e.dataTransfer.files.length) ingestFiles(e.dataTransfer.files, composer);
    const droppedUrl = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (droppedUrl && /^https?:\/\//i.test(droppedUrl.trim())) {
      attachedItems.push({ kind: 'url', name: droppedUrl.trim() });
      renderAttachments();
    }
  });

  const tone = document.getElementById('tone');
  const toneVal = document.getElementById('tone-val');
  document.getElementById('tone-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    tone.classList.toggle('open');
  });
  document.querySelectorAll('.tone-menu button').forEach((b) => {
    b.addEventListener('click', (e) => {
      playWave(composer, () => {
        toneVal.textContent = b.dataset.tone;
        tone.classList.remove('open');
      }, { source: b, focus: e, palette: 'aurora' });
    });
  });
  document.addEventListener('click', () => tone.classList.remove('open'));

  let micActive = false;
  let micStream = null;
  const micBtn = document.getElementById('btn-mic');
  micBtn.addEventListener('click', async () => {
    if (micActive) {
      micActive = false;
      if (micStream) micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
      micBtn.classList.remove('active');
      setSpeaker(spkYou, false, 0);
      window.AVA007.setMode('idle');
      return;
    }
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('secure-context-required');
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 16000, channelCount: 1 } });
      micActive = true;
      micBtn.classList.add('active');
      setSpeaker(spkYou, true, 0.9);
      window.AVA007.setMode('listening');
    } catch (_) {
      micActive = true;
      micBtn.classList.add('active');
      setSpeaker(spkYou, true, 0.78);
      window.AVA007.setMode('listening');
    }
  });

  async function dispatchGate(focusEvent) {
    const prompt = input.value.trim();
    if (!prompt && !attachedItems.length) return;

    const itemsCopy = attachedItems.splice(0);
    const selectedTone = toneVal.textContent;
    const endpoint = cfgLlmUrl.value.trim();
    const modelId = cfgLlmModel.value.trim();
    const dockState = window.AVA007Dock.getState();

    input.value = '';
    renderAttachments();
    autoGrow();

    playWave(composer, () => {
      gateOutput.hidden = false;
      outRoute.innerHTML = `GATE: <b>${activeModelLabel.textContent}</b> · Plugin: ${dockState.plugin || 'none'} · Tone: ${selectedTone}`;
      outStatus.textContent = 'DISPATCHING…';
      outThinkWrap.hidden = true;
      outBody.textContent = `Sending payload (${itemsCopy.length} attachment${itemsCopy.length === 1 ? '' : 's'}) to ${endpoint}…`;
      setSpeaker(spkAi, true, 0.92);
      window.AVA007.setMode('thinking');
    }, { source: sendBtn, focus: focusEvent, palette: 'mint' });

    const contentParts = [{ type: 'text', text: `[Tone: ${selectedTone}] [Plugin: ${dockState.plugin}] [DevMode: ${dockState.devMode}]\n${prompt || 'Analyze attached artifacts.'}` }];
    itemsCopy.forEach((att) => {
      if (att.kind === 'img' && att.dataUrl) contentParts.push({ type: 'image_url', image_url: { url: att.dataUrl } });
      else contentParts.push({ type: 'text', text: `\n[Attached ${att.kind.toUpperCase()}: ${att.name}]` });
    });

    const headers = { 'Content-Type': 'application/json' };
    if (activeAuthHeader) headers.Authorization = activeAuthHeader;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          temperature: 0.6,
          top_p: 0.95,
          messages: [{ role: 'user', content: contentParts }],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const raw = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || JSON.stringify(data, null, 2);
      const thinkMatch = raw.match(/<think>([\s\S]*?)<\/think>/i);
      const clean = raw.replace(/<think>[\s\S]*?<\/think>/i, '').trim();

      playWave(gateOutput, () => {
        outStatus.textContent = 'LIVE RESPONSE';
        if (thinkMatch) {
          outThinkWrap.hidden = false;
          outThink.textContent = thinkMatch[1].trim();
        }
        outBody.textContent = clean || raw;
      }, { source: spkAi, palette: 'aurora' });
    } catch (_) {
      playWave(gateOutput, () => {
        outStatus.textContent = 'ENDPOINT STANDBY';
        outThinkWrap.hidden = false;
        outThink.textContent = `Target: ${endpoint}\nModel: ${modelId}\nAttachments (${itemsCopy.length}): ${itemsCopy.map((a) => `${a.kind}:${a.name}`).join(', ') || 'none'}\nPlugin: ${dockState.plugin} · DevMode: ${dockState.devMode}`;
        outBody.textContent = `Layer 0 Gate packaged your request (${itemsCopy.length} attachment${itemsCopy.length === 1 ? '' : 's'}) for ${activeModelLabel.textContent}.\nPrompt: "${prompt || '(attachments only)'}"\nConnect Aperture, NUTRIENT.io, or your local server to stream live responses.`;
      }, { source: spkAi, palette: 'ocean' });
    } finally {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => {
        setSpeaker(spkAi, false, 0);
        window.AVA007.setMode('idle');
      }, 2600);
    }
  }

  sendBtn.addEventListener('click', (e) => dispatchGate(e));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      dispatchGate(e);
    }
  });

  window.SteelWave = {
    call: playWave,
    openSidebar: (tab = 'wave') => setSidebarOpen(true, tab),
    closeSidebar: () => setSidebarOpen(false),
  };
})();

/* ===========================================================================
   AVA-007 EXOSKELETON STREAM ADAPTER (additive)
   Loads exo-stream.js, which tails the gateway and drives window.AVA007 and
   window.NemotronDiarizer. No layout, speaker, or DOM changes.
   =========================================================================== */
(() => {
  if (!globalThis.chrome || !chrome.runtime || !chrome.runtime.getURL) {
    console.warn('[EXO] runtime unavailable; exo-stream.js not loaded');
    return;
  }
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('exo-stream.js');
  script.onload = () => script.remove();
  script.onerror = () => console.warn('[EXO] exo-stream.js failed to load');
  (document.head || document.documentElement).appendChild(script);
})();
