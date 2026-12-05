'use strict';

/*
 * AVA-007 Exoskeleton stream adapter (additive).
 *
 * Tails the Exoskeleton stream gateway (default https://ingeniosity.tech) as
 * NDJSON and drives the existing UI only through its public hooks:
 *
 *   window.AVA007.setMode('streaming' | 'idle')
 *   window.NemotronDiarizer.feedLogits([p0, p1])
 *
 * It also dispatches a window event 'ava007:stream' with each event, so other
 * code can observe the feed. It does not create, move, or restyle any DOM.
 *
 * Console:
 *   EXOStream.setToken('<bearer>')       store the gateway token
 *   EXOStream.config({ url, area })      change host or area
 *   EXOStream.connect()                  start tailing
 *   EXOStream.disconnect()               stop
 *   EXOStream.status()                   inspect state (never the token)
 *   EXOStream.ingest({ seq, payload })   feed one synthetic event locally
 *
 * DevTools-only override (not persisted):
 *   window.EXO_STREAM_URL = 'https://ingeniosity.tech'
 *   window.EXO_STREAM_TOKEN = '<bearer>'
 */
(() => {
  if (window.EXOStream) return;

  const DEFAULT_URL = 'https://ingeniosity.tech';
  const STORE_KEY = 'exo.stream';
  const CONSUMER_KEY = 'exo.consumerId';
  const DEFAULT_AREA = 'observability';
  const DEFAULT_PRINCIPAL = 'did:ava007:ui';
  const DEFAULT_SCOPES = ['public'];
  const MAX_BACKOFF_MS = 15000;
  const IDLE_MS = 9000;

  const state = {
    url: DEFAULT_URL,
    base: '',
    token: '',
    area: DEFAULT_AREA,
    principal: DEFAULT_PRINCIPAL,
    scopes: DEFAULT_SCOPES.slice(),
    consumerId: '',
    connected: false,
    connectPromise: null,
    manualStop: false,
    events: 0,
    lastEventAt: 0,
    retry: 0,
    abort: null,
    timer: 0,
    idleTimer: 0,
    mode: 'idle',
    loaded: false,
  };

  const listeners = new Set();
  const log = (...args) => console.info('[EXO]', ...args);
  const warn = (...args) => console.warn('[EXO]', ...args);

  const asText = (value, fallback) => {
    const text = String(value == null ? '' : value).trim();
    return text || fallback;
  };

  function normalizeUrl(value) {
    return asText(value, DEFAULT_URL).replace(/\/+$/, '');
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) {
          resolve({});
          return;
        }
        chrome.storage.local.get(keys, (value) => resolve(value || {}));
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(values) {
    try {
      if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
      chrome.storage.local.set(values);
    } catch {
      /* storage unavailable outside the extension */
    }
  }

  function sessionGet(key) {
    try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
  }

  function sessionSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch { /* ignore */ }
  }

  function ensureConsumer() {
    if (state.consumerId) return state.consumerId;
    let id = sessionGet(CONSUMER_KEY);
    if (!id) {
      const random = crypto.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
      id = 'ui-' + random;
      sessionSet(CONSUMER_KEY, id);
    }
    state.consumerId = id;
    return id;
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    try {
      if (window.AVA007 && typeof window.AVA007.setMode === 'function') {
        window.AVA007.setMode(mode);
      }
    } catch {
      /* the UI may still be initializing */
    }
  }

  function feed(p0, p1) {
    try {
      if (window.NemotronDiarizer &&
          typeof window.NemotronDiarizer.feedLogits === 'function') {
        window.NemotronDiarizer.feedLogits([p0, p1]);
      }
    } catch {
      /* the UI may still be initializing */
    }
  }

  function clamp01(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.min(1, Math.max(0, n));
  }

  function toLogits(event) {
    const payload = event && event.payload;
    const candidates = [
      payload && payload.diarization,
      payload && payload.logits,
      event && event.diarization,
    ];
    for (const value of candidates) {
      if (Array.isArray(value) && value.length >= 2) {
        const a = Number(value[0]);
        const b = Number(value[1]);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          return [clamp01(a), clamp01(b)];
        }
      }
    }
    const seq = Number(event && event.seq);
    const n = Number.isFinite(seq) ? seq : state.events;
    return [
      0.25 + 0.5 * Math.abs(Math.sin(n * 0.37)),
      0.25 + 0.5 * Math.abs(Math.sin(n * 0.53 + 1.1)),
    ];
  }

  function ingest(event) {
    state.events += 1;
    state.lastEventAt = performance.now();
    const logits = toLogits(event);
    feed(logits[0], logits[1]);
    setMode('streaming');
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => setMode('idle'), IDLE_MS);

    for (const fn of listeners) {
      try { fn(event); } catch { /* a listener must not break the feed */ }
    }
    try {
      window.dispatchEvent(new CustomEvent('ava007:stream', { detail: event }));
    } catch {
      /* CustomEvent unavailable */
    }
  }

  function authHeaders(extra) {
    const headers = Object.assign({ Accept: 'application/json' }, extra || {});
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    return headers;
  }

  function timeoutSignal(ms) {
    try {
      if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
        return AbortSignal.timeout(ms);
      }
    } catch {
      /* fall through */
    }
    return undefined;
  }

  async function resolveBase() {
    if (state.base) return state.base;
    const root = normalizeUrl(state.url);
    const candidates = [root];
    try {
      if (new URL(root).pathname === '/') {
        candidates.push(root + '/exo', root + '/api');
      }
    } catch {
      /* keep the single candidate */
    }

    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate + '/health', {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: timeoutSignal(3000),
        });
        if (!res.ok) continue;
        const body = await res.json();
        if (body && (body.service === 'exo-stream' || body.ok === true)) {
          state.base = candidate;
          return candidate;
        }
      } catch {
        /* try the next candidate */
      }
    }

    state.base = root;
    return root;
  }

  async function subscribe(base) {
    let startSeq = null;
    try {
      const res = await fetch(base + '/stats', {
        headers: authHeaders(),
        cache: 'no-store',
        signal: timeoutSignal(4000),
      });
      if (res.ok) {
        const body = await res.json();
        if (Number.isInteger(body.last_seq)) startSeq = body.last_seq;
      }
    } catch {
      /* stats is optional; without it the stream replays */
    }

    const payload = {
      consumer_id: ensureConsumer(),
      area: state.area,
      principal: state.principal,
      allowed_scopes: state.scopes,
    };
    if (startSeq !== null) payload.start_seq = startSeq;

    const res = await fetch(base + '/subscribe', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: timeoutSignal(6000),
    });
    if (!res.ok) throw new Error('subscribe HTTP ' + res.status);
    return res.json().catch(() => ({}));
  }

  function schedule() {
    if (state.manualStop) return;
    state.retry += 1;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      800 * Math.pow(1.7, Math.min(state.retry, 6))
    );
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      if (!state.manualStop) connect();
    }, delay);
  }

  function connect() {
    if (state.connected) return Promise.resolve(true);
    if (state.connectPromise) return state.connectPromise;
    state.connectPromise = doConnect().finally(() => {
      state.connectPromise = null;
    });
    return state.connectPromise;
  }

  async function doConnect() {
    if (state.connected) return true;
    state.manualStop = false;
    clearTimeout(state.timer);

    if (!state.token) {
      warn('no gateway token. Run EXOStream.setToken("<bearer>") then EXOStream.connect().');
      return false;
    }

    ensureConsumer();
    let base;
    try {
      base = await resolveBase();
    } catch {
      base = normalizeUrl(state.url);
    }

    try {
      await subscribe(base);
    } catch (error) {
      warn('subscribe failed:', error.message);
      schedule();
      return false;
    }

    const controller = new AbortController();
    state.abort = controller;

    const query = new URLSearchParams({
      consumer: state.consumerId,
      wait: '250',
      max_idle_s: '25',
      format: 'ndjson',
    });

    let res;
    try {
      res = await fetch(base + '/stream?' + query.toString(), {
        headers: {
          Accept: 'application/x-ndjson',
          ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
        },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error('stream HTTP ' + res.status);
    } catch (error) {
      if (state.abort === controller) state.abort = null;
      if (error && error.name === 'AbortError') return false;
      if (state.manualStop) return false;
      state.connected = false;
      warn('stream lost:', error.message);
      schedule();
      return false;
    }

    state.connected = true;
    state.retry = 0;
    log('live on', state.area, 'at', base);
    void pump(res.body, controller);
    return true;
  }

  async function pump(body, controller) {
    try {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let index = buffer.indexOf('\n');
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line) {
            try { ingest(JSON.parse(line)); } catch { /* partial or keepalive line */ }
          }
          index = buffer.indexOf('\n');
        }
      }
      throw new Error('stream closed');
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      if (state.manualStop) return;
      state.connected = false;
      warn('stream lost:', error.message);
      schedule();
    } finally {
      if (state.abort === controller) state.abort = null;
    }
  }

  function disconnect() {
    state.manualStop = true;
    state.connected = false;
    clearTimeout(state.timer);
    clearTimeout(state.idleTimer);
    if (state.abort) {
      try { state.abort.abort(); } catch { /* ignore */ }
      state.abort = null;
    }
    setMode('idle');
    log('disconnected');
  }

  function persist() {
    storageSet({
      [STORE_KEY]: {
        url: state.url,
        token: state.token,
        area: state.area,
        principal: state.principal,
        scopes: state.scopes,
      },
    });
  }

  function config(partial) {
    const next = partial || {};
    if (next.url != null) {
      state.url = normalizeUrl(next.url);
      state.base = '';
    }
    if (typeof next.token === 'string') state.token = next.token.trim();
    if (next.area) state.area = asText(next.area, DEFAULT_AREA);
    if (next.principal) state.principal = asText(next.principal, DEFAULT_PRINCIPAL);
    if (Array.isArray(next.scopes)) state.scopes = next.scopes.map(String);
    persist();
    return status();
  }

  function status() {
    return {
      url: state.url,
      base: state.base || state.url,
      area: state.area,
      principal: state.principal,
      scopes: state.scopes.slice(),
      connected: state.connected,
      mode: state.mode,
      events: state.events,
      consumerId: state.consumerId,
      lastEventAgoMs: state.lastEventAt
        ? Math.round(performance.now() - state.lastEventAt)
        : null,
      hasToken: Boolean(state.token),
    };
  }

  function onEvent(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  async function load() {
    if (state.loaded) return;
    state.loaded = true;

    const saved = await storageGet([STORE_KEY]);
    const cfg = (saved && saved[STORE_KEY]) || {};
    if (cfg.url) state.url = normalizeUrl(cfg.url);
    if (typeof cfg.token === 'string') state.token = cfg.token;
    if (cfg.area) state.area = asText(cfg.area, DEFAULT_AREA);
    if (cfg.principal) state.principal = asText(cfg.principal, DEFAULT_PRINCIPAL);
    if (Array.isArray(cfg.scopes) && cfg.scopes.length) {
      state.scopes = cfg.scopes.map(String);
    }

    if (typeof window.EXO_STREAM_URL === 'string' && window.EXO_STREAM_URL) {
      state.url = normalizeUrl(window.EXO_STREAM_URL);
      state.base = '';
    }
    if (typeof window.EXO_STREAM_TOKEN === 'string' && window.EXO_STREAM_TOKEN) {
      state.token = window.EXO_STREAM_TOKEN;
    }

    if (state.token && !state.connected && !state.connectPromise) {
      log('adapter ready; connecting to', state.url);
      connect();
    } else if (!state.token) {
      log('adapter ready; no token yet');
      log('set it once with: EXOStream.setToken("<bearer>"); EXOStream.connect()');
    }
  }

  window.addEventListener('pagehide', disconnect);

  window.EXOStream = Object.freeze({
    version: '1.0.0',
    defaultUrl: DEFAULT_URL,
    connect,
    disconnect,
    config,
    setToken(token) {
      config({ token });
      return status();
    },
    onEvent,
    status,
    ingest,
  });

  load();
})();
