/**
 * Detects iOS / iPadOS (including iPadOS 13+ desktop-class Safari UA).
 * - iOS/iPadOS uses native HTML5 <audio playsinline> so audio plays reliably even when
 *   iPad Silent Mode or an active call is enabled.
 * - Android (Pixel 8 / Chrome) and Desktop use Web Audio API (AudioContext + AudioBufferSourceNode)
 *   for zero-allocation, permanently unlocked, sub-millisecond hardware-clocked playback.
 */
export function isAppleMobilePlatform(
  uaOverride?: string,
  platformOverride?: string,
  maxTouchPointsOverride?: number,
): boolean {
  if (typeof navigator === 'undefined' && uaOverride === undefined) return false;
  const ua = uaOverride ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '') ?? '';
  const platform =
    platformOverride ?? (typeof navigator !== 'undefined' ? navigator.platform : '') ?? '';
  const touchPoints =
    maxTouchPointsOverride ??
    (typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0);

  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (platform === 'MacIntel' && touchPoints > 1) return true;
  return false;
}

/**
 * Encodes an AudioBuffer (mono or stereo) into a spec-valid 16-bit PCM WAV Blob URL
 * with optional leading digital silence (leadInSec) so iPadOS Safari plays it sample-accurately
 * through native HTML5 <audio playsinline> with zero MP4/AAC encoder priming offset.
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

function createSynthAudioBuffer(
  ctx: AudioContext,
  durationSec: number,
  generator: (t: number, i: number, sr: number) => number,
  sampleRate = 22050,
): AudioBuffer {
  const numSamples = Math.max(1100, Math.round(sampleRate * durationSec));
  const buf = ctx.createBuffer(1, numSamples, sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < numSamples; i++) {
    ch[i] = Math.max(-1, Math.min(1, generator(i / sampleRate, i, sampleRate)));
  }
  return buf;
}

export type PreviewAudioState = 'idle' | 'loading' | 'playing';
export type AudioBackendMode = 'ios-html-audio' | 'webaudio';

export interface PlayableAudioSource {
  buffer: AudioBuffer;
  /** Optional native media Blob URL (used for instant zero-decode Song Select chorus preview) */
  mediaUrl?: string;
}

/**
 * Dual-mode AudioEngine:
 * - Android Chrome (Pixel 8) & Desktop: Pure Web Audio API (AudioContext + AudioBufferSourceNode)
 *   for zero-allocation, permanently unlocked, sub-millisecond hardware-clocked playback & SFX.
 * - iOS / iPadOS Safari: Hardened native HTML5 <audio playsinline> with prepended-lead-in WAV,
 *   serialized unlock, zero revoked-URL leaks, and automatic Web Audio / mediaUrl fallback watchdog
 *   so iPad Silent Mode & call audio work reliably without ever stalling on READY.
 */
export class AudioEngine {
  private readonly useIosHtmlBackend: boolean;

  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private previewGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private metroGain: GainNode | null = null;

  // Web Audio active sources
  private webMusicSource: AudioBufferSourceNode | null = null;
  private webPreviewSource: AudioBufferSourceNode | null = null;
  private webMetroSource: AudioBufferSourceNode | null = null;
  private webMusicUsingBackend = false;
  private webSongStartCtxSec = 0;
  private webPausedSongSec: number | null = null;
  private webPreviewStartCtxSec = 0;
  private webPreviewOffsetSec = 0;
  private webMetroStartCtxSec = 0;

  private webSfxBuffers: {
    tap: AudioBuffer[];
    clap: AudioBuffer;
    metroAccent: AudioBuffer;
    metroTick: AudioBuffer;
    metroLoop120: AudioBuffer;
    clearFanfare: AudioBuffer;
    failFanfare: AudioBuffer;
    stageFail: AudioBuffer;
  } | null = null;

  // HTML5 <audio> elements (primary on iOS/iPadOS; zero-decode preview helper on all platforms)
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
  private unlockInFlight: Promise<void> | null = null;
  private lastError = '';

  // Active song timing state
  private currentBuffer: AudioBuffer | null = null;
  private currentMediaUrl: string | undefined = undefined;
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
  private iosWatchdogTimerId: number | null = null;
  private previewStopTimerId: number | null = null;
  private previewFadeTimerId: number | null = null;
  private previewFadeIntervalId: number | null = null;
  private playbackStalled = false;

  // Smooth Phase-Locked Loop (PLL) anchored to musicEl.currentTime (iOS HTML5 mode)
  private clockAnchorPerfMs = 0;
  private clockAnchorMediaMs = 0;
  private lastObservedMediaMs = -1;

  // Continuous 120 BPM Calibration Metronome PLL (iOS HTML5 mode)
  private metroRunning = false;
  private metroAnchorPerfMs = 0;
  private metroAnchorMediaMs = 0;
  private metroLastMediaMs = -1;

  private musicVolume = 0.85;
  private sfxVolume = 0.75;

  constructor(forceBackend?: AudioBackendMode) {
    if (forceBackend) {
      this.useIosHtmlBackend = forceBackend === 'ios-html-audio';
    } else {
      this.useIosHtmlBackend = isAppleMobilePlatform();
    }
  }

  getBackendMode(): AudioBackendMode {
    return this.useIosHtmlBackend ? 'ios-html-audio' : 'webaudio';
  }

  isPlaybackStalled(): boolean {
    return this.playbackStalled;
  }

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

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;
      this.musicGain.connect(this.ctx.destination);

      this.previewGain = this.ctx.createGain();
      this.previewGain.gain.value = this.musicVolume * 0.85;
      this.previewGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);

      this.metroGain = this.ctx.createGain();
      this.metroGain.gain.value = Math.max(0.45, this.sfxVolume);
      this.metroGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private ensureWebSfxBuffers() {
    if (this.webSfxBuffers) return this.webSfxBuffers;
    const ctx = this.ensureContext();

    const tap = [0, 1, 2, 3].map((row) => {
      const baseFreq = 920 + (3 - row) * 95;
      return createSynthAudioBuffer(ctx, 0.06, (t) => {
        const f = baseFreq * Math.pow(0.45, Math.min(1, t / 0.04));
        const tone = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 85) * 0.55;
        const click = ((Math.sin(t * 98765) * 43758.5) % 1) * Math.exp(-t * 190) * 0.28;
        return tone + click;
      });
    });

    const clap = createSynthAudioBuffer(ctx, 0.08, (t) => {
      const noise = Math.sin(t * 43211) * Math.cos(t * 17923);
      const body = Math.sin(2 * Math.PI * (1350 - t * 9000) * t) * 0.45;
      return (noise * 0.7 + body) * Math.exp(-t * 68);
    });

    const metroAccent = createSynthAudioBuffer(ctx, 0.08, (t) => {
      return Math.sin(2 * Math.PI * 1320 * t) * Math.exp(-t * 65) * 0.75;
    });

    const metroTick = createSynthAudioBuffer(ctx, 0.08, (t) => {
      return Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 65) * 0.55;
    });

    const metroLoop120 = createSynthAudioBuffer(
      ctx,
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

    const clearFanfare = createSynthAudioBuffer(ctx, 0.65, (t) => {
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

    const failFanfare = createSynthAudioBuffer(ctx, 0.6, (t) => {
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

    const stageFail = createSynthAudioBuffer(ctx, 0.58, (t) => {
      const f = 320 * Math.pow(0.16, Math.min(1, t / 0.55));
      return (
        (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t)) *
        Math.exp(-t * 4.2) *
        0.55
      );
    });

    this.webSfxBuffers = {
      tap,
      clap,
      metroAccent,
      metroTick,
      metroLoop120,
      clearFanfare,
      failFanfare,
      stageFail,
    };
    return this.webSfxBuffers;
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
      return (
        (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t)) *
        Math.exp(-t * 4.2) *
        0.55
      );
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
    if (!this.previewEl) {
      this.previewEl = this.createHiddenAudioEl();
      this.previewEl.volume = this.musicVolume * 0.85;
    }
    if (!this.useIosHtmlBackend) return;

    if (!this.musicEl) {
      this.musicEl = this.createHiddenAudioEl();
      this.musicEl.volume = this.musicVolume;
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

  private clearIosWatchdog(): void {
    if (this.iosWatchdogTimerId !== null) {
      window.clearTimeout(this.iosWatchdogTimerId);
      this.iosWatchdogTimerId = null;
    }
  }

  private revokeGameplayWavUrl(): void {
    if (this.activeGameplayWavUrl) {
      const deadUrl = this.activeGameplayWavUrl;
      this.activeGameplayWavUrl = null;
      // Ensure musicEl no longer references the blob URL BEFORE revoking it!
      if (this.musicEl && this.musicEl.getAttribute('src') === deadUrl) {
        const sfx = this.ensureSfxUrls();
        this.musicEl.src = sfx.silent;
      }
      URL.revokeObjectURL(deadUrl);
    }
  }

  /**
   * Synchronous gesture priming to call immediately inside a user tap (e.g., START button)
   * BEFORE any async IndexedDB/decode work begins.
   */
  primeForPlayback(): void {
    const ctx = this.ensureContext();
    if (ctx.state !== 'running') {
      void ctx.resume().then(() => {
        if (ctx.state === 'running') {
          this.unlocked = true;
          this.lastError = '';
        }
      }).catch(() => undefined);
    } else {
      this.unlocked = true;
    }

    if (this.useIosHtmlBackend) {
      this.ensureElements();
      const sfx = this.ensureSfxUrls();
      if (this.musicEl && !this.playing) {
        // Point musicEl at live silent WAV and play synchronously inside tap stack
        this.musicEl.src = sfx.silent;
        this.musicEl.volume = 0.01;
        this.musicEl
          .play()
          .then(() => {
            if (!this.playing && this.musicEl) {
              this.musicEl.pause();
              this.musicEl.currentTime = 0;
              this.musicEl.volume = this.musicVolume;
            }
            this.unlocked = true;
            this.lastError = '';
          })
          .catch(() => {
            if (this.musicEl) this.musicEl.volume = this.musicVolume;
          });
      }
    }
  }

  /**
   * Serialized, non-clobbering audio unlock safe to call from touchstart/click/visibilitychange.
   */
  async unlock(): Promise<void> {
    if (this.unlockInFlight) {
      return this.unlockInFlight;
    }

    const work = (async () => {
      try {
        const nav = navigator as Navigator & { audioSession?: { type: string } };
        if (nav.audioSession && nav.audioSession.type !== 'playback') {
          nav.audioSession.type = 'playback';
        }
      } catch {
        // Ignore
      }

      const ctx = this.ensureContext();
      if (ctx.state !== 'running') {
        try {
          await ctx.resume();
        } catch (err) {
          this.lastError = err instanceof Error ? err.name : 'CtxBlocked';
        }
      }

      if (!this.useIosHtmlBackend) {
        if (ctx.state === 'running') {
          this.unlocked = true;
          this.lastError = '';
        }
        return;
      }

      // iOS / iPadOS Safari: bless hidden <audio> elements safely without clobbering active playback
      this.ensureElements();
      const sfx = this.ensureSfxUrls();
      const targets: { el: HTMLAudioElement; isActive: () => boolean; restoreVol: () => number }[] =
        [];

      if (this.musicEl && !this.playing) {
        targets.push({
          el: this.musicEl,
          isActive: () => this.playing,
          restoreVol: () => this.musicVolume,
        });
      }
      if (this.previewEl && !this.previewPlaying) {
        targets.push({
          el: this.previewEl,
          isActive: () => this.previewPlaying,
          restoreVol: () => this.musicVolume * 0.85,
        });
      }
      if (this.metroEl && !this.metroRunning) {
        targets.push({
          el: this.metroEl,
          isActive: () => this.metroRunning,
          restoreVol: () => Math.max(0.45, this.sfxVolume),
        });
      }
      for (let i = 0; i < Math.min(2, this.sfxPool.length); i++) {
        const sfxEl = this.sfxPool[i];
        if (sfxEl.paused) {
          targets.push({
            el: sfxEl,
            isActive: () => false,
            restoreVol: () => this.sfxVolume,
          });
        }
      }

      await Promise.all(
        targets.map(async ({ el, isActive, restoreVol }) => {
          if (isActive()) return;
          try {
            const curSrc = el.getAttribute('src');
            if (!curSrc || el.error !== null || curSrc === this.activeGameplayWavUrl) {
              el.src = sfx.silent;
            }
            el.volume = 0.01;
            await el.play();
            // CRITICAL: re-check isActive() after await so unlock never pauses a song that just started!
            if (!isActive()) {
              el.pause();
              el.currentTime = 0;
            }
            this.unlocked = true;
            this.lastError = '';
          } catch (err) {
            this.lastError = err instanceof Error ? err.name : 'Blocked';
          } finally {
            el.volume = restoreVol();
          }
        }),
      );
    })();

    this.unlockInFlight = work;
    try {
      await work;
    } finally {
      if (this.unlockInFlight === work) {
        this.unlockInFlight = null;
      }
    }
  }

  isUnlocked(): boolean {
    if (!this.useIosHtmlBackend && this.ctx?.state === 'running') {
      return true;
    }
    return this.unlocked;
  }

  getLastIosAudioError(): string {
    return this.lastError;
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate ?? 44100;
  }

  getState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  getContext(): AudioContext {
    return this.ensureContext();
  }

  setVolumes(musicVolume: number, sfxVolume: number): void {
    this.musicVolume = Math.max(0, Math.min(1, musicVolume));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));

    if (this.musicGain) this.musicGain.gain.value = this.musicVolume;
    if (this.previewGain && !this.previewFadeIntervalId) {
      this.previewGain.gain.value = this.musicVolume * 0.85;
    }
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVolume;
    if (this.metroGain) this.metroGain.gain.value = Math.max(0.45, this.sfxVolume);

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
    const ctx = this.ensureContext();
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

  private startWebAudioGameplay(buffer: AudioBuffer, leadInMs: number, resumeFromSongSec = 0): void {
    const ctx = this.ensureContext();
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => undefined);
    }
    this.stopWebMusicNode();

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.musicGain!);

    const leadSec = Math.max(0, leadInMs / 1000);
    const nowCtx = ctx.currentTime;
    if (resumeFromSongSec >= 0) {
      // Starting mid-song or from t = 0 with optional lead-in delay
      const startAtCtx = nowCtx + leadSec;
      const offsetSec = Math.min(Math.max(0, resumeFromSongSec), Math.max(0, buffer.duration - 0.01));
      src.start(startAtCtx, offsetSec);
      this.webSongStartCtxSec = startAtCtx - offsetSec;
    } else {
      // Resuming during negative lead-in countdown
      const remainingLeadSec = -resumeFromSongSec;
      const startAtCtx = nowCtx + remainingLeadSec;
      src.start(startAtCtx, 0);
      this.webSongStartCtxSec = startAtCtx;
    }

    this.webMusicSource = src;
    this.webMusicUsingBackend = true;
    this.webPausedSongSec = null;
    this.currentBuffer = buffer;
    this.playing = true;
    this.playbackStalled = false;
    this.leadInDurationMs = Math.max(200, Math.round(leadInMs));
    this.unlocked = ctx.state === 'running' || this.unlocked;
  }

  private stopWebMusicNode(): void {
    if (this.webMusicSource) {
      try {
        this.webMusicSource.stop();
        this.webMusicSource.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.webMusicSource = null;
    }
  }

  /**
   * Starts playing a track:
   * - On Android / Desktop: Web Audio API (zero WAV allocation, sample-exact AudioContext clock).
   * - On iOS / iPadOS: Native <audio playsinline> with prepended-lead-in PCM WAV + watchdog fallback
   *   so iPad Silent Mode works and gameplay can never stall silently on READY.
   */
  startSong(buffer: AudioBuffer, leadInMs = 1800, mediaUrl?: string): void {
    this.stop();

    const token = ++this.musicToken;
    const safeLeadMs = Math.max(200, Math.round(leadInMs));
    this.currentBuffer = buffer;
    this.currentMediaUrl = mediaUrl;
    this.leadInDurationMs = safeLeadMs;
    this.playbackStalled = false;

    if (!this.useIosHtmlBackend) {
      this.startWebAudioGameplay(buffer, safeLeadMs, 0);
      return;
    }

    // iOS / iPadOS native <audio playsinline> path
    this.ensureElements();
    this.webMusicUsingBackend = false;

    let gameplayUrl: string;
    try {
      gameplayUrl = audioBufferToWavBlobUrl(buffer, safeLeadMs / 1000);
    } catch {
      // Low-memory fallback: play directly via Web Audio without allocating a large WAV Blob
      this.startWebAudioGameplay(buffer, safeLeadMs, 0);
      return;
    }

    this.activeGameplayWavUrl = gameplayUrl;
    const el = this.musicEl!;
    el.pause();
    el.muted = false;
    el.volume = this.musicVolume;
    el.src = gameplayUrl;
    el.currentTime = 0;

    this.playing = true;
    this.pausedMediaMs = null;
    this.mediaHasAdvanced = false;
    this.lastObservedMediaMs = 0;
    this.clockAnchorPerfMs = performance.now();
    this.clockAnchorMediaMs = 0;

    let mediaUrlFallbackTried = false;
    const triggerFallback = () => {
      if (token !== this.musicToken || !this.playing || this.mediaHasAdvanced) return;
      this.clearIosWatchdog();

      // 1. On iOS, try compact original MP3/MP4 mediaUrl on <audio playsinline> first
      //    so iPad Silent Mode still plays full music even if a 45MB WAV Blob failed!
      if (!mediaUrlFallbackTried && this.currentMediaUrl && this.musicEl) {
        mediaUrlFallbackTried = true;
        this.revokeGameplayWavUrl();
        this.leadInDurationMs = 0;
        el.pause();
        el.muted = false;
        el.volume = this.musicVolume;
        el.src = this.currentMediaUrl;
        el.currentTime = 0;
        this.clockAnchorPerfMs = performance.now();
        this.clockAnchorMediaMs = 0;
        el.play()
          .then(() => {
            this.unlocked = true;
            this.playbackStalled = false;
            this.lastError = '';
          })
          .catch(() => {
            this.playbackStalled = true;
          });
        this.iosWatchdogTimerId = window.setTimeout(() => {
          this.iosWatchdogTimerId = null;
          if (token === this.musicToken && this.playing && !this.mediaHasAdvanced) {
            triggerFallback();
          }
        }, 1600);
        return;
      }

      // 2. Final fallback: play already-decoded AudioBuffer via Web Audio API
      const ctx = this.ensureContext();
      if (ctx.state === 'running' && this.currentBuffer) {
        try {
          el.pause();
        } catch {
          // Ignore
        }
        this.revokeGameplayWavUrl();
        this.startWebAudioGameplay(this.currentBuffer, safeLeadMs, 0);
      } else {
        this.playbackStalled = true;
      }
    };

    const attemptPlay = () => {
      if (token !== this.musicToken || !this.playing || !this.musicEl || this.webMusicUsingBackend) {
        return;
      }
      this.musicEl
        .play()
        .then(() => {
          this.unlocked = true;
          this.playbackStalled = false;
          this.lastError = '';
        })
        .catch((err) => {
          this.lastError = err instanceof Error ? err.name : 'PlayFailed';
          this.playbackStalled = true;
        });
    };

    el.addEventListener(
      'canplay',
      () => {
        if (
          token === this.musicToken &&
          this.playing &&
          !this.webMusicUsingBackend &&
          el.paused &&
          !el.ended
        ) {
          attemptPlay();
        }
      },
      { once: true },
    );

    el.addEventListener(
      'error',
      () => {
        if (token === this.musicToken && this.playing && !this.webMusicUsingBackend) {
          this.lastError = 'MediaDecodeError';
          triggerFallback();
        }
      },
      { once: true },
    );

    // Watchdog: if HTML5 WAV hasn't started advancing after 1600ms, switch to fallback or flag stalled
    this.iosWatchdogTimerId = window.setTimeout(() => {
      this.iosWatchdogTimerId = null;
      if (token !== this.musicToken || !this.playing || this.webMusicUsingBackend) return;
      if (!this.mediaHasAdvanced && el.currentTime <= 0.002) {
        triggerFallback();
      }
    }, 1600);

    attemptPlay();
  }

  /**
   * Called from any user tap during gameplay if browser autoplay stalled audio startup.
   */
  retryPlaybackFromGesture(): void {
    if (!this.playing) return;

    const ctx = this.ensureContext();
    if (ctx.state !== 'running') {
      void ctx.resume().then(() => {
        if (this.webMusicUsingBackend && ctx.state === 'running') {
          this.unlocked = true;
          this.playbackStalled = false;
        }
      }).catch(() => undefined);
    }

    if (this.webMusicUsingBackend) {
      this.playbackStalled = false;
      return;
    }

    if (this.musicEl && this.musicEl.paused && !this.musicEl.ended) {
      this.musicEl.muted = false;
      this.musicEl.volume = this.musicVolume;
      this.musicEl
        .play()
        .then(() => {
          this.unlocked = true;
          this.playbackStalled = false;
          this.lastError = '';
        })
        .catch(() => {
          // If HTML5 <audio> still fails on this track, immediately switch to Web Audio on this tap!
          if (this.currentBuffer && this.playing && !this.mediaHasAdvanced) {
            this.revokeGameplayWavUrl();
            this.startWebAudioGameplay(this.currentBuffer, this.leadInDurationMs, 0);
          }
        });
    }
  }

  private getSmoothMediaMs(): number {
    const nowPerf = performance.now();
    const el = this.musicEl;

    if (!this.mediaHasAdvanced) {
      if (el && !el.paused && Number.isFinite(el.currentTime) && el.currentTime > 0.002) {
        const rawMediaMs = el.currentTime * 1000;
        this.mediaHasAdvanced = true;
        this.playbackStalled = false;
        this.clearIosWatchdog();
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

    if (this.webMusicUsingBackend && this.ctx) {
      this.webPausedSongSec = this.ctx.currentTime - this.webSongStartCtxSec;
      this.stopWebMusicNode();
      this.playing = false;
      return;
    }

    this.pausedMediaMs = Math.max(0, this.getSmoothMediaMs());
    if (this.musicEl && !this.musicEl.paused) {
      this.musicEl.pause();
    }
    this.playing = false;
  }

  resume(): void {
    if (this.playing) return;

    if (this.webMusicUsingBackend && this.webPausedSongSec !== null && this.currentBuffer) {
      const resumeSec = this.webPausedSongSec;
      this.webPausedSongSec = null;
      this.startWebAudioGameplay(this.currentBuffer, 0, resumeSec);
      return;
    }

    if (this.pausedMediaMs === null || !this.musicEl) return;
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
    this.clearIosWatchdog();
    this.stopPreview();
    this.stopMetronomeLoop();
    this.stopWebMusicNode();

    if (this.musicEl) {
      try {
        this.musicEl.pause();
      } catch {
        // Ignore
      }
    }
    this.revokeGameplayWavUrl();
    this.currentBuffer = null;
    this.currentMediaUrl = undefined;
    this.pausedMediaMs = null;
    this.webPausedSongSec = null;
    this.webMusicUsingBackend = false;
    this.playing = false;
    this.playbackStalled = false;
    this.mediaHasAdvanced = false;
    this.lastObservedMediaMs = -1;
  }

  /**
   * Plays a ~10s chorus preview clip on Song Select:
   * - On Android / Desktop when AudioBuffer is available: instant Web Audio playback (no WAV encoding!).
   * - For zero-decode custom track preview (buffer === null, mediaUrl provided) or iOS/iPadOS:
   *   streams via native <audio playsinline>.
   */
  playPreview(
    buffer: AudioBuffer | null,
    startSec = 0,
    durationSec = 10,
    mediaUrl?: string,
    durationSecHint?: number,
  ): void {
    this.stopPreview();

    const token = ++this.previewToken;
    const totalDur = buffer?.duration ?? durationSecHint ?? 120;
    const safeStart = Math.max(0, Math.min(startSec, Math.max(0, totalDur - 2)));
    const actualDur = Math.max(1.5, Math.min(durationSec, Math.max(2, totalDur - safeStart)));

    // Fast, permanently unlocked Web Audio preview on Android & Desktop when buffer is ready
    if (!this.useIosHtmlBackend && buffer) {
      const ctx = this.ensureContext();
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => undefined);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.previewGain!);

      const targetVol = Math.min(1, this.musicVolume * 0.85);
      const now = ctx.currentTime;
      this.previewGain!.gain.cancelScheduledValues(now);
      this.previewGain!.gain.setValueAtTime(targetVol, now);
      const fadeStart = now + Math.max(0.4, actualDur - 0.7);
      this.previewGain!.gain.setValueAtTime(targetVol, fadeStart);
      this.previewGain!.gain.linearRampToValueAtTime(0.0001, now + actualDur);

      src.start(now, safeStart, actualDur);
      this.webPreviewSource = src;
      this.webPreviewStartCtxSec = now;
      this.webPreviewOffsetSec = safeStart;
      this.previewBuffer = buffer;
      this.previewPlaying = true;
      this.setPreviewState('playing');

      this.previewStopTimerId = window.setTimeout(() => {
        if (token === this.previewToken) {
          this.stopPreview();
        }
      }, actualDur * 1000);
      return;
    }

    // Native <audio playsinline> preview (iOS/iPadOS OR instant zero-decode custom track URL)
    this.ensureElements();
    const url = mediaUrl ?? (buffer ? this.getOrBuildPreviewWavUrl(buffer) : null);
    if (!url || !this.previewEl) return;

    const el = this.previewEl;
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
          if (
            token !== this.previewToken ||
            !this.previewPlaying ||
            !this.previewEl ||
            step >= steps
          ) {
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
    if (this.webPreviewSource) {
      try {
        this.webPreviewSource.stop();
        this.webPreviewSource.disconnect();
      } catch {
        // Ignore
      }
      this.webPreviewSource = null;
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
   * - Negative during lead-in countdown (-1800ms -> 0ms).
   * - Hardware-clocked (Web Audio) or sample-exact PLL-smoothed (iOS HTML5) during playback.
   */
  getSongTimeMs(userOffsetMs = 0): number {
    if (this.webMusicUsingBackend) {
      if (!this.playing && this.webPausedSongSec !== null) {
        return this.webPausedSongSec * 1000 - userOffsetMs;
      }
      if (!this.ctx) return -this.leadInDurationMs - userOffsetMs;
      return (this.ctx.currentTime - this.webSongStartCtxSec) * 1000 - userOffsetMs;
    }

    if (!this.playing && this.pausedMediaMs !== null) {
      return this.pausedMediaMs - this.leadInDurationMs - userOffsetMs;
    }
    return this.getSmoothMediaMs() - this.leadInDurationMs - userOffsetMs;
  }

  /**
   * Starts a continuous looping 120 BPM metronome using the exact same audio backend as gameplay.
   */
  async startMetronomeLoop(): Promise<void> {
    this.stopMetronomeLoop();

    if (!this.useIosHtmlBackend) {
      const ctx = this.ensureContext();
      if (ctx.state !== 'running') {
        await ctx.resume().catch(() => undefined);
      }
      const bufs = this.ensureWebSfxBuffers();
      const src = ctx.createBufferSource();
      src.buffer = bufs.metroLoop120;
      src.loop = true;
      src.connect(this.metroGain!);
      this.metroGain!.gain.value = Math.max(0.45, this.sfxVolume);
      const startAt = ctx.currentTime + 0.02;
      src.start(startAt);
      this.webMetroSource = src;
      this.webMetroStartCtxSec = startAt;
      this.metroRunning = true;
      this.unlocked = true;
      return;
    }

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
    if (this.webMetroSource) {
      try {
        this.webMetroSource.stop();
        this.webMetroSource.disconnect();
      } catch {
        // Ignore
      }
      this.webMetroSource = null;
    }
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
    if (!this.metroRunning) return null;

    if (!this.useIosHtmlBackend && this.ctx) {
      const elapsedMs = (this.ctx.currentTime - this.webMetroStartCtxSec) * 1000;
      if (elapsedMs < 0) return null;
      return ((elapsedMs % 500) + 500) % 500;
    }

    if (!this.metroEl) return null;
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

    let currentSec = 0;
    if (this.playing) {
      currentSec = Math.max(0, this.getSongTimeMs(0) / 1000);
    } else if (this.webPreviewSource && this.ctx) {
      currentSec = Math.max(
        0,
        this.webPreviewOffsetSec + (this.ctx.currentTime - this.webPreviewStartCtxSec),
      );
    } else if (this.previewEl) {
      currentSec = Math.max(0, this.previewEl.currentTime);
    }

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

  private playWebSfxBuffer(buf: AudioBuffer, volScale = 1.0): void {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => undefined);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volScale));
    src.connect(gain);
    gain.connect(this.sfxGain!);
    src.start();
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
    if (this.playing) {
      this.retryPlaybackFromGesture();
    }
    const row = Math.max(0, Math.min(3, Math.floor(panel / 4)));
    if (!this.useIosHtmlBackend) {
      const bufs = this.ensureWebSfxBuffers();
      this.playWebSfxBuffer(bufs.tap[row], 0.9);
      return;
    }
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(sfx.tap[row], 0.9);
  }

  playClapSfx(): void {
    if (!this.useIosHtmlBackend) {
      const bufs = this.ensureWebSfxBuffers();
      this.playWebSfxBuffer(bufs.clap, 1.0);
      return;
    }
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(sfx.clap, 1.0);
  }

  playMetronomeClick(accent: boolean): void {
    if (!this.useIosHtmlBackend) {
      const bufs = this.ensureWebSfxBuffers();
      this.playWebSfxBuffer(accent ? bufs.metroAccent : bufs.metroTick, 1.0);
      return;
    }
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(accent ? sfx.metroAccent : sfx.metroTick, 1.0);
  }

  playStageFailSfx(): void {
    if (!this.useIosHtmlBackend) {
      const bufs = this.ensureWebSfxBuffers();
      this.playWebSfxBuffer(bufs.stageFail, 1.0);
      return;
    }
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(sfx.stageFail, 1.0);
  }

  playResultFanfare(cleared: boolean): void {
    if (!this.useIosHtmlBackend) {
      const bufs = this.ensureWebSfxBuffers();
      this.playWebSfxBuffer(cleared ? bufs.clearFanfare : bufs.failFanfare, 0.95);
      return;
    }
    const sfx = this.ensureSfxUrls();
    this.playSfxUrl(cleared ? sfx.clearFanfare : sfx.failFanfare, 0.95);
  }

  async playHtmlAudioTestBeep(): Promise<boolean> {
    if (!this.useIosHtmlBackend) {
      try {
        const ctx = this.ensureContext();
        if (ctx.state !== 'running') await ctx.resume();
        const bufs = this.ensureWebSfxBuffers();
        this.playWebSfxBuffer(bufs.clearFanfare, 1.0);
        this.unlocked = ctx.state === 'running';
        this.lastError = '';
        return this.unlocked;
      } catch (err) {
        this.lastError = err instanceof Error ? err.name : 'PlayFailed';
        return false;
      }
    }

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
