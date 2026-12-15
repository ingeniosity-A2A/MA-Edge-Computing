// The sight-glass: the oil-gauge component drives the audio clock and reports
// ledger-relative time to the dial. Scrub and play/pause are written to the
// ledger so transport actions are part of the machine's memory, not UI noise.
import { OilSightGlassProgress } from "./oil.js";

export function mountTransport({ gaugeEl, audioEl, ledger, onTime } = {}) {
  if (!gaugeEl) return null;

  const oil = window.__oil ?? {};
  const shadow = gaugeEl.shadowRoot ?? gaugeEl.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${(oil.css ?? "").replace(/:root\s*\{/, ":host {")}</style>${oil.markup ?? ""}`;
  const root = shadow.querySelector(".oil-sight-gauge");

  const playBtn = document.getElementById("transportPlay");
  const ledgerSpan = () => {
    const ts = (ledger?.entries ?? []).map((e) => e.t).filter(Number.isFinite);
    return ts.length > 1 ? [Math.min(...ts), Math.max(...ts)] : [0, 1];
  };
  const duration = () => (Number.isFinite(audioEl?.duration) && audioEl.duration > 0 ? audioEl.duration : 30);
  const note = (op, extra = {}) => ledger?.append({ op, lane: "transport", verdict: "pass", raw: op, ...extra });

  let progress = 0;
  let raf = 0;

  const report = () => {
    const [t0, t1] = ledgerSpan();
    onTime?.(t0 + progress * (t1 - t0));
  };

  let gauge = null;
  if (root) {
    gauge = new OilSightGlassProgress(root, {
      duration: duration(),
      onScrubStart: () => note("scrub-start"),
      onSeek: (pct, sec) => {
        progress = pct / 100;
        if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          try { audioEl.currentTime = sec; } catch (_) { /* no source yet */ }
        }
        report();
      },
      onScrubEnd: () => { note("seek", { progress }); note("scrub-end"); },
    });
  }

  const sync = () => {
    if (audioEl && !audioEl.paused && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      progress = audioEl.currentTime / audioEl.duration;
      gauge?.setProgress(progress * 100);
      report();
      raf = requestAnimationFrame(sync);
    }
  };

  audioEl?.addEventListener("play", () => {
    gauge?.setPlaying(true);
    note("play", { progress });
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(sync);
  });
  audioEl?.addEventListener("pause", () => {
    gauge?.setPlaying(false);
    note("pause", { progress });
    cancelAnimationFrame(raf);
  });
  audioEl?.addEventListener("loadedmetadata", () => gauge?.setDuration(duration()));

  playBtn?.addEventListener("click", () => {
    if (!audioEl) return;
    if (audioEl.paused) audioEl.play().catch(() => {});
    else audioEl.pause();
  });

  gauge?.setProgress(0);
  return {
    gauge,
    seek: (p) => { progress = p; gauge?.setProgress(p * 100); report(); },
    stop: () => audioEl?.pause(),
  };
}
