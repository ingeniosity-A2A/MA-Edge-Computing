(() => {
  'use strict';

  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ava007-sidepanel') : null;
  const spTabs = Array.from(document.querySelectorAll('[data-sp-tab]'));
  const spPanes = {
    gateway: document.getElementById('pane-gateway'),
    wave: document.getElementById('pane-wave'),
    scroll: document.getElementById('pane-scroll'),
  };

  function selectTab(tabId) {
    spTabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.spTab === tabId)));
    Object.entries(spPanes).forEach(([k, el]) => { if (el) el.hidden = k !== tabId; });
  }
  spTabs.forEach((t) => t.addEventListener('click', () => selectTab(t.dataset.spTab)));

  const gwApertureUrl = document.getElementById('gw-aperture-url');
  const gwApertureModel = document.getElementById('gw-aperture-model');
  const gwApertureStatus = document.getElementById('gw-aperture-status');
  const gwNutrientMode = document.getElementById('gw-nutrient-mode');
  const gwNutrientKey = document.getElementById('gw-nutrient-key');
  const gwNutrientStatus = document.getElementById('gw-nutrient-status');

  document.getElementById('btn-bind-aperture').addEventListener('click', () => {
    const url = gwApertureUrl.value.trim() || 'http://ai/v1/chat/completions';
    const model = gwApertureModel.value.trim() || 'empero-ai/Qwythos-9B-v2-GGUF:MTP-Q4_K_M';
    if (bc) bc.postMessage({ type: 'BIND_GATEWAY', url, model, auth: '', label: 'Aperture Gateway', sub: `→ ${model.split('/').pop()}` });
    gwApertureStatus.textContent = `BOUND · ${url}`;
  });

  document.getElementById('btn-copy-aperture').addEventListener('click', (e) => {
    const base = (gwApertureUrl.value.trim() || 'http://ai/v1').replace(/\/chat\/completions$/, '');
    if (navigator.clipboard) navigator.clipboard.writeText(`export OPENAI_BASE_URL="${base}"`).catch(() => {});
    e.currentTarget.textContent = 'Copied ✓';
    setTimeout(() => { e.currentTarget.textContent = 'Copy Env'; }, 1200);
  });

  document.getElementById('btn-bind-nutrient').addEventListener('click', () => {
    const url = gwNutrientMode.value;
    const key = gwNutrientKey.value.trim();
    if (bc) bc.postMessage({ type: 'BIND_GATEWAY', url, auth: key ? `Bearer ${key}` : '', label: 'NUTRIENT.io DWS', sub: '→ DWS Gateway' });
    gwNutrientStatus.textContent = `BOUND · ${url}`;
  });

  document.getElementById('btn-copy-nutrient').addEventListener('click', (e) => {
    const url = gwNutrientMode.value;
    if (navigator.clipboard) navigator.clipboard.writeText(`curl -X POST "${url}" -H "Authorization: Bearer \${NUTRIENT_API_KEY}"`).catch(() => {});
    e.currentTarget.textContent = 'Copied ✓';
    setTimeout(() => { e.currentTarget.textContent = 'Copy cURL'; }, 1200);
  });

  document.getElementById('demo-fire').addEventListener('click', () => {
    if (bc) bc.postMessage({
      type: 'FIRE_WAVE',
      palette: document.getElementById('tPal').value || 'aurora',
      duration: Number(document.getElementById('tDur').value) || 680,
      intensity: Number(document.getElementById('tInt').value) || 1.0,
    });
  });

  const likeBtn = document.getElementById('demo-like');
  likeBtn.addEventListener('click', () => {
    const on = likeBtn.getAttribute('aria-pressed') !== 'true';
    likeBtn.setAttribute('aria-pressed', String(on));
    const span = likeBtn.querySelector('span');
    span.textContent = String(Number(span.textContent) + (on ? 1 : -1));
  });

  const statusBtn = document.getElementById('demo-status');
  const STATUS_LIST = ['Online', 'Away', 'Busy'];
  statusBtn.addEventListener('click', () => {
    const next = (Number(statusBtn.dataset.i) + 1) % STATUS_LIST.length;
    statusBtn.dataset.i = String(next);
    statusBtn.querySelector('span').textContent = STATUS_LIST[next];
  });

  function applyTweaks() {
    const duration = Number(document.getElementById('tDur').value);
    const intensity = Number(document.getElementById('tInt').value);
    const easing = document.getElementById('tEase').value;
    const pal = document.getElementById('tPal').value;
    document.getElementById('tDurOut').textContent = duration ? `${duration} ms` : 'auto';
    document.getElementById('tIntOut').textContent = intensity.toFixed(1);
    document.getElementById('tCode').textContent = `setWaveDefaults({ duration: ${duration || 'auto'}, intensity: ${intensity.toFixed(1)}, easing: '${easing}' })${pal ? `\n// palette: '${pal}'` : ''}`;
  }
  ['tDur', 'tInt', 'tEase', 'tPal'].forEach((id) => document.getElementById(id).addEventListener('input', applyTweaks));
  applyTweaks();

  const stViewport = document.getElementById('st-viewport');
  const stLog = document.getElementById('st-log');
  stViewport.textContent = `${window.innerWidth}×${window.innerHeight}`;
  document.getElementById('st-snap').addEventListener('click', () => {
    const li = document.createElement('li');
    li.innerHTML = `<b>Panel Snap · ${new Date().toLocaleTimeString()}</b><span>${window.innerWidth}×${window.innerHeight}</span>`;
    stLog.prepend(li);
  });
  document.getElementById('st-clear').addEventListener('click', () => {
    stLog.innerHTML = '<li><b>Cleared</b><span>0 px</span></li>';
  });
})();
