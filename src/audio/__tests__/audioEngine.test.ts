import { describe, expect, it, vi } from 'vitest';
import { AudioEngine, isAppleMobilePlatform } from '../audioEngine';

function createMockAudioContext() {
  let currentTime = 10.0;
  let state: AudioContextState = 'running';
  const startedSources: { when: number; offset: number; duration?: number; stopped: boolean }[] = [];

  const mockCtx = {
    get currentTime() {
      return currentTime;
    },
    get state() {
      return state;
    },
    sampleRate: 48000,
    destination: {},
    resume: vi.fn(async () => {
      state = 'running';
    }),
    createGain: vi.fn(() => ({
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    })),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => {
      const rec = { when: 0, offset: 0, duration: undefined as number | undefined, stopped: false };
      startedSources.push(rec);
      return {
        buffer: null as AudioBuffer | null,
        loop: false,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn((when = 0, offset = 0, duration?: number) => {
          rec.when = when;
          rec.offset = offset;
          rec.duration = duration;
        }),
        stop: vi.fn(() => {
          rec.stopped = true;
        }),
      };
    }),
  };

  return {
    mockCtx,
    startedSources,
    advanceSec(dt: number) {
      currentTime += dt;
    },
    setState(s: AudioContextState) {
      state = s;
    },
  };
}

function makeFakeBuffer(durationSec = 180, sampleRate = 48000): AudioBuffer {
  const length = Math.round(durationSec * sampleRate);
  const ch = new Float32Array(Math.min(length, 4096));
  return {
    numberOfChannels: 2,
    length,
    sampleRate,
    duration: durationSec,
    getChannelData: () => ch,
  } as unknown as AudioBuffer;
}

describe('AudioEngine platform routing & Web Audio backend (v1.10.0)', () => {
  it('routes Android (Pixel 8) & Desktop to Web Audio API, and iOS/iPadOS to HTML5 <audio>', () => {
    // Google Pixel 8 (Android 14/15 Chrome)
    expect(
      isAppleMobilePlatform(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        'Linux armv81',
        5,
      ),
    ).toBe(false);

    // Desktop macOS Safari / Chrome
    expect(
      isAppleMobilePlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
        'MacIntel',
        0,
      ),
    ).toBe(false);

    // iPadOS 13+ desktop-class Safari (reports MacIntel + maxTouchPoints > 1)
    expect(
      isAppleMobilePlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
        'MacIntel',
        5,
      ),
    ).toBe(true);

    // iPhone Safari
    expect(
      isAppleMobilePlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        'iPhone',
        5,
      ),
    ).toBe(true);
  });

  it('advances song clock smoothly through lead-in, playback, pause, and resume on Android Web Audio backend', async () => {
    const { mockCtx, startedSources, advanceSec } = createMockAudioContext();
    const origWindow = globalThis.window;
    (globalThis as unknown as { window: unknown }).window = {
      AudioContext: vi.fn(() => mockCtx),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };

    try {
      const engine = new AudioEngine('webaudio');
      expect(engine.getBackendMode()).toBe('webaudio');

      await engine.unlock();
      expect(engine.isUnlocked()).toBe(true);

      const buf = makeFakeBuffer(224, 48000);
      engine.startSong(buf, 1800);

      // Immediately after start: song clock is at -1800ms (READY countdown)
      expect(engine.getSongTimeMs(0)).toBeCloseTo(-1800, 1);
      expect(startedSources).toHaveLength(1);
      expect(startedSources[0].when).toBeCloseTo(11.8, 3); // currentTime 10.0 + 1.8s leadIn

      // Advance 1.8s -> reaches exact sample 0 of song!
      advanceSec(1.8);
      expect(engine.getSongTimeMs(0)).toBeCloseTo(0, 1);

      // Advance 12.5s into the song
      advanceSec(12.5);
      expect(engine.getSongTimeMs(0)).toBeCloseTo(12500, 1);
      expect(engine.getSongTimeMs(50)).toBeCloseTo(12450, 1);

      // Pause & verify clock holds while time passes
      engine.pause();
      advanceSec(5.0);
      expect(engine.getSongTimeMs(0)).toBeCloseTo(12500, 1);
      expect(startedSources[0].stopped).toBe(true);

      // Resume & verify new source starts at exact paused offset (12.5s)
      engine.resume();
      expect(startedSources).toHaveLength(2);
      expect(startedSources[1].offset).toBeCloseTo(12.5, 3);
      advanceSec(2.0);
      expect(engine.getSongTimeMs(0)).toBeCloseTo(14500, 1);

      // Metronome loop on Web Audio backend returns smooth [0, 500) phase
      await engine.startMetronomeLoop();
      advanceSec(0.145); // 20ms start margin + 125ms into beat
      const phase = engine.getMetronomeBeatPhaseMs();
      expect(phase).not.toBeNull();
      expect(phase!).toBeCloseTo(125, 1);

      engine.stop();
      expect(engine.isPlaying()).toBe(false);
    } finally {
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  });
});
