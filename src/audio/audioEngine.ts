/**
 * Tiny valid 44-byte + 160-sample silent 8kHz mono PCM WAV as a data URI.
 * Playing this via an <audio playsinline> element inside a user gesture forces iPadOS/iOS Safari
 * (including Home Screen PWAs) out of the Silent-Mode-muted "ambient" category into "playback".
 */
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private iosAudioEl: HTMLAudioElement | null = null;
  private iosPlaybackUnlocked = false;

  private activeSource: AudioBufferSourceNode | null = null;
  private previewSource: AudioBufferSourceNode | null = null;
  private previewGain: GainNode | null = null;
  private previewPlaying = false;
  private currentBuffer: AudioBuffer | null = null;
  private songZeroCtxTime = 0;
  private pausedSongMs: number | null = null;
  private playing = false;
  private musicVolume = 0.85;
  private sfxVolume = 0.75;

  private ensureIosAudioElement(): HTMLAudioElement | null {
    if (typeof document === 'undefined' || typeof Audio === 'undefined') return null;
    if (!this.iosAudioEl) {
      const el = document.createElement('audio');
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.setAttribute('x-webkit-airplay', 'deny');
      el.preload = 'auto';
      el.loop = true;
      el.muted = false;
      el.volume = 0.01;
      el.src = SILENT_WAV_DATA_URI;
      this.iosAudioEl = el;
    }
    return this.iosAudioEl;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.musicGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);

      // Pre-generate short white-noise buffer for snappy claps & clicks
      const length = Math.floor(this.ctx.sampleRate * 0.08);
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.25));
      }
    }
    return this.ctx;
  }

  private resumeIfNeeded(ctx: AudioContext): Promise<void> {
    // Check !== 'running' (NOT just === 'suspended') to handle iPadOS Safari's 'interrupted' state!
    if (ctx.state !== 'running') {
      return ctx.resume().catch(() => undefined);
    }
    return Promise.resolve();
  }

  private activateIosPlaybackChannel(): void {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore on browsers without navigator.audioSession
    }

    const el = this.ensureIosAudioElement();
    if (el && el.paused) {
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.iosPlaybackUnlocked = true;
        }).catch(() => undefined);
      }
    }
  }

  private deactivateIosKeepAlive(): void {
    if (this.iosAudioEl && !this.iosAudioEl.paused && !this.playing && !this.previewPlaying) {
      try {
        this.iosAudioEl.pause();
      } catch {
        // Ignore
      }
    }
  }

  /** Must be called synchronously inside a user gesture handler (touchend/click) on iPad Safari. */
  async unlock(): Promise<void> {
    this.activateIosPlaybackChannel();

    const ctx = this.ensureContext();
    const resumePromise = this.resumeIfNeeded(ctx);

    try {
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context is not yet ready
    }

    await resumePromise;
  }

  isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running' && this.iosPlaybackUnlocked;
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
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.015);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.015);
    }
  }

  async decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    const copy = arrayBuffer.slice(0);
    // Support both Promise-based and callback-based decodeAudioData on older Safari WebKit
    return new Promise<AudioBuffer>((resolve, reject) => {
      const maybePromise = ctx.decodeAudioData(
        copy,
        (decoded) => resolve(decoded),
        (err) => reject(err ?? new Error('Failed to decode audio data')),
      );
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Rejection already handled via errorCallback
        });
      }
    });
  }

  /**
   * Starts playing an AudioBuffer with an optional negative lead-in countdown in ms.
   */
  startSong(buffer: AudioBuffer, leadInMs = 1600): void {
    this.stopPreview();
    this.stop();
    this.activateIosPlaybackChannel();
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);

    this.currentBuffer = buffer;
    const now = ctx.currentTime;
    const startDelaySec = Math.max(0.05, leadInMs / 1000);
    this.songZeroCtxTime = now + startDelaySec;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.musicGain!);
    src.start(this.songZeroCtxTime, 0);

    this.activeSource = src;
    this.pausedSongMs = null;
    this.playing = true;
  }

  pause(): void {
    if (!this.playing || !this.ctx) return;
    this.pausedSongMs = (this.ctx.currentTime - this.songZeroCtxTime) * 1000;
    this.disconnectActiveSource();
    this.playing = false;
    this.deactivateIosKeepAlive();
  }

  resume(): void {
    if (this.playing || this.pausedSongMs === null || !this.currentBuffer) return;
    this.activateIosPlaybackChannel();
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);

    const resumeLeadSec = 0.06;
    const now = ctx.currentTime;
    const pausedSec = this.pausedSongMs / 1000;

    const src = ctx.createBufferSource();
    src.buffer = this.currentBuffer;
    src.connect(this.musicGain!);

    if (pausedSec < 0) {
      this.songZeroCtxTime = now + resumeLeadSec - pausedSec;
      src.start(this.songZeroCtxTime, 0);
    } else {
      const clampedOffset = Math.min(pausedSec, Math.max(0, this.currentBuffer.duration - 0.01));
      this.songZeroCtxTime = now + resumeLeadSec - clampedOffset;
      src.start(now + resumeLeadSec, clampedOffset);
    }

    this.activeSource = src;
    this.pausedSongMs = null;
    this.playing = true;
  }

  stop(): void {
    this.stopPreview();
    this.disconnectActiveSource();
    this.currentBuffer = null;
    this.pausedSongMs = null;
    this.playing = false;
    this.deactivateIosKeepAlive();
  }

  /**
   * Plays a short chorus preview clip on Song Select with smooth fade-in and fade-out.
   */
  playPreview(buffer: AudioBuffer, startSec = 0, durationSec = 10): void {
    this.stopPreview();
    this.activateIosPlaybackChannel();
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);

    const safeStart = Math.max(0, Math.min(startSec, Math.max(0, buffer.duration - 2)));
    const actualDur = Math.max(1.5, Math.min(durationSec, buffer.duration - safeStart));
    const now = ctx.currentTime;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.85, now + 0.22);
    const fadeOutStart = now + Math.max(0.4, actualDur - 0.75);
    gain.gain.setValueAtTime(0.85, fadeOutStart);
    gain.gain.linearRampToValueAtTime(0.001, now + actualDur);
    gain.connect(this.musicGain!);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(gain);
    src.onended = () => {
      if (this.previewSource === src) {
        this.previewSource = null;
        this.previewGain = null;
        this.previewPlaying = false;
        this.deactivateIosKeepAlive();
      }
    };
    src.start(now, safeStart, actualDur);

    this.previewSource = src;
    this.previewGain = gain;
    this.previewPlaying = true;
  }

  stopPreview(): void {
    if (this.previewSource) {
      try {
        this.previewSource.onended = null;
        this.previewSource.stop();
      } catch {
        // Already ended
      }
      this.previewSource.disconnect();
      this.previewSource = null;
    }
    if (this.previewGain) {
      this.previewGain.disconnect();
      this.previewGain = null;
    }
    this.previewPlaying = false;
    this.deactivateIosKeepAlive();
  }

  isPreviewPlaying(): boolean {
    return this.previewPlaying;
  }

  private disconnectActiveSource(): void {
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Source may have already finished
      }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /**
   * Returns current musical playback time in ms, compensated by hardware output latency and userOffsetMs.
   */
  getSongTimeMs(userOffsetMs = 0): number {
    if (!this.ctx) return 0;
    if (!this.playing && this.pausedSongMs !== null) {
      return this.pausedSongMs - userOffsetMs;
    }
    const rawLatencySec = (this.ctx.baseLatency ?? 0) + (this.ctx.outputLatency ?? 0);
    const hwLatencyMs = Math.max(0, Math.min(250, rawLatencySec * 1000));
    return (this.ctx.currentTime - this.songZeroCtxTime) * 1000 - hwLatencyMs - userOffsetMs;
  }

  songTimeMsToCtxTime(songTimeMs: number, userOffsetMs = 0): number {
    return this.songZeroCtxTime + (songTimeMs + userOffsetMs) / 1000;
  }

  getSpectrumLevels(barCount = 8): number[] {
    const out = new Array<number>(barCount).fill(0.12);
    if (!this.analyser || !this.freqBins || (!this.playing && !this.previewPlaying)) {
      return out;
    }
    this.analyser.getByteFrequencyData(this.freqBins);
    const usable = Math.min(this.freqBins.length, 24);
    const step = Math.max(1, Math.floor(usable / barCount));
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      const start = Math.min(usable - 1, i * step);
      const end = Math.min(usable, start + step);
      for (let j = start; j < end; j++) {
        sum += this.freqBins[j];
      }
      const avg = sum / Math.max(1, end - start) / 255;
      out[i] = Math.max(0.1, Math.min(1, Math.pow(avg, 0.85)));
    }
    return out;
  }

  playTapSfx(panel: number): void {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);
    const now = ctx.currentTime;

    const row = Math.floor(panel / 4);
    const baseFreq = 920 + (3 - row) * 95;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.42, now + 0.038);

    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.046);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 2600;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.14, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.sfxGain!);
      noise.start(now);
      noise.stop(now + 0.025);
    }
  }

  playClapSfx(whenCtxTime?: number): void {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);
    const t = Math.max(ctx.currentTime, whenCtxTime ?? ctx.currentTime);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850;
      bp.Q.value = 1.4;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.45, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

      noise.connect(bp);
      bp.connect(gain);
      gain.connect(this.sfxGain!);
      noise.start(t);
      noise.stop(t + 0.06);
    }

    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(1400, t);
    body.frequency.exponentialRampToValueAtTime(620, t + 0.025);
    bodyGain.gain.setValueAtTime(0.18, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
    body.connect(bodyGain);
    bodyGain.connect(this.sfxGain!);
    body.start(t);
    body.stop(t + 0.032);
  }

  playMetronomeClick(accent: boolean, whenCtxTime?: number): void {
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);
    const t = Math.max(ctx.currentTime, whenCtxTime ?? ctx.currentTime);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 990 : 660, t + 0.045);

    gain.gain.setValueAtTime(accent ? 0.55 : 0.35, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playStageFailSfx(): void {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.55);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.55);

    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  playResultFanfare(cleared: boolean): void {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    void this.resumeIfNeeded(ctx);
    const now = ctx.currentTime + 0.04;
    const freqs = cleared ? [523.25, 659.25, 783.99, 1046.5] : [440, 392, 349.23, 329.63];

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.075;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.34);
    });
  }
}
