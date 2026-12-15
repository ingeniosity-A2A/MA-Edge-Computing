(() => {
"use strict";

// Bridge protocol: ready, pause/play, seek. The console owns the ledger;
// this scanner reads a same-origin snapshot of it and keeps its own view state.
let visible = window.parent === window;

addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  if (e.data === "lab:pause") visible = false;
  if (e.data === "lab:play") { visible = true; loadJob(); }
  if (e.data && e.data.type === "seek") {
    if (typeof e.data.blockIndex === "number") selectBlock(e.data.blockIndex);
    else if (Number.isFinite(e.data.t)) seekToTime(e.data.t);
  }
});

// State
let job = null;
let selectedBlock = 0;
let currentKey = null;
let loading = false;

async function readEntries() {
  // Prefer the live console ledger: client-side refactor jobs live there.
  try {
    if (window.parent !== window && typeof window.parent.__ledgerSnapshot === "function") {
      const entries = window.parent.__ledgerSnapshot();
      if (Array.isArray(entries) && entries.length) return entries;
    }
  } catch (_) { /* fall through to the server ledger */ }
  const res = await fetch("/ledger");
  const data = await res.json();
  return Array.isArray(data.entries) ? data.entries : [];
}

function jobsFrom(entries) {
  return entries.filter((e) => {
    if (!e || (e.op !== "repack" && e.op !== "refactor")) return false;
    const rows = e.evidence?.rows ?? e.rows;
    return Array.isArray(rows);
  });
}

function normalizeRow(row, index) {
  const value = row && typeof row === "object" ? row : { value: row };
  const id = value.id || value.path || `B${index + 1}`;
  const hasMatch = typeof value.match === "boolean";
  const digest = value.digest ?? value.sha256 ?? null;
  const reference = value.reference ?? null;
  let status;
  if (hasMatch && !value.match) status = "deviates";
  else if (digest != null && reference == null) status = "review";
  else if (digest != null && reference != null) status = digest === reference ? "matched" : "review";
  else if (hasMatch) status = "matched";
  else status = "deviates";
  return { ...value, id, status };
}

function applyJob(entry) {
  const rawRows = entry.evidence?.rows ?? entry.rows;
  const rows = rawRows.map(normalizeRow);
  const parity = entry.evidence?.parity ?? entry.parity ?? null;
  job = {
    seq: entry.seq,
    t: entry.t,
    verdict: entry.verdict,
    parity,
    rows,
  };
  currentKey = `${entry.seq}:${rawRows.length}:${entry.verdict ?? ""}:${parity}`;
  document.getElementById("jobId").textContent = `Job #${job.seq}`;
  document.getElementById("jobRef").textContent =
    `Lane R · ${job.rows.length} block${job.rows.length === 1 ? "" : "s"}` +
    (parity === true ? " · parity pass" : parity === false ? " · parity fail" : "");
  renderGrid();
}

async function loadJob() {
  if (loading) return;
  loading = true;
  try {
    const entries = await readEntries();
    const jobs = jobsFrom(entries);
    const latest = jobs[jobs.length - 1];
    if (!latest) {
      job = null;
      currentKey = null;
      document.getElementById("jobId").textContent = "No job";
      document.getElementById("jobRef").textContent = "No repack jobs in ledger";
      document.getElementById("blockCount").textContent = "0 blocks";
      document.getElementById("grid").innerHTML = '<div class="empty">No repack jobs in ledger.</div>';
      document.getElementById("clauseList").innerHTML = '<div class="empty">Select a block to inspect alignment.</div>';
      return;
    }
    const rawRows = latest.evidence?.rows ?? latest.rows;
    const parity = latest.evidence?.parity ?? latest.parity ?? null;
    const key = `${latest.seq}:${rawRows.length}:${latest.verdict ?? ""}:${parity}`;
    if (key === currentKey && job) return;
    applyJob(latest);
  } catch (err) {
    console.warn("Scanner: ledger read failed", err);
  } finally {
    loading = false;
  }
}

function renderGrid() {
  const grid = document.getElementById("grid");
  grid.innerHTML = "";
  if (!job) return;

  document.getElementById("blockCount").textContent = `${job.rows.length} blocks`;

  job.rows.forEach((row, i) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "tile";
    tile.dataset.index = i;
    tile.classList.add(row.status);
    const full = row.path || row.id || `B${i + 1}`;
    tile.textContent = row.id && row.id.length <= 6 ? row.id : `B${i + 1}`;
    tile.title = full;
    tile.setAttribute("aria-label", `${full}: ${row.status}`);
    tile.addEventListener("click", () => selectBlock(i));
    grid.appendChild(tile);
  });

  if (job.rows.length > 0) selectBlock(0);
}

function selectBlock(index) {
  if (!job || !job.rows[index]) return;
  selectedBlock = index;
  document.querySelectorAll(".tile").forEach((t) => {
    const active = Number(t.dataset.index) === index;
    t.classList.toggle("active", active);
    t.setAttribute("aria-current", active ? "true" : "false");
  });
  renderPositions(job.rows[index], index);
}

function statusName(status) {
  return status === "deviates" ? "Deviates" : status === "review" ? "Review" : "Matched";
}

function displayValue(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (value === undefined) return "—";
  return String(value);
}

function renderPositions(row, index) {
  const list = document.getElementById("clauseList");
  list.innerHTML = "";

  const rowEl = document.createElement("div");
  rowEl.className = "clause-row";

  const label = document.createElement("div");
  label.className = "clause-label";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = row.path || row.id || `Block ${index + 1}`;
  const status = document.createElement("span");
  status.className = "status";
  status.textContent = statusName(row.status);
  label.append(name, status);

  const value = document.createElement("div");
  value.className = "block-value";
  value.textContent = displayValue(row.value);

  const sliderTrack = document.createElement("div");
  sliderTrack.className = "slider-track";

  const repackedIndex = Number.isInteger(row.repackedIndex) ? row.repackedIndex : index;
  const repackedCount = Number.isInteger(row.repackedCount) ? row.repackedCount : job.rows.length;
  const redlinePos = Math.max(4, Math.min(96, ((repackedIndex + 1) / Math.max(repackedCount, 1)) * 100));
  const hasSource = Number.isInteger(row.sourceIndex);
  const sourceCount = Number.isInteger(row.sourceCount) ? row.sourceCount : job.rows.length;
  const draftPos = hasSource
    ? Math.max(4, Math.min(96, ((row.sourceIndex + 1) / Math.max(sourceCount, 1)) * 100))
    : null;

  if (draftPos != null) {
    const draftMark = document.createElement("div");
    draftMark.className = "marker draft";
    draftMark.style.left = `${draftPos}%`;
    sliderTrack.appendChild(draftMark);
  }
  const redlineMark = document.createElement("div");
  redlineMark.className = "marker redline";
  redlineMark.style.left = `${redlinePos}%`;
  sliderTrack.appendChild(redlineMark);
  if (draftPos != null) {
    const rangeLine = document.createElement("div");
    rangeLine.className = "range-line";
    rangeLine.style.left = `${Math.min(draftPos, redlinePos)}%`;
    rangeLine.style.width = `${Math.abs(redlinePos - draftPos)}%`;
    sliderTrack.appendChild(rangeLine);
  }

  const values = document.createElement("div");
  values.className = "slider-values";
  const left = document.createElement("span");
  left.textContent = hasSource ? `source #${row.sourceIndex + 1}` : "source —";
  const arrow = document.createElement("span");
  arrow.textContent = "→";
  const right = document.createElement("span");
  right.textContent = `repacked #${repackedIndex + 1}`;
  values.append(left, arrow, right);

  const meta = document.createElement("div");
  meta.className = "block-meta";
  const digest = row.digest ?? row.sha256 ?? null;
  meta.textContent =
    `type ${row.type ?? "—"} · digest ${digest ? String(digest).slice(0, 12) : "—"}` +
    ` · ref ${row.reference ? String(row.reference).slice(0, 12) : "—"}`;

  rowEl.append(label, value, sliderTrack, values, meta);
  list.appendChild(rowEl);
}

async function seekToTime(t) {
  if (!job) await loadJob();
  if (!job) return;
  const entries = await readEntries();
  const jobs = jobsFrom(entries);
  let best = null;
  for (const e of jobs) {
    if (!Number.isFinite(e.t)) continue;
    if (e.t <= t && (!best || e.t > best.t)) best = e;
  }
  if (best && best.seq !== job.seq) {
    applyJob(best);
    return;
  }
  const times = entries.map((e) => e.t).filter(Number.isFinite);
  if (times.length > 1 && job.rows.length) {
    const t0 = Math.min(...times), t1 = Math.max(...times);
    const frac = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 0;
    selectBlock(Math.min(job.rows.length - 1, Math.floor(frac * job.rows.length)));
  }
}

function render() {
  if (!visible) return;
  loadJob();
}

render();
setInterval(() => { if (visible) loadJob(); }, 1500);
if (window.parent !== window)
  parent.postMessage({ type: "ready", source: "scanner" }, location.origin);
})();
