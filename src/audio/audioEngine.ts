/**
 * Encodes an AudioBuffer (mono or stereo) into a spec-valid 16-bit PCM WAV Blob URL
 * with optional leading digital silence (leadInSec) so iPadOS Safari plays it sample-accurately
 * through native HTML5 <audio playsinline> with zero MP4/AAC encoder priming offset!
 */
export function audioBufferToWavBlobUrl(buffer: AudioBuffer, leadInSec = 0): string {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const leadInFrames = Math.max(0, Math.round(leadInSec * sampleRate));
  const length = buffer.length;
  const totalFrames = leadInFrames + length;
  const dataBytes = totalFrames * channels * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(ab);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  // Leading bytes in ArrayBuffer are already zero-initialized (exact digital silence)
  const pcm = new Int16Array(ab, 44, totalFrames * channels);
  const startOffset = leadInFrames * channels;

  if (channels === 1) {
    const ch0 = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const s = Math.max(-1, Math.min(1, ch0[i]));
      pcm[startOffset + i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
  } else {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.getChannelData(1);
    for (let i = 0; i < length; i++) {
      const l = Math.max(-1, Math.min(1, ch0[i]));
      const r = Math.max(-1, Math.min(1, ch1[i]));
      const base = startOffset + i * 2;
      pcm[base] = l < 0 ? Math.round(l * 32768) : Math.round(l * 32767);
      pcm[base + 1] = r < 0 ? Math.round(r * 32768) : Math.round(r * 32767);
    }
  }

  return URL.createObjectURL(new Blob([ab], { type: 'audio/wav' }));
}

function createSynthSfxWavUrl(
  durationSec: number,
  generator: (t: number, i: number, sr: number) => number,
  sampleRate = 22050,
): string {
  const sr = sampleRate;
  const numSamples = Math.max(1100, Math.round(sr * durationSec));
  const dataBytes = numSamples * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(ab);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const pcm = new Int16Array(ab, 44, numSamples);
  for (let i = 0; i < numSamples; i++) {
    const val = Math.max(-1, Math.min(1, generator(i / sr, i, sr)));
    pcm[i] = val < 0 ? Math.round(val * 32768) : Math.round(val * 32767);
  }

  return URL.createObjectURL(new Blob([ab], { type: 'audio/wav' }));
}

export type PreviewAudioState = 'idle' | 'loading' | 'playing';

export interface PlayableAudioSource {
  buffer: AudioBuffer;
  /** Optional native media Blob URL (used for instant zero-decode Song Select chorus preview) */
  mediaUrl?: string;
}

/**
 * Pure HTML5 <audio playsinline>-backed AudioEngine with sample-exact prepended-lead-in WAV
 * gameplay playback, drift-free Phase-Locked Loop (PLL) timing, instant non-blocking demo preview,
 * and PCM-driven 60fps EQ.
 */
export class AudioEngine {
  private decodeCtx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private previewEl: HTMLAudioElement | null = null;
  private metroEl: HTMLAudioElement | null = null;
  private sfxPool: HTMLAudioElement[] = [];
  private sfxPoolCursor = 0;

  private wavUrlCache = new WeakMap<AudioBuffer, string>();
  private activeGameplayWavUrl: string | null = null;

  private sfxUrls: {
    tap: string[];
    clap: string;
    metroAccent: string;
    metroTick: string;
    metroLoop120: string;
    clearFanfare: string;
    failFanfare: string;
    stageFail: string;
    silent: string;
  } | null = null;

  private unlocked = false;
  private lastError = '';

  // Active song timing state (sample-exact continuous WAV + smooth PLL)
  private currentBuffer: AudioBuffer | null = null;
  private previewBuffer: AudioBuffer | null = null;
  private playing = false;
  private previewPlaying = false;
  private previewState: PreviewAudioState = 'idle';
  private previewToken = 0;
  private previewStateListeners = new Set<(state: PreviewAudioState) => void>();
  private pausedMediaMs: number | null = null;
  private leadInDurationMs = 1800;
  private mediaHasAdvanced = false;
  private musicToken = 0;
  private previewStopTimerId: number | null = null;
  private previewFadeTimerId: number | null = null;
  private previewFadeIntervalId: number | null = null;

  // Smooth Phase-Locked Loop (PLL) anchored to musicEl.currentTime
  private clockAnchorPerfMs = 0;
  private clockAnchorMediaMs = 0;
  private lastObservedMediaMs = -1;

  // Continuous 120 BPM Calibration Metronome PLL
  private metroRunning = false;
  private metroAnchorPerfMs = 0;
  private metroAnchorMediaMs = 0;
  private metroLastMediaMs = -1;

  private musicVolume = 0.85;
  private sfxVolume = 0.75;

  private setPreviewState(next: PreviewAudioState): void {
    if (this.previewState === next) return;
    this.previewState = next;
    for (const fn of this.previewStateListeners) {
      fn(next);
    }
  }

  getPreviewState(): PreviewAudioState {
    return this.previewState;
  }

  onPreviewStateChange(listener: (state: PreviewAudioState) => void): () => void {
    this.previewStateListeners.add(listener);
    return () => {
      this.previewStateListeners.delete(listener);
    };
  }

  private ensureDecodeContext(): AudioContext {
    if (!this.decodeCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.decodeCtx = new AudioCtx({ latencyHint: 'interactive' });
    }
    return this.decodeCtx;
  }

  private ensureSfxUrls() {
    if (this.sfxUrls) return this.sfxUrls;

    const tap = [0, 1, 2, 3].map((row) => {
      const baseFreq = 920 + (3 - row) * 95;
      return createSynthSfxWavUrl(0.06, (t) => {
        const f = baseFreq * Math.pow(0.45, Math.min(1, t / 0.04));
        const tone = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 85) * 0.55;
        const click = ((Math.sin(t * 98765) * 43758.5) % 1) * Math.exp(-t * 190) * 0.28;
        return tone + click;
      });
    });

    const clap = createSynthSfxWavUrl(0.08, (t) => {
      const noise = Math.sin(t * 43211) * Math.cos(t * 17923);
      const body = Math.sin(2 * Math.PI * (1350 - t * 9000) * t) * 0.45;
      return (noise * 0.7 + body) * Math.exp(-t * 68);
    });

    const metroAccent = createSynthSfxWavUrl(0.08, (t) => {
      return Math.sin(2 * Math.PI * 1320 * t) * Math.exp(-t * 65) * 0.75;
    });

    const metroTick = createSynthSfxWavUrl(0.08, (t) => {
      return Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 65) * 0.55;
    });

    const metroLoop120 = createSynthSfxWavUrl(
      2.0,
      (t) => {
        const beatIdx = Math.floor(t / 0.5);
        const dt = t - beatIdx * 0.5;
        if (dt > 0.075) return 0;
        const isAccent = beatIdx === 0;
        const freq = isAccent ? 1320 : 880;
        const amp = isAccent ? 0.78 : 0.58;
        return Math.sin(2 * Math.PI * freq * dt) * Math.exp(-dt * 72) * amp;
      },
      44100,
    );

    const clearFanfare = createSynthSfxWavUrl(0.65, (t) => {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      let sum = 0;
      for (let idx = 0; idx < notes.length; idx++) {
        const dt = t - idx * 0.075;
        if (dt >= 0) {
          sum += Math.sin(2 * Math.PI * notes[idx] * dt) * Math.exp(-dt * 7.5) * 0.34;
        }
      }
      return sum;
    });

    const failFanfare = createSynthSfxWavUrl(0.6, (t) => {
      const notes = [440, 392, 349.23, 329.63];
      let sum = 0;
      for (let idx = 0; idx < notes.length; idx++) {
        const dt = t - idx * 0.08;
        if (dt >= 0) {
          sum += Math.sin(2 * Math.PI * notes[idx] * dt) * Math.exp(-dt * 8) * 0.32;
        }
      }
      return sum;
    });

    const stageFail = createSynthSfxWavUrl(0.58, (t) => {
      const f = 320 * Math.pow(0.16, Math.min(1, t / 0.55));
      return (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-t * 4.2) * 0.55;
    });

    const silent = createSynthSfxWavUrl(0.12, (_t, i) => (i % 2 === 0 ? 0.0001 : -0.0001));

    this.sfxUrls = {
      tap,
      clap,
      metroAccent,
      metroTick,
      metroLoop120,
      clearFanfare,
      failFanfare,
      stageFail,
      silent,
    };
    return this.sfxUrls;
  }

  private createHiddenAudioEl(): HTMLAudioElement {
    const el = document.createElement('audio');
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.preload = 'auto';
    el.style.display = 'none';
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(el);
    }
    return el;
  }

  private ensureElements(): void {
    if (typeof document === 'undefined') return;
    if (!this.musicEl) {
      this.musicEl = this.createHiddenAudioEl();
      this.musicEl.volume = this.musicVolume;
    }
    if (!this.previewEl) {
      this.previewEl = this.createHiddenAudioEl();
      this.previewEl.volume = this.musicVolume * 0.85;
    }
    if (!this.metroEl) {
      this.metroEl = this.createHiddenAudioEl();
      this.metroEl.loop = true;
      this.metroEl.volume = Math.max(0.45, this.sfxVolume);
    }
    if (this.sfxPool.length === 0) {
      for (let i = 0; i < 6; i++) {
        const el = this.createHiddenAudioEl();
        el.volume = this.sfxVolume;
        this.sfxPool.push(el);
      }
    }
  }

  private getOrBuildPreviewWavUrl(buffer: AudioBuffer): string {
    const cached = this.wavUrlCache.get(buffer);
    if (cached) return cached;
    const url = audioBufferToWavBlobUrl(buffer, 0);
    this.wavUrlCache.set(buffer, url);
    return url;
  }

  private revokeGameplayWavUrl(): void {
    if (this.activeGameplayWavUrl) {
      URL.revokeObjectURL(this.activeGameplayWavUrl);
      this.activeGameplayWavUrl = null;
    }
  }

  /**
   * Unlocks ALL HTML5 <audio> elements synchronously inside a user gesture so iPadOS Safari
   * permits seamless playback immediately.
   */
  async unlock(): Promise<void> {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore
    }

    this.ensureElements();
    const sfx = this.ensureSfxUrls();
    const ctx = this.ensureDecodeContext();
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => undefined);
    }

    const targets: HTMLAudioElement[] = [];
    if (this.musicEl && !this.playing) targets.push(this.musicEl);
    if (this.previewEl && !this.previewPlaying) targets.push(this.previewEl);
    if (this.metroEl && !this.metroRunning) targets.push(this.metroEl);
    for (let i = 0; i < Math.min(2, this.sfxPool.length); i++) {
      if (this.sfxPool[i].paused) targets.push(this.sfxPool[i]);
    }

    const promises = targets.map(async (el) => {
      try {
        const prevSrc = el.getAttribute('src');
        if (!prevSrc) {
          el.src = sfx.silent;
        }
        const prevVol = el.volume;
        el.volume = 0.01;
        await el.play();
        el.pause();
        el.currentTime = 0;
        el.volume = prevVol;
        this.unlocked = true;
        this.lastError = '';
      } catch (err) {
        this.lastError = err instanceof Error ? err.name : 'Blocked';
      }
    });

    await Promise.all(promises);
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  getLastIosAudioError(): string {
    return this.lastError;
  }

  getSampleRate(): number {
    return this.decodeCtx?.sampleRate ?? 44100;
  }

  getState(): AudioContextState | 'uninitialized' {
    return this.decodeCtx ? this.decodeCtx.state : 'uninitialized';
  }

  getContext(): AudioContext {
    return this.ensureDecodeContext();
  }

  setVolumes(musicVolume: number, sfxVolume: number): void {
    this.musicVolume = Math.max(0, Math.min(1, musicVolume));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    if (this.musicEl) this.musicEl.volume = this.musicVolume;
    if (this.previewEl && !this.previewFadeIntervalId) {
      this.previewEl.volume = this.musicVolume * 0.85;
    }
    if (this.metroEl) {
      this.metroEl.volume = Math.max(0.45, this.sfxVolume);
    }
    for (const el of this.sfxPool) {
      el.volume = this.sfxVolume;
    }
  }

  async decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ensureDecodeContext();
    const copy = arrayBuffer.slice(0);
    return new Promise<AudioBuffer>((resolve, reject) => {
      const maybePromise = ctx.decodeAudioData(
        copy,
        (decoded) => resolve(decoded),
        (err) => reject(err ?? new Error('Failed to decode audio data')),
      );
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => undefined);
      }
    });
  }

  /**
   * Starts playing a track using a sample-exact PCM WAV Blob with prepended lead-in silence.
   * Keeps the blessed <audio> element alive (never calls removeAttribute('src')) and auto-retries
   * on canplay if iPadOS Safari is still buffering the Blob.
   */
  startSong(buffer: AudioBuffer, leadInMs = 1800, _mediaUrl?: string): void {
    const prevWav = this.activeGameplayWavUrl;
    this.activeGameplayWavUrl = null;
    this.stop();
    this.ensureElements();

    const token = ++this.musicToken;
    const safeLeadMs = Math.max(200, Math.round(leadInMs));
    const gameplayUrl = audioBufferToWavBlobUrl(buffer, safeLeadMs / 1000);
    this.activeGameplayWavUrl = gameplayUrl;

    const el = this.musicEl!;
    el.pause();
    el.muted = false;
    el.volume = this.musicVolume;
    el.src = gameplayUrl;
    el.currentTime = 0;

    if (prevWav) {
      URL.revokeObjectURL(prevWav);
    }

    this.currentBuffer = buffer;
    this.playing = true;
    this.pausedMediaMs = null;
    this.leadInDurationMs = safeLeadMs;
    this.mediaHasAdvanced = false;
    this.lastObservedMediaMs = 0;
    this.clockAnchorPerfMs = performance.now();
    this.clockAnchorMediaMs = 0;

    const attemptPlay = () => {
      if (token !== this.musicToken || !this.playing || !this.musicEl) return;
      this.musicEl
        .play()
        .then(() => {
          this.unlocked = true;
          this.lastError = '';
        })
        .catch((err) => {
          this.lastError = err instanceof Error ? err.name : 'PlayFailed';
        });
    };

    el.addEventListener(
      'canplay',
      () => {
        if (token === this.musicToken && this.playing && el.paused && !el.ended) {
          attemptPlay();
        }
      },
      { once: true },
    );

    attemptPlay();
  }

  private getSmoothMediaMs(): number {
    const nowPerf = performance.now();
    const el = this.musicEl;

    if (!this.mediaHasAdvanced) {
      if (el && !el.paused && Number.isFinite(el.currentTime) && el.currentTime > 0.002) {
        const rawMediaMs = el.currentTime * 1000;
        this.mediaHasAdvanced = true;
        this.clockAnchorMediaMs = rawMediaMs;
        this.clockAnchorPerfMs = nowPerf;
        this.lastObservedMediaMs = rawMediaMs;
        return rawMediaMs;
      }
      return this.clockAnchorMediaMs;
    }

    const predictedMediaMs = this.clockAnchorMediaMs + (nowPerf - this.clockAnchorPerfMs);

    if (el && !el.paused && Number.isFinite(el.currentTime)) {
      const rawMediaMs = el.currentTime * 1000;
      if (rawMediaMs > 0 && rawMediaMs !== this.lastObservedMediaMs) {
        this.lastObservedMediaMs = rawMediaMs;
        const drift = rawMediaMs - predictedMediaMs;
        if (Math.abs(drift) > 90) {
          this.clockAnchorMediaMs = rawMediaMs;
          this.clockAnchorPerfMs = nowPerf;
          return rawMediaMs;
        }
        if (Math.abs(drift) > 6) {
          const adjusted = predictedMediaMs + drift * 0.22;
          this.clockAnchorMediaMs = adjusted;
          this.clockAnchorPerfMs = nowPerf;
          return adjusted;
        }
      }
    }

    return predictedMediaMs;
  }

  pause(): void {
    if (!this.playing) return;
    this.pausedMediaMs = Math.max(0, this.getSmoothMediaMs());
    if (this.musicEl && !this.musicEl.paused) {
      this.musicEl.pause();
    }
    this.playing = false;
  }

  resume(): void {
    if (this.playing || this.pausedMediaMs === null || !this.musicEl) return;
    const resumeMediaMs = this.pausedMediaMs;
    this.pausedMediaMs = null;
    this.playing = true;

    try {
      this.musicEl.currentTime = resumeMediaMs / 1000;
    } catch {
      // Ignore
    }
    this.clockAnchorMediaMs = resumeMediaMs;
    this.clockAnchorPerfMs = performance.now();
    this.lastObservedMediaMs = resumeMediaMs;
    this.mediaHasAdvanced = resumeMediaMs > 5;
    this.musicEl.muted = false;
    this.musicEl.volume = this.musicVolume;
    this.musicEl.play().catch(() => undefined);
  }

  stop(): void {
    this.musicToken++;
    this.stopPreview();
    this.stopMetronomeLoop();
    if (this.musicEl) {
      try {
        this.musicEl.pause();
        // Keep musicEl blessed on iPadOS Safari (do NOT removeAttribute('src') + load()!)
      } catch {
        // Ignore
      }
    }
    this.revokeGameplayWavUrl();
    this.currentBuffer = null;
    this.pausedMediaMs = null;
    this.playing = false;
    this.mediaHasAdvanced = false;
    this.lastObservedMediaMs = -1;
  }

  /**
   * Plays a ~10s chorus preview clip on Song Select using native HTML5 <audio>.
   * Supports instant zero-decode playback when mediaUrl is provided (buffer can be null!).
   * Reports live 'loading' -> 'playing' -> 'idle' state so Song Select shows a crisp spinner
   * while buffering and starts the 10s clip timer only once audio actually begins playing.
   */
  playPreview(
    buffer: AudioBuffer | null,
    startSec = 0,
    durationSec = 10,
    mediaUrl?: string,
    durationSecHint?: number,
  ): void {
    this.stopPreview();
    this.ensureElements();

    const url = mediaUrl ?? (buffer ? this.getOrBuildPreviewWavUrl(buffer) : null);
    if (!url) return;

    const token = ++this.previewToken;
    const el = this.previewEl!;
    const totalDur = buffer?.duration ?? durationSecHint ?? 120;
    const safeStart = Math.max(0, Math.min(startSec, Math.max(0, totalDur - 2)));
    const actualDur = Math.max(1.5, Math.min(durationSec, Math.max(2, totalDur - safeStart)));

    this.previewBuffer = buffer;
    this.previewPlaying = true;
    this.setPreviewState('loading');

    el.pause();
    el.muted = false;
    el.volume = Math.min(1, this.musicVolume * 0.85);
    el.src = url;

    let seekApplied = false;
    const applySeek = () => {
      if (seekApplied || token !== this.previewToken || !this.previewPlaying) return;
      seekApplied = true;
      if (safeStart > 0.2) {
        try {
          el.currentTime = safeStart;
        } catch {
          // Will seek again after play resolves if needed
          seekApplied = false;
        }
      }
    };

    const scheduleStopFade = () => {
      if (token !== this.previewToken || !this.previewPlaying) return;
      if (this.previewStopTimerId !== null) return;

      const fadeLeadMs = Math.max(400, (actualDur - 0.7) * 1000);
      this.previewFadeTimerId = window.setTimeout(() => {
        this.previewFadeTimerId = null;
        if (token !== this.previewToken || !this.previewPlaying || !this.previewEl) return;
        const steps = 10;
        let step = 0;
        const startVol = this.previewEl.volume;
        this.previewFadeIntervalId = window.setInterval(() => {
          step++;
          if (token !== this.previewToken || !this.previewPlaying || !this.previewEl || step >= steps) {
            if (this.previewFadeIntervalId !== null) {
              window.clearInterval(this.previewFadeIntervalId);
              this.previewFadeIntervalId = null;
            }
            return;
          }
          this.previewEl.volume = Math.max(0, startVol * (1 - step / steps));
        }, 65);
      }, fadeLeadMs);

      this.previewStopTimerId = window.setTimeout(() => {
        if (token === this.previewToken) {
          this.stopPreview();
        }
      }, actualDur * 1000);
    };

    el.addEventListener(
      'loadedmetadata',
      () => {
        if (token !== this.previewToken || !this.previewPlaying) return;
        applySeek();
      },
      { once: true },
    );

    el.addEventListener(
      'playing',
      () => {
        if (token !== this.previewToken || !this.previewPlaying) return;
        this.unlocked = true;
        this.setPreviewState('playing');
        scheduleStopFade();
      },
      { once: true },
    );

    el.addEventListener(
      'error',
      () => {
        if (token !== this.previewToken) return;
        this.previewPlaying = false;
        this.setPreviewState('idle');
      },
      { once: true },
    );

    if (el.readyState >= 1) {
      applySeek();
    }

    // Single clean play() call inside current activation stack (no double-play AbortError!)
    el.play()
      .then(() => {
        if (token !== this.previewToken || !this.previewPlaying) return;
        this.unlocked = true;
        if (!seekApplied && safeStart > 0.2 && Math.abs(el.currentTime - safeStart) > 0.6) {
          applySeek();
        }
      })
      .catch((err) => {
        if (token !== this.previewToken) return;
        this.lastError = err instanceof Error ? err.name : 'PreviewBlocked';
        this.previewPlaying = false;
        this.setPreviewState('idle');
      });
  }

  stopPreview(): void {
    this.previewToken++;
    if (this.previewStopTimerId !== null) {
      window.clearTimeout(this.previewStopTimerId);
      this.previewStopTimerId = null;
    }
    if (this.previewFadeTimerId !== null) {
      window.clearTimeout(this.previewFadeTimerId);
      this.previewFadeTimerId = null;
    }
    if (this.previewFadeIntervalId !== null) {
      window.clearInterval(this.previewFadeIntervalId);
      this.previewFadeIntervalId = null;
    }
    if (this.previewEl) {
      try {
        this.previewEl.pause();
      } catch {
        // Ignore
      }
    }
    this.previewBuffer = null;
    this.previewPlaying = false;
    this.setPreviewState('idle');
  }

  isPreviewPlaying(): boolean {
    return this.previewPlaying && this.previewState === 'playing';
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /**
   * High-precision song clock (ms relative to sample 0 of the track):
   * - Negative during prepended lead-in silence (-1800ms -> 0ms).
   * - Sample-exact & PLL-smoothed during music playback (0ms -> durationMs).
   */
  getSongTimeMs(userOffsetMs = 0): number {
    if (!this.playing && this.pausedMediaMs !== null) {
      return this.pausedMediaMs - this.leadInDurationMs - userOffsetMs;
    }
    return this.getSmoothMediaMs() - this.leadInDurationMs - userOffsetMs;
  }

  /**
   * Starts a continuous looping 120 BPM PCM WAV metronome on native <audio loop>
   * so Tap Sync calibration measures the EXACT hardware latency of gameplay audio!
   */
  async startMetronomeLoop(): Promise<void> {
    this.stopMetronomeLoop();
    this.ensureElements();
    const sfx = this.ensureSfxUrls();
    const el = this.metroEl!;
    el.pause();
    el.loop = true;
    el.src = sfx.metroLoop120;
    el.currentTime = 0;
    el.volume = Math.max(0.45, this.sfxVolume);

    this.metroRunning = true;
    this.metroAnchorPerfMs = performance.now();
    this.metroAnchorMediaMs = 0;
    this.metroLastMediaMs = -1;

    try {
      await el.play();
      this.unlocked = true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.name : 'MetroFailed';
    }
  }

  stopMetronomeLoop(): void {
    this.metroRunning = false;
    if (this.metroEl) {
      try {
        this.metroEl.pause();
        this.metroEl.currentTime = 0;
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Returns current smooth phase [0, 500) ms inside the 120 BPM calibration metronome beat.
   * Returns null if audio has not started advancing yet.
   */
  getMetronomeBeatPhaseMs(): number | null {
    if (!this.metroRunning || !this.metroEl) return null;
    const el = this.metroEl;
    const nowPerf = performance.now();
    const rawMs = Number.isFinite(el.currentTime) ? el.currentTime * 1000 : 0;

    if (this.metroLastMediaMs < 0) {
      if (rawMs <= 1) return null;
      this.metroLastMediaMs = rawMs;
      this.metroAnchorMediaMs = rawMs;
      this.metroAnchorPerfMs = nowPerf;
    } else if (rawMs !== this.metroLastMediaMs) {
      const predicted = (this.metroAnchorMediaMs + (nowPerf - this.metroAnchorPerfMs)) % 2000;
      let drift = rawMs - predicted;
      if (drift > 1000) drift -= 2000;
      if (drift < -1000) drift += 2000;
      this.metroLastMediaMs = rawMs;

      if (Math.abs(drift) > 90) {
        this.metroAnchorMediaMs = rawMs;
        this.metroAnchorPerfMs = nowPerf;
      } else if (Math.abs(drift) > 6) {
        this.metroAnchorMediaMs = (predicted + drift * 0.25 + 2000) % 2000;
        this.metroAnchorPerfMs = nowPerf;
      }
    }

    const smoothMs = (this.metroAnchorMediaMs + (nowPerf - this.metroAnchorPerfMs)) % 2000;
    return ((smoothMs % 500) + 500) % 500;
  }

  /**
   * Computes crisp 60fps live EQ bars directly from the decoded AudioBuffer at current playback time,
   * or a smooth animated spectrum during instant zero-decode custom song previews.
   */
  getSpectrumLevels(barCount = 8): number[] {
    const out = new Array<number>(barCount).fill(0.12);
    const activeBuf = this.playing
      ? this.currentBuffer
      : this.previewPlaying && this.previewState === 'playing'
        ? this.previewBuffer
        : null;

    if (!activeBuf) {
      if (this.previewPlaying && this.previewState === 'playing' && this.previewEl) {
        const t = this.previewEl.currentTime;
        for (let i = 0; i < barCount; i++) {
          const v =
            0.28 +
            0.42 * Math.abs(Math.sin(t * 7.2 + i * 0.85)) +
            0.24 * Math.abs(Math.cos(t * 11.4 - i * 1.1));
          out[i] = Math.max(0.16, Math.min(0.96, v));
        }
      }
      return out;
    }

    const currentSec = this.playing
      ? Math.max(0, this.getSongTimeMs(0) / 1000)
      : this.previewEl
        ? Math.max(0, this.previewEl.currentTime)
        : 0;

    if (currentSec <= 0 || currentSec >= activeBuf.duration) return out;

    const sr = activeBuf.sampleRate;
    const ch = activeBuf.getChannelData(0);
    const center = Math.floor(currentSec * sr);
    const win = Math.min(1024, ch.length - center);
    if (win < 64) return out;

    let lowE = 0;
    let midE = 0;
    let highE = 0;
    let prev = ch[center];
    let lp = prev;
    for (let i = 1; i < win; i += 2) {
      const x = ch[center + i];
      lp = lp * 0.92 + x * 0.08;
      const diff = x - prev;
      lowE += lp * lp;
      midE += (x - lp) * (x - lp);
      highE += diff * diff;
      prev = x;
    }
    const n = win / 2;
    const bass = Math.min(1, Math.sqrt(lowE / n) * 2.8);
    const mid = Math.min(1, Math.sqrt(midE / n) * 3.1);
    const treble = Math.min(1, Math.sqrt(highE / n) * 3.6);

    for (let i = 0; i < barCount; i++) {
      const pos = i / Math.max(1, barCount - 1);
      const base =
        pos < 0.35
          ? bass * (1 - pos) + mid * pos
          : pos < 0.7
            ? mid * 0.85 + bass * 0.15
            : treble * 0.7 + mid * 0.3;
      const ripple = 0.78 + 0.22 * Math.sin(currentSec * 14 + i * 1.4);
      out[i] = Math.max(0.12, Math.min(1, base * ripple));
    }
    return out;
  }

  private playSfxUrl(url: string, volScale = 1.0): void {
    if (this.sfxVolume <= 0.001) return;
    this.ensureElements();
    if (this.sfxPool.length === 0) return;

    const el = this.sfxPool[this.sfxPoolCursor % this.sfxPool.length];
    this.sfxPoolCursor++;
    try {
      el.pause();
      if (el.getAttribute('src') !== url) {
        el.src = url;
      }
      el.currentTime = 0;
      el.volume = Math.max(0, Math.min(1, this.sfxVolume * volScale));
      void el.play().catch(() => undefined);
    } catch {
      // Ignore
    }
  }

  playTapSfx(panel: number): void {
    if (this.playing && this.musicEl && this.musicEl.paused && !this.musicEl.ended) {
      this.musicEl.muted = false;
      void this.musicEl.play().catch(() => undefined);
    }
    const sfx = this.ensureSfxUrls();
    const row = Math.max(0, Math.min(3, Math.floor(panel / 4)));
    this.playSfxUrl(sfx.tap[row], 0.9);
  }

  playClapSfx(): void {
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(sfx.clap, 1.0);
  }

  playMetronomeClick(accent: boolean): void {
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(accent ? sfx.metroAccent : sfx.metroTick, 1.0);
  }

  playStageFailSfx(): void {
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(sfx.stageFail, 1.0);
  }

  playResultFanfare(cleared: boolean): void {
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(cleared ? sfx.clearFanfare : sfx.failFanfare, 0.95);
  }

  async playHtmlAudioTestBeep(): Promise<boolean> {
    try {
      const sfx = this.ensureSfxUrls();
      const beep = new Audio(sfx.clearFanfare);
      beep.setAttribute('playsinline', '');
      beep.volume = Math.max(0.45, this.sfxVolume);
      await beep.play();
      this.unlocked = true;
      this.lastError = '';
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.name : 'PlayFailed';
      return false;
    }
  }
}
