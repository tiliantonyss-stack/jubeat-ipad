/**
 * Encodes an AudioBuffer (mono or stereo) into a spec-valid 16-bit PCM WAV Blob URL
 * so iPadOS Safari plays it cleanly through native HTML5 <audio playsinline> Media Playback.
 */
export function audioBufferToWavBlobUrl(buffer: AudioBuffer): string {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const dataBytes = length * channels * 2;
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

  const pcm = new Int16Array(ab, 44, length * channels);
  if (channels === 1) {
    const ch0 = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const s = Math.max(-1, Math.min(1, ch0[i]));
      pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
  } else {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.getChannelData(1);
    for (let i = 0; i < length; i++) {
      const l = Math.max(-1, Math.min(1, ch0[i]));
      const r = Math.max(-1, Math.min(1, ch1[i]));
      pcm[i * 2] = l < 0 ? Math.round(l * 32768) : Math.round(l * 32767);
      pcm[i * 2 + 1] = r < 0 ? Math.round(r * 32768) : Math.round(r * 32767);
    }
  }

  return URL.createObjectURL(new Blob([ab], { type: 'audio/wav' }));
}

function createSynthSfxWavUrl(
  durationSec: number,
  generator: (t: number, i: number, sr: number) => number,
): string {
  const sr = 22050;
  const numSamples = Math.max(1100, Math.floor(sr * durationSec));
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

export interface PlayableAudioSource {
  buffer: AudioBuffer;
  /** Optional native media Blob URL (e.g. original MP3/MP4/WAV) for instant zero-encode playback */
  mediaUrl?: string;
}

/**
 * Pure HTML5 <audio playsinline>-backed AudioEngine with high-precision hybrid timing
 * and PCM-driven 60fps EQ analysis.
 *
 * Why HTML5 <audio> for output instead of Web Audio ctx.destination?
 * iPadOS Safari routes Web Audio ctx.destination through the "ambient" audio session (which is
 * silently muted by iPad Silent Mode, active calls, and Home Screen PWA quirks), whereas native
 * HTML5 <audio playsinline> plays reliably on 100% of iPads in every mode!
 */
export class AudioEngine {
  private decodeCtx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private previewEl: HTMLAudioElement | null = null;
  private sfxPool: HTMLAudioElement[] = [];
  private sfxPoolCursor = 0;

  private wavUrlCache = new WeakMap<AudioBuffer, string>();
  private sfxUrls: {
    tap: string[];
    clap: string;
    metroAccent: string;
    metroTick: string;
    clearFanfare: string;
    failFanfare: string;
    stageFail: string;
    silent: string;
  } | null = null;

  private unlocked = false;
  private lastError = '';

  // Active song timing state (hybrid performance.now + HTMLAudioElement.currentTime PLL)
  private currentBuffer: AudioBuffer | null = null;
  private previewBuffer: AudioBuffer | null = null;
  private playing = false;
  private previewPlaying = false;
  private pausedSongMs: number | null = null;
  private leadInStartPerfMs = 0;
  private leadInDurationMs = 1800;
  private musicStarted = false;
  private musicStartTimerId: number | null = null;
  private previewStopTimerId: number | null = null;
  private previewFadeTimerId: number | null = null;

  // High-precision smoothed clock anchored to musicEl.currentTime
  private clockAnchorPerfMs = 0;
  private clockAnchorMediaMs = 0;
  private lastObservedMediaMs = -1;

  private musicVolume = 0.85;
  private sfxVolume = 0.75;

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

    // 4 subtle row-pitched acrylic tap clicks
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
    if (this.sfxPool.length === 0) {
      for (let i = 0; i < 6; i++) {
        const el = this.createHiddenAudioEl();
        el.volume = this.sfxVolume;
        this.sfxPool.push(el);
      }
    }
  }

  private getOrBuildWavUrl(buffer: AudioBuffer): string {
    const cached = this.wavUrlCache.get(buffer);
    if (cached) return cached;
    const url = audioBufferToWavBlobUrl(buffer);
    this.wavUrlCache.set(buffer, url);
    return url;
  }

  /**
   * Unlocks ALL HTML5 <audio> elements (music, preview, and SFX pool) synchronously inside
   * a user gesture so iPadOS Safari allows seamless playback even after async loading!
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

    // Unlock musicEl, previewEl, and first 2 SFX pool elements synchronously inside user tap
    const targets: HTMLAudioElement[] = [];
    if (this.musicEl && !this.playing) targets.push(this.musicEl);
    if (this.previewEl && !this.previewPlaying) targets.push(this.previewEl);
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
    if (this.previewEl && !this.previewFadeTimerId) {
      this.previewEl.volume = this.musicVolume * 0.85;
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
   * Starts playing a track with negative lead-in countdown (ms) using native HTML5 <audio>.
   */
  startSong(buffer: AudioBuffer, leadInMs = 1800, mediaUrl?: string): void {
    this.stop();
    this.ensureElements();

    const url = mediaUrl ?? this.getOrBuildWavUrl(buffer);
    const el = this.musicEl!;
    el.pause();
    el.src = url;
    el.volume = this.musicVolume;
    el.currentTime = 0;
    el.load();

    // Prime the new media source immediately so iPadOS Safari pre-buffers and blesses this src before t=0
    el.muted = true;
    void el
      .play()
      .then(() => {
        if (!this.musicStarted) {
          el.pause();
          el.currentTime = 0;
        }
        el.muted = false;
      })
      .catch(() => {
        el.muted = false;
      });

    this.currentBuffer = buffer;
    this.playing = true;
    this.pausedSongMs = null;
    this.leadInDurationMs = Math.max(100, leadInMs);
    this.leadInStartPerfMs = performance.now();
    this.musicStarted = false;
    this.lastObservedMediaMs = -1;
    this.clockAnchorPerfMs = this.leadInStartPerfMs + this.leadInDurationMs;
    this.clockAnchorMediaMs = 0;

    // Schedule native <audio>.play() right at end of countdown
    this.musicStartTimerId = window.setTimeout(() => {
      this.musicStartTimerId = null;
      if (!this.playing || !this.musicEl) return;
      this.musicStarted = true;
      this.clockAnchorPerfMs = performance.now();
      this.clockAnchorMediaMs = 0;
      this.musicEl.muted = false;
      this.musicEl.volume = this.musicVolume;
      try {
        this.musicEl.currentTime = 0;
      } catch {
        // Ignore
      }
      this.musicEl.play().catch((err) => {
        this.lastError = err instanceof Error ? err.name : 'PlayFailed';
      });
    }, this.leadInDurationMs);
  }

  pause(): void {
    if (!this.playing) return;
    this.pausedSongMs = this.getSongTimeMs(0);
    if (this.musicStartTimerId !== null) {
      window.clearTimeout(this.musicStartTimerId);
      this.musicStartTimerId = null;
    }
    if (this.musicEl && !this.musicEl.paused) {
      this.musicEl.pause();
    }
    this.playing = false;
  }

  resume(): void {
    if (this.playing || this.pausedSongMs === null || !this.musicEl) return;
    const pausedMs = this.pausedSongMs;
    this.pausedSongMs = null;
    this.playing = true;

    if (pausedMs < 0) {
      const remainingLead = Math.max(50, -pausedMs);
      this.leadInDurationMs = remainingLead;
      this.leadInStartPerfMs = performance.now();
      this.musicStarted = false;
      this.musicStartTimerId = window.setTimeout(() => {
        this.musicStartTimerId = null;
        if (!this.playing || !this.musicEl) return;
        this.musicStarted = true;
        this.clockAnchorPerfMs = performance.now();
        this.clockAnchorMediaMs = 0;
        this.musicEl.currentTime = 0;
        this.musicEl.play().catch(() => undefined);
      }, remainingLead);
    } else {
      this.musicStarted = true;
      this.musicEl.currentTime = pausedMs / 1000;
      this.clockAnchorPerfMs = performance.now();
      this.clockAnchorMediaMs = pausedMs;
      this.lastObservedMediaMs = pausedMs;
      this.musicEl.play().catch(() => undefined);
    }
  }

  stop(): void {
    this.stopPreview();
    if (this.musicStartTimerId !== null) {
      window.clearTimeout(this.musicStartTimerId);
      this.musicStartTimerId = null;
    }
    if (this.musicEl) {
      try {
        this.musicEl.pause();
        this.musicEl.currentTime = 0;
      } catch {
        // Ignore
      }
    }
    this.currentBuffer = null;
    this.pausedSongMs = null;
    this.playing = false;
    this.musicStarted = false;
    this.lastObservedMediaMs = -1;
  }

  /**
   * Plays a ~10s chorus preview clip on Song Select using native HTML5 <audio>.
   */
  playPreview(buffer: AudioBuffer, startSec = 0, durationSec = 10, mediaUrl?: string): void {
    this.stopPreview();
    this.ensureElements();

    const url = mediaUrl ?? this.getOrBuildWavUrl(buffer);
    const el = this.previewEl!;
    const safeStart = Math.max(0, Math.min(startSec, Math.max(0, buffer.duration - 2)));
    const actualDur = Math.max(1.5, Math.min(durationSec, buffer.duration - safeStart));

    this.previewBuffer = buffer;
    this.previewPlaying = true;

    el.pause();
    el.src = url;
    el.volume = Math.min(1, this.musicVolume * 0.85);

    const startPlayback = () => {
      if (!this.previewPlaying || !this.previewEl) return;
      try {
        el.currentTime = safeStart;
      } catch {
        // Some browsers require play() before setting currentTime
      }
      el.play()
        .then(() => {
          this.unlocked = true;
          if (Math.abs(el.currentTime - safeStart) > 0.5) {
            try {
              el.currentTime = safeStart;
            } catch {
              // Ignore
            }
          }
        })
        .catch((err) => {
          this.lastError = err instanceof Error ? err.name : 'PreviewBlocked';
          this.previewPlaying = false;
        });
    };

    if (el.readyState >= 1) {
      startPlayback();
    } else {
      el.addEventListener('loadedmetadata', startPlayback, { once: true });
      el.load();
      // Also attempt immediate play inside gesture stack for iOS Safari
      startPlayback();
    }

    // Gentle fade-out at end of 10s preview
    const fadeLeadMs = Math.max(400, (actualDur - 0.7) * 1000);
    this.previewFadeTimerId = window.setTimeout(() => {
      this.previewFadeTimerId = null;
      if (!this.previewPlaying || !this.previewEl) return;
      const steps = 10;
      let step = 0;
      const startVol = this.previewEl.volume;
      const fadeInterval = window.setInterval(() => {
        step++;
        if (!this.previewPlaying || !this.previewEl || step >= steps) {
          window.clearInterval(fadeInterval);
          return;
        }
        this.previewEl.volume = Math.max(0, startVol * (1 - step / steps));
      }, 65);
    }, fadeLeadMs);

    this.previewStopTimerId = window.setTimeout(() => {
      this.stopPreview();
    }, actualDur * 1000);
  }

  stopPreview(): void {
    if (this.previewStopTimerId !== null) {
      window.clearTimeout(this.previewStopTimerId);
      this.previewStopTimerId = null;
    }
    if (this.previewFadeTimerId !== null) {
      window.clearTimeout(this.previewFadeTimerId);
      this.previewFadeTimerId = null;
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
  }

  isPreviewPlaying(): boolean {
    return this.previewPlaying;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /**
   * High-precision hybrid song clock:
   * - During lead-in (< 0ms): uses performance.now() countdown.
   * - During playback (>= 0ms): smoothly interpolates performance.now() anchored to musicEl.currentTime,
   *   auto-correcting whenever musicEl.currentTime advances so markers stay locked 1:1 to real speaker output!
   */
  getSongTimeMs(userOffsetMs = 0): number {
    if (!this.playing && this.pausedSongMs !== null) {
      return this.pausedSongMs - userOffsetMs;
    }

    const nowPerf = performance.now();
    if (!this.musicStarted) {
      const elapsedLead = nowPerf - this.leadInStartPerfMs;
      return elapsedLead - this.leadInDurationMs - userOffsetMs;
    }

    const el = this.musicEl;
    if (el && !el.paused && Number.isFinite(el.currentTime)) {
      const mediaMs = el.currentTime * 1000;
      if (mediaMs !== this.lastObservedMediaMs) {
        this.lastObservedMediaMs = mediaMs;
        const predicted = this.clockAnchorMediaMs + (nowPerf - this.clockAnchorPerfMs);
        // Smoothly re-anchor whenever drift exceeds 14ms (or on initial audio spin-up!)
        if (Math.abs(mediaMs - predicted) > 14 || mediaMs < 150) {
          this.clockAnchorMediaMs = mediaMs;
          this.clockAnchorPerfMs = nowPerf;
        }
      }
    }

    const songMs = this.clockAnchorMediaMs + (nowPerf - this.clockAnchorPerfMs);
    return songMs - userOffsetMs;
  }

  /**
   * Computes crisp 60fps live EQ bars directly from the decoded AudioBuffer at current playback time.
   * Zero createMediaElementSource WebKit muting bugs!
   */
  getSpectrumLevels(barCount = 8): number[] {
    const out = new Array<number>(barCount).fill(0.12);
    const activeBuf = this.playing ? this.currentBuffer : this.previewPlaying ? this.previewBuffer : null;
    if (!activeBuf) return out;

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

    // Fast multi-scale energy + slope band proxy (bass -> mid -> treble)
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
    // Safeguard: if iPadOS paused musicEl after countdown, resume it on player's tap gesture
    if (this.playing && this.musicStarted && this.musicEl && this.musicEl.paused && !this.musicEl.ended) {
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
