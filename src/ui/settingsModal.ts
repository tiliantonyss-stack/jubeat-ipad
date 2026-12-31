import type { MarkerSkin, UserSettings } from '../types/game';
import { AudioEngine } from '../audio/audioEngine';
import { drawMarker, MARKER_SKIN_INFO } from '../engine/markers';

export function openSettingsModal(
  initialSettings: UserSettings,
  audio: AudioEngine,
  onSave: (updated: UserSettings) => void,
  onClose?: (updated: UserSettings) => void,
  onReanalyzeCustomTracks?: () => Promise<number>,
): void {
  const draft: UserSettings = { ...initialSettings };

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  backdrop.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="Settings and Calibration">
      <div class="modal-header">
        <h2 class="modal-title">MARKER / EQ CALIBRATION</h2>
        <button class="btn btn-icon" id="close-settings" aria-label="Close">X</button>
      </div>

      <section class="section-card">
        <div class="section-heading">Marker Skin</div>
        <div class="skin-grid">
          ${MARKER_SKIN_INFO.map(
            (skin) => `
              <button type="button" class="skin-option ${draft.markerSkin === skin.id ? 'active' : ''}" data-skin="${skin.id}">
                <canvas width="132" height="132" data-skin-canvas="${skin.id}"></canvas>
                <span class="skin-option-name">${skin.name}</span>
              </button>
            `,
          ).join('')}
        </div>
      </section>

      <section class="section-card">
        <div class="section-heading">Audio-Visual Offset Calibration</div>
        <div class="setting-row">
          <div>
            <label for="offset-slider">Manual Offset</label>
            <div class="setting-hint">Positive delays markers (for Bluetooth headphones); negative advances markers.</div>
          </div>
          <div class="range-control">
            <input type="range" id="offset-slider" min="-250" max="250" step="5" value="${draft.audioOffsetMs}" />
            <span class="range-value" id="offset-val">${formatOffset(draft.audioOffsetMs)}</span>
          </div>
        </div>

        <div class="cal-pad">
          <div style="display:flex;gap:8px;width:100%;justify-content:space-between;align-items:center;">
            <strong style="font-size:12px;font-family:var(--font-mono);letter-spacing:0.08em;color:#eef2fb;">TAP SYNC WIZARD (120 BPM)</strong>
            <button type="button" class="btn" id="cal-toggle">START CLICK</button>
          </div>
          <button type="button" class="cal-tap-btn" id="cal-tap" disabled>
            TAP ON EVERY BEAT (OR SPACE)
          </button>
          <div class="cal-readout" id="cal-readout">
            Press "Start Metronome" and tap in sync with 8+ clicks to auto-measure iPad / headphone latency.
          </div>
          <button type="button" class="btn btn-primary" id="cal-apply" style="display:none;">
            Apply Measured Offset
          </button>
        </div>
      </section>

      <section class="section-card">
        <div class="section-heading">Audio & Feedback</div>
        <div class="setting-row">
          <div>
            <label>Speaker & Audio Check</label>
            <div class="setting-hint" id="audio-status-hint">Verify Web Audio output on your Mac or iPad speakers</div>
          </div>
          <button type="button" class="btn" id="btn-test-sound">TEST SOUND</button>
        </div>
        <div class="setting-row">
          <label for="music-vol">Music Volume</label>
          <div class="range-control">
            <input type="range" id="music-vol" min="0" max="100" step="5" value="${Math.round(draft.musicVolume * 100)}" />
            <span class="range-value" id="music-vol-val">${Math.round(draft.musicVolume * 100)}%</span>
          </div>
        </div>
        <div class="setting-row">
          <label for="sfx-vol">SFX & Clap Volume</label>
          <div class="range-control">
            <input type="range" id="sfx-vol" min="0" max="100" step="5" value="${Math.round(draft.sfxVolume * 100)}" />
            <span class="range-value" id="sfx-vol-val">${Math.round(draft.sfxVolume * 100)}%</span>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <label for="tap-sfx-toggle">Panel Tap SFX</label>
            <div class="setting-hint">Tactile switch click sound whenever you tap a panel</div>
          </div>
          <input type="checkbox" id="tap-sfx-toggle" ${draft.tapSfxEnabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:#00f0ff;" />
        </div>
        <div class="setting-row">
          <div>
            <label for="clap-toggle">Note Clap Assist</label>
            <div class="setting-hint">Plays a crisp clap exactly on every chart note beat</div>
          </div>
          <input type="checkbox" id="clap-toggle" ${draft.clapAssistEnabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:#00f0ff;" />
        </div>
        <div class="setting-row">
          <div>
            <label for="key-hints-toggle">Desktop 4×4 Key Hints</label>
            <div class="setting-hint">Show 1234 / QWER / ASDF / ZXCV labels on panels</div>
          </div>
          <input type="checkbox" id="key-hints-toggle" ${draft.showKeyHints ? 'checked' : ''} style="width:20px;height:20px;accent-color:#00f0ff;" />
        </div>
        ${
          onReanalyzeCustomTracks
            ? `<div class="setting-row">
                 <div>
                   <label>Re-Analyze Imported Music</label>
                   <div class="setting-hint" id="reanalyze-hint">Re-run v2 musical analyzer & sync bundled patterns for all custom songs</div>
                 </div>
                 <button type="button" class="btn" id="btn-reanalyze-all">RE-ANALYZE</button>
               </div>`
            : ''
        }
      </section>

      <div style="display:flex;justify-content:flex-end;gap:10px;">
        <button class="btn btn-primary" id="save-close">APPLY & CLOSE</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const offsetSlider = backdrop.querySelector<HTMLInputElement>('#offset-slider')!;
  const offsetVal = backdrop.querySelector<HTMLElement>('#offset-val')!;
  const musicVolSlider = backdrop.querySelector<HTMLInputElement>('#music-vol')!;
  const musicVolVal = backdrop.querySelector<HTMLElement>('#music-vol-val')!;
  const sfxVolSlider = backdrop.querySelector<HTMLInputElement>('#sfx-vol')!;
  const sfxVolVal = backdrop.querySelector<HTMLElement>('#sfx-vol-val')!;
  const tapSfxToggle = backdrop.querySelector<HTMLInputElement>('#tap-sfx-toggle')!;
  const clapToggle = backdrop.querySelector<HTMLInputElement>('#clap-toggle')!;
  const keyHintsToggle = backdrop.querySelector<HTMLInputElement>('#key-hints-toggle')!;

  const commit = () => {
    audio.setVolumes(draft.musicVolume, draft.sfxVolume);
    onSave({ ...draft });
  };

  // Marker Skin buttons + live animated preview loop
  const skinButtons = backdrop.querySelectorAll<HTMLButtonElement>('[data-skin]');
  skinButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.markerSkin = btn.dataset.skin as MarkerSkin;
      skinButtons.forEach((b) => b.classList.toggle('active', b === btn));
      commit();
    });
  });

  const previewCanvases: { skin: MarkerSkin; ctx: CanvasRenderingContext2D; size: number }[] = [];
  backdrop.querySelectorAll<HTMLCanvasElement>('[data-skin-canvas]').forEach((c) => {
    const ctx = c.getContext('2d');
    if (ctx) {
      previewCanvases.push({
        skin: c.dataset.skinCanvas as MarkerSkin,
        ctx,
        size: c.width,
      });
    }
  });

  let previewRaf: number | null = null;
  const renderPreviews = (tPerf: number) => {
    const cycleMs = 950;
    const progress = ((tPerf % cycleMs) / cycleMs) * 1.25;
    for (const item of previewCanvases) {
      item.ctx.clearRect(0, 0, item.size, item.size);
      drawMarker(item.ctx, item.skin, 4, 4, item.size - 8, progress);
    }
    previewRaf = requestAnimationFrame(renderPreviews);
  };
  previewRaf = requestAnimationFrame(renderPreviews);

  // Sliders & toggles
  offsetSlider.addEventListener('input', () => {
    draft.audioOffsetMs = parseInt(offsetSlider.value, 10);
    offsetVal.textContent = formatOffset(draft.audioOffsetMs);
    commit();
  });

  musicVolSlider.addEventListener('input', () => {
    draft.musicVolume = parseInt(musicVolSlider.value, 10) / 100;
    musicVolVal.textContent = `${musicVolSlider.value}%`;
    commit();
  });

  sfxVolSlider.addEventListener('input', () => {
    draft.sfxVolume = parseInt(sfxVolSlider.value, 10) / 100;
    sfxVolVal.textContent = `${sfxVolSlider.value}%`;
    commit();
  });

  tapSfxToggle.addEventListener('change', () => {
    draft.tapSfxEnabled = tapSfxToggle.checked;
    commit();
  });

  clapToggle.addEventListener('change', () => {
    draft.clapAssistEnabled = clapToggle.checked;
    commit();
  });

  keyHintsToggle.addEventListener('change', () => {
    draft.showKeyHints = keyHintsToggle.checked;
    commit();
  });

  const testSoundBtn = backdrop.querySelector<HTMLButtonElement>('#btn-test-sound');
  const audioStatusHint = backdrop.querySelector<HTMLElement>('#audio-status-hint');
  testSoundBtn?.addEventListener('click', async () => {
    await audio.unlock();
    audio.setVolumes(draft.musicVolume, Math.max(0.3, draft.sfxVolume));
    audio.playResultFanfare(true);
    const htmlOk = await audio.playHtmlAudioTestBeep();
    if (audioStatusHint) {
      const errNote = audio.getLastIosAudioError() ? ` (${audio.getLastIosAudioError()})` : '';
      audioStatusHint.textContent = `AudioContext: ${audio.getState().toUpperCase()} (${audio.getSampleRate()} Hz) · iOS Playback: ${audio.isUnlocked() ? 'UNLOCKED' : 'BLOCKED' + errNote} · HTML Audio: ${htmlOk ? 'OK' : 'FAIL'}`;
    }
  });

  const reanalyzeBtn = backdrop.querySelector<HTMLButtonElement>('#btn-reanalyze-all');
  const reanalyzeHint = backdrop.querySelector<HTMLElement>('#reanalyze-hint');
  if (reanalyzeBtn && onReanalyzeCustomTracks) {
    reanalyzeBtn.addEventListener('click', async () => {
      reanalyzeBtn.disabled = true;
      reanalyzeBtn.textContent = 'ANALYZING...';
      if (reanalyzeHint) reanalyzeHint.textContent = 'Analyzing stored custom tracks with v2 musical engine...';
      try {
        const count = await onReanalyzeCustomTracks();
        if (reanalyzeHint) {
          reanalyzeHint.textContent = `Upgraded ${count} custom track(s) and saved hashes to Pattern Vault!`;
        }
      } catch (err) {
        if (reanalyzeHint) reanalyzeHint.textContent = `Error: ${(err as Error).message}`;
      } finally {
        reanalyzeBtn.disabled = false;
        reanalyzeBtn.textContent = 'RE-ANALYZE';
      }
    });
  }

  // ==================== INTERACTIVE CALIBRATION WIZARD ====================
  const calToggleBtn = backdrop.querySelector<HTMLButtonElement>('#cal-toggle')!;
  const calTapBtn = backdrop.querySelector<HTMLButtonElement>('#cal-tap')!;
  const calReadout = backdrop.querySelector<HTMLElement>('#cal-readout')!;
  const calApplyBtn = backdrop.querySelector<HTMLButtonElement>('#cal-apply')!;

  const BEAT_SEC = 0.5; // 120 BPM
  let calRunning = false;
  let calOriginCtxTime = 0;
  let calNextBeatIdx = 0;
  let calTimerId: number | null = null;
  let calVisualRaf: number | null = null;
  let calSamples: number[] = [];
  let measuredOffsetMs: number | null = null;

  const stopCalibration = () => {
    calRunning = false;
    if (calTimerId !== null) {
      window.clearInterval(calTimerId);
      calTimerId = null;
    }
    if (calVisualRaf !== null) {
      cancelAnimationFrame(calVisualRaf);
      calVisualRaf = null;
    }
    calTapBtn.classList.remove('beat-flash');
    calTapBtn.disabled = true;
    calToggleBtn.textContent = 'START CLICK';
  };

  const startCalibration = async () => {
    await audio.unlock();
    const ctx = audio.getContext();
    calRunning = true;
    calSamples = [];
    measuredOffsetMs = null;
    calApplyBtn.style.display = 'none';
    calTapBtn.disabled = false;
    calToggleBtn.textContent = 'STOP CLICK';
    calReadout.textContent = 'Listening... Tap steadily on each click (0 / 8 taps)';

    calOriginCtxTime = ctx.currentTime + 0.15;
    calNextBeatIdx = 0;

    const scheduleAhead = () => {
      if (!calRunning) return;
      const now = ctx.currentTime;
      while (calOriginCtxTime + calNextBeatIdx * BEAT_SEC < now + 0.25) {
        const beatTime = calOriginCtxTime + calNextBeatIdx * BEAT_SEC;
        audio.playMetronomeClick(calNextBeatIdx % 4 === 0, beatTime);
        calNextBeatIdx++;
      }
    };

    scheduleAhead();
    calTimerId = window.setInterval(scheduleAhead, 60);

    const flashLoop = () => {
      if (!calRunning) return;
      const elapsed = ctx.currentTime - calOriginCtxTime;
      if (elapsed >= -0.04) {
        const phase = ((elapsed % BEAT_SEC) + BEAT_SEC) % BEAT_SEC;
        const nearBeat = phase < 0.08 || phase > BEAT_SEC - 0.04;
        calTapBtn.classList.toggle('beat-flash', nearBeat);
      }
      calVisualRaf = requestAnimationFrame(flashLoop);
    };
    calVisualRaf = requestAnimationFrame(flashLoop);
  };

  const recordCalibrationTap = () => {
    if (!calRunning) return;
    const ctx = audio.getContext();
    const elapsed = ctx.currentTime - calOriginCtxTime;
    const nearestBeat = Math.round(elapsed / BEAT_SEC);
    const deltaMs = (elapsed - nearestBeat * BEAT_SEC) * 1000;
    if (Math.abs(deltaMs) > 240) return;

    calSamples.push(deltaMs);
    if (calSamples.length > 16) calSamples.shift();

    // Trimmed mean when >= 6 taps to reject accidental jitter
    const sorted = [...calSamples].sort((a, b) => a - b);
    const trimmed =
      sorted.length >= 6 ? sorted.slice(1, sorted.length - 1) : sorted;
    const avg = trimmed.reduce((acc, v) => acc + v, 0) / trimmed.length;
    // Snap to 5ms increment clamped to [-250, 250]
    measuredOffsetMs = Math.max(-250, Math.min(250, Math.round(avg / 5) * 5));

    calReadout.textContent = `Taps: ${calSamples.length} · Measured latency: ${formatOffset(measuredOffsetMs)} (raw ${Math.round(avg)}ms)`;
    if (calSamples.length >= 4) {
      calApplyBtn.style.display = 'inline-flex';
      calApplyBtn.textContent = `Apply ${formatOffset(measuredOffsetMs)} Offset`;
    }
  };

  calToggleBtn.addEventListener('click', () => {
    if (calRunning) stopCalibration();
    else void startCalibration();
  });

  calTapBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    recordCalibrationTap();
  });

  calApplyBtn.addEventListener('click', () => {
    if (measuredOffsetMs === null) return;
    draft.audioOffsetMs = measuredOffsetMs;
    offsetSlider.value = String(measuredOffsetMs);
    offsetVal.textContent = formatOffset(measuredOffsetMs);
    commit();
    stopCalibration();
    calReadout.textContent = `Applied ${formatOffset(measuredOffsetMs)}! You can fine-tune anytime.`;
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Space' && calRunning && !e.repeat) {
      e.preventDefault();
      recordCalibrationTap();
    } else if (e.key === 'Escape') {
      close();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  const close = () => {
    stopCalibration();
    if (previewRaf !== null) cancelAnimationFrame(previewRaf);
    window.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
    onClose?.({ ...draft });
  };

  backdrop.querySelector('#close-settings')?.addEventListener('click', close);
  backdrop.querySelector('#save-close')?.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}

function formatOffset(ms: number): string {
  return `${ms >= 0 ? '+' : ''}${ms}ms`;
}
