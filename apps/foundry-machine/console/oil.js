export class OilSightGlassProgress {
  /**
   * @param {HTMLElement} rootElement - The `.oil-sight-gauge` container element
   * @param {Object} options
   * @param {number} [options.duration=90] - Track duration in seconds (for tooltip formatting)
   * @param {number} [options.tickCount=41] - Number of laser-etched calibration ticks
   * @param {number} [options.bubbleCount=18] - Number of rising micro-bubbles inside oil
   * @param {Function} [options.onSeek] - Callback(percent, timeInSeconds) on click/drag
   * @param {Function} [options.onScrubStart] - Optional callback when drag begins
   * @param {Function} [options.onScrubEnd] - Optional callback when drag ends
   */
  constructor(rootElement, options = {}) {
    if (!rootElement) {
      throw new Error("OilSightGlassProgress requires a valid root element.");
    }

    this.root = rootElement;
    this.tube = rootElement.querySelector(".sight-tube");
    this.bubblesLayer = rootElement.querySelector(".oil-bubbles");
    this.ticksLayer = rootElement.querySelector(".sight-ticks");
    this.tooltip = rootElement.querySelector(".pig-tooltip");

    this.options = {
      duration: options.duration ?? 90,
      tickCount: options.tickCount ?? 41,
      bubbleCount: options.bubbleCount ?? 18,
      onSeek: typeof options.onSeek === "function" ? options.onSeek : null,
      onScrubStart:
        typeof options.onScrubStart === "function"
          ? options.onScrubStart
          : null,
      onScrubEnd:
        typeof options.onScrubEnd === "function" ? options.onScrubEnd : null
    };

    this.state = {
      progress: 0,
      isPlaying: false,
      isDragging: false,
      duration: this.options.duration
    };

    this._renderTicks();
    this._renderMicroBubbles();
    this._bindEvents();
    this.setProgress(0);
  }

  /**
   * Public API: Set oil fill progress from 0 to 100.
   * @param {number} percent
   */
  setProgress(percent) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    this.state.progress = clamped;
    this.root.style.setProperty("--progress", clamped.toFixed(3));
    this.root.setAttribute("aria-valuenow", Math.round(clamped));

    if (!this.state.isDragging) {
      const currentSec = (clamped / 100) * this.state.duration;
      const formatted = OilSightGlassProgress.formatTime(currentSec);
      this.tooltip.textContent = formatted;
      this.root.setAttribute("aria-valuetext", formatted);
    }
  }

  /**
   * Public API: Toggle fluid motion (micro-bubbles & meniscus shimmer).
   * @param {boolean} isPlaying
   */
  setPlaying(isPlaying) {
    this.state.isPlaying = Boolean(isPlaying);
    this.root.classList.toggle("is-playing", this.state.isPlaying);
  }

  /**
   * Public API: Update total track duration in seconds for accurate tooltips.
   * @param {number} seconds
   */
  setDuration(seconds) {
    if (Number.isFinite(seconds) && seconds > 0) {
      this.state.duration = seconds;
      this.setProgress(this.state.progress);
    }
  }

  /**
   * Generate crisp laser-etched calibration tick marks along the glass tube.
   */
  _renderTicks() {
    if (!this.ticksLayer) return;
    const fragment = document.createDocumentFragment();
    const total = this.options.tickCount;

    for (let i = 0; i < total; i++) {
      const tick = document.createElement("span");
      tick.classList.add("sight-tick");

      if (i % 10 === 0) {
        tick.classList.add("sight-tick--major");
      } else if (i % 5 === 0) {
        tick.classList.add("sight-tick--mid");
      } else {
        tick.classList.add("sight-tick--minor");
      }
      fragment.appendChild(tick);
    }

    this.ticksLayer.innerHTML = "";
    this.ticksLayer.appendChild(fragment);
  }

  /**
   * Populate subtle rising micro-bubbles inside the oil column.
   */
  _renderMicroBubbles() {
    if (!this.bubblesLayer) return;
    const fragment = document.createDocumentFragment();
    const count = this.options.bubbleCount;

    for (let i = 0; i < count; i++) {
      const bubble = document.createElement("span");
      bubble.className = "oil-bubble";

      // Deterministic organic distribution across the oil column
      const leftPct = ((i * 37 + 11) % 98) + 1;
      const sizePx = i % 3 === 0 ? 2.5 : i % 2 === 0 ? 1.8 : 1.3;
      const durationSec = 2.4 + ((i * 19) % 24) * 0.12;
      const delaySec = -((i * 0.43) % durationSec);
      const driftPx = ((i % 5) - 2) * 1.4;

      bubble.style.left = `${leftPct}%`;
      bubble.style.width = `${sizePx}px`;
      bubble.style.height = `${sizePx}px`;
      bubble.style.animationDuration = `${durationSec.toFixed(2)}s`;
      bubble.style.animationDelay = `${delaySec.toFixed(2)}s`;
      bubble.style.setProperty("--drift-x", `${driftPx.toFixed(1)}px`);

      fragment.appendChild(bubble);
    }

    this.bubblesLayer.innerHTML = "";
    this.bubblesLayer.appendChild(fragment);
  }

  /**
   * Convert pointer X coordinate into a clamped 0..100 percentage relative to the glass tube.
   */
  _getPercentFromClientX(clientX) {
    const rect = this.tube.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(100, ratio * 100));
  }

  /**
   * Update tooltip timestamp at a given percentage.
   */
  _updateTooltipAtPercent(percent) {
    const targetSec = (percent / 100) * this.state.duration;
    const formatted = OilSightGlassProgress.formatTime(targetSec);
    this.tooltip.textContent = formatted;
    this.root.setAttribute("aria-valuetext", formatted);
  }

  /**
   * Bind pointer (mouse/touch) and keyboard accessibility events.
   */
  _bindEvents() {
    const onPointerDown = (e) => {
      // Only primary button for mouse
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();

      this.state.isDragging = true;
      this.root.classList.add("is-dragging");
      this.root.setPointerCapture(e.pointerId);

      if (this.options.onScrubStart) this.options.onScrubStart();

      const pct = this._getPercentFromClientX(e.clientX);
      this.setProgress(pct);
      this._updateTooltipAtPercent(pct);

      if (this.options.onSeek) {
        this.options.onSeek(pct, (pct / 100) * this.state.duration);
      }
    };

    const onPointerMove = (e) => {
      const pct = this._getPercentFromClientX(e.clientX);

      if (this.state.isDragging) {
        this.setProgress(pct);
        this._updateTooltipAtPercent(pct);
        if (this.options.onSeek) {
          this.options.onSeek(pct, (pct / 100) * this.state.duration);
        }
      } else {
        // Update floating tooltip preview when hovering across the sight-glass
        this._updateTooltipAtPercent(pct);
      }
    };

    const onPointerUp = (e) => {
      if (!this.state.isDragging) return;
      this.state.isDragging = false;
      this.root.classList.remove("is-dragging");

      if (this.root.hasPointerCapture(e.pointerId)) {
        this.root.releasePointerCapture(e.pointerId);
      }

      if (this.options.onScrubEnd) this.options.onScrubEnd();
    };

    const onPointerLeave = () => {
      if (!this.state.isDragging) {
        // Reset tooltip back to current playback time when cursor leaves
        this._updateTooltipAtPercent(this.state.progress);
      }
    };

    // Keyboard accessibility (Left/Right arrows seek +/- 2%)
    const onKeyDown = (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const delta = e.key === "ArrowRight" ? 2 : -2;
        const nextPct = Math.max(0, Math.min(100, this.state.progress + delta));
        this.setProgress(nextPct);
        this._updateTooltipAtPercent(nextPct);
        if (this.options.onSeek) {
          this.options.onSeek(nextPct, (nextPct / 100) * this.state.duration);
        }
      }
    };

    this.root.addEventListener("pointerdown", onPointerDown);
    this.root.addEventListener("pointermove", onPointerMove);
    this.root.addEventListener("pointerup", onPointerUp);
    this.root.addEventListener("pointercancel", onPointerUp);
    this.root.addEventListener("pointerleave", onPointerLeave);
    this.root.addEventListener("keydown", onKeyDown);
  }

  /**
   * Format seconds into MM:SS string.
   * @param {number} seconds
   * @returns {string}
   */
  static formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
    const totalSec = Math.floor(seconds);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
}
