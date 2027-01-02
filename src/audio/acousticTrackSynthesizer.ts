import type { SynthArrangement, SynthSectionRole } from '../types/game';

export interface AcousticSectionSpec {
  name: string;
  role: SynthSectionRole;
  bars: number;
  energy: number;
  intensity: number;
  drums: number;
  bass: number;
  pad: number;
  chords: readonly (readonly number[])[];
  melody: readonly (readonly (number | null)[])[];
}

export interface AcousticTrackSpec {
  id: string;
  bpm: number;
  beatsPerBar: number;
  stepsPerBeat: number;
  reverbWet: number;
  sections: readonly AcousticSectionSpec[];
}

const acousticBufferCache = new Map<string, AudioBuffer>();

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function panGains(pan: number): [number, number] {
  const angle = (pan + 1) * 0.25 * Math.PI;
  return [Math.cos(angle), Math.sin(angle)];
}

export function totalBarsOfAcousticSpec(spec: AcousticTrackSpec): number {
  return spec.sections.reduce((acc, s) => acc + s.bars, 0);
}

export function buildAcousticArrangement(spec: AcousticTrackSpec): SynthArrangement {
  const sections: SynthArrangement['sections'] = [];
  let cursor = 0;
  for (const s of spec.sections) {
    sections.push({
      fromBar: cursor,
      toBar: cursor + s.bars,
      role: s.role,
      energy: s.energy,
      intensity: s.intensity,
    });
    cursor += s.bars;
  }
  return { sections };
}

function synthGrandPiano(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  midi: number,
  durSec: number,
  amp: number,
  pan = 0,
  bright = 1.0,
): void {
  const f = midiToFreq(midi);
  const start = Math.floor(startSec * sr);
  const len = Math.floor((durSec + 0.42) * sr);
  const [pL, pR] = panGains(pan);
  const w = (2 * Math.PI * f) / sr;
  const baseRate = 1.45 / Math.max(0.4, Math.min(2.2, durSec));

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const attack = t < 0.005 ? t / 0.005 : 1;
    const rel = t > durSec ? Math.exp(-(t - durSec) * 9.5) : 1;
    const baseDecay = Math.exp(-t * baseRate);
    const h2 = Math.exp(-t * 3.8) * bright;
    const h3 = Math.exp(-t * 7.2) * bright;
    const h4 = Math.exp(-t * 13.0) * bright;
    const sig =
      Math.sin(w * i) * 0.62 +
      Math.sin(w * 2.0005 * i) * 0.26 * h2 +
      Math.sin(w * 3.0015 * i) * 0.13 * h3 +
      Math.sin(w * 4.003 * i) * 0.06 * h4;
    const s = sig * attack * baseDecay * rel * amp;
    L[start + i] += s * pL;
    R[start + i] += s * pR;
  }
}

function synthAcousticViolin(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  midi: number,
  durSec: number,
  amp: number,
  pan = 0,
  solo = false,
): void {
  const f = midiToFreq(midi);
  const start = Math.floor(startSec * sr);
  const relTail = 0.22;
  const len = Math.floor((durSec + relTail) * sr);
  const [pL, pR] = panGains(pan);

  let phase = 0;
  const attSec = solo ? 0.045 : 0.14;
  const vibAmt = solo ? 0.007 : 0.004;

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const attack = Math.min(1, t / attSec);
    const rel = t > durSec ? Math.max(0, 1 - (t - durSec) / relTail) : 1;
    const vib = t > 0.08 ? 1 + vibAmt * Math.sin(2 * Math.PI * 5.4 * t) : 1;
    phase += (2 * Math.PI * f * vib) / sr;

    const sig =
      Math.sin(phase) * 0.56 +
      Math.sin(phase * 2) * 0.26 +
      Math.sin(phase * 3) * 0.13 +
      Math.sin(phase * 4) * 0.06 +
      Math.sin(phase * 5) * 0.02;

    const s = sig * attack * rel * amp;
    L[start + i] += s * pL;
    R[start + i] += s * pR;
  }
}

function synthAcousticGuitar(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  midi: number,
  durSec: number,
  amp: number,
  pan: number,
  rng: () => number,
): void {
  const f = midiToFreq(midi);
  const period = Math.max(8, Math.round(sr / f));
  const ring = new Float32Array(period);
  let smooth = 0;
  for (let i = 0; i < period; i++) {
    const raw = rng() * 0.62 + Math.sin((2 * Math.PI * i) / period) * 0.38;
    smooth += 0.45 * (raw - smooth);
    ring[i] = smooth;
  }

  const start = Math.floor(startSec * sr);
  const len = Math.floor((durSec + 0.14) * sr);
  const [pL, pR] = panGains(pan);
  let idx = 0;
  let prev = ring[period - 1];

  for (let i = 0; i < len && start + i < L.length; i++) {
    const cur = ring[idx];
    const next = (cur + prev) * 0.5 * 0.995;
    ring[idx] = next;
    prev = cur;
    idx = (idx + 1) % period;

    const t = i / sr;
    const rel = t > durSec ? Math.max(0, 1 - (t - durSec) / 0.1) : 1;
    const s = cur * rel * amp;
    L[start + i] += s * pL;
    R[start + i] += s * pR;
  }
}

function synthUprightWoodBass(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  midi: number,
  durSec: number,
  amp: number,
): void {
  const f = midiToFreq(midi);
  const start = Math.floor(startSec * sr);
  const len = Math.floor((durSec + 0.08) * sr);
  const w = (2 * Math.PI * f) / sr;

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const attack = Math.min(1, t / 0.006);
    const rel = t > durSec ? Math.max(0, 1 - (t - durSec) / 0.07) : 1;
    const decay = Math.exp(-t * 4.5);
    const thumb = Math.exp(-t * 18) * 0.12;
    const sig =
      Math.sin(w * i) * 0.72 +
      Math.sin(w * 2 * i) * (0.24 + thumb * 0.6) +
      Math.sin(w * 3 * i) * 0.07 * Math.exp(-t * 10);

    const s = sig * attack * decay * rel * amp;
    L[start + i] += s * 0.72;
    R[start + i] += s * 0.72;
  }
}

function synthFolkKick(L: Float32Array, R: Float32Array, sr: number, startSec: number, amp: number): void {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(0.32 * sr);
  let phase = 0;
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const f = 48 + 68 * Math.exp(-t * 18);
    phase += (2 * Math.PI * f) / sr;
    const env = Math.exp(-t * 8.2);
    const beater = t < 0.005 ? Math.sin((t / 0.005) * Math.PI) * 0.28 : 0;
    const s = (Math.sin(phase) + beater) * env * amp;
    L[start + i] += s;
    R[start + i] += s;
  }
}

function synthFolkBrushSnare(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  amp: number,
  rng: () => number,
): void {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(0.14 * sr);
  let prev = 0;
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const n = rng();
    const hp = n - prev * 0.72;
    prev = n;
    const shell = Math.sin(2 * Math.PI * 220 * t) * Math.exp(-t * 40) * 0.12;
    const wires = hp * Math.exp(-t * 24) * 0.34;
    const s = (shell + wires) * amp;
    L[start + i] += s;
    R[start + i] += s;
  }
}

function synthFolkHat(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  startSec: number,
  amp: number,
  crash: boolean,
  rng: () => number,
  pan = 0.2,
): void {
  const dur = crash ? 0.72 : 0.048;
  const start = Math.floor(startSec * sr);
  const len = Math.floor(dur * sr);
  const [pL, pR] = panGains(pan);
  let prev = 0;
  const decay = crash ? 4.2 : 58;

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const n = rng();
    const hp = n - prev * 0.91;
    prev = n;
    const shimmer =
      (Math.sin(2 * Math.PI * 3140 * t) +
        Math.sin(2 * Math.PI * 4680 * t) +
        Math.sin(2 * Math.PI * 6290 * t)) *
      0.08;
    const s = (hp * 0.42 + shimmer) * Math.exp(-t * decay) * amp;
    L[start + i] += s * pL;
    R[start + i] += s * pR;
  }
}

function applyWarmRoomAmbience(L: Float32Array, R: Float32Array, wet: number): void {
  if (wet <= 0.01) return;
  const bL1 = new Float32Array(941);
  const bL2 = new Float32Array(1381);
  const bR1 = new Float32Array(970);
  const bR2 = new Float32Array(1418);
  let iL1 = 0;
  let iL2 = 0;
  let iR1 = 0;
  let iR2 = 0;
  let lpL1 = 0;
  let lpL2 = 0;
  let lpR1 = 0;
  let lpR2 = 0;
  const fb = 0.42;

  for (let i = 0; i < L.length; i++) {
    const inL = L[i];
    const inR = R[i];

    lpL1 += 0.25 * (bL1[iL1] - lpL1);
    bL1[iL1] = inL + lpL1 * fb;
    iL1 = (iL1 + 1) % bL1.length;

    lpL2 += 0.22 * (bL2[iL2] - lpL2);
    bL2[iL2] = inL + lpL2 * fb;
    iL2 = (iL2 + 1) % bL2.length;

    lpR1 += 0.25 * (bR1[iR1] - lpR1);
    bR1[iR1] = inR + lpR1 * fb;
    iR1 = (iR1 + 1) % bR1.length;

    lpR2 += 0.22 * (bR2[iR2] - lpR2);
    bR2[iR2] = inR + lpR2 * fb;
    iR2 = (iR2 + 1) % bR2.length;

    L[i] = inL + (lpL1 + lpL2) * 0.5 * wet;
    R[i] = inR + (lpR1 + lpR2) * 0.5 * wet;
  }
}

/**
 * Renders a full-length pure-acoustic track (Folk Guitar + Grand Piano + Upright Bass + Warm Violin)
 * directly into a stereo AudioBuffer on-device with zero bundled audio files.
 */
export async function renderAcousticTrack(
  spec: AcousticTrackSpec,
  ctx: AudioContext,
): Promise<AudioBuffer> {
  // Render at 22050–44100Hz (using 32000Hz max keeps iPad synthesis fast ~280ms while crisp & full-bandwidth!)
  const sr = Math.min(32000, Math.max(22050, Math.round(ctx.sampleRate || 32000)));
  const cacheKey = `${spec.id}@${sr}`;
  const cached = acousticBufferCache.get(cacheKey);
  if (cached) return cached;

  const beatSec = 60 / spec.bpm;
  const barSec = beatSec * spec.beatsPerBar;
  const stepSec = beatSec / spec.stepsPerBeat;
  const stepsPerBar = spec.beatsPerBar * spec.stepsPerBeat;
  const totalBars = totalBarsOfAcousticSpec(spec);
  const totalSec = totalBars * barSec + 1.8;
  const totalSamples = Math.ceil(totalSec * sr);

  const L = new Float32Array(totalSamples);
  const R = new Float32Array(totalSamples);
  const rng = makeRng(20270102);

  let globalBar = 0;
  const pickPattern = [0, 1, 2, 3, 2, 1, 3, 2];

  for (const sec of spec.sections) {
    const isChorus = sec.role === 'chorus' || sec.role === 'final';
    const isBridge = sec.role === 'build' || sec.role === 'breakdown';

    for (let b = 0; b < sec.bars; b++) {
      const barStart = globalBar * barSec;
      const chord = sec.chords[b % sec.chords.length];
      const root = chord[0];
      const melBar = sec.melody[b % sec.melody.length];

      // 1. Warm acoustic violin ensemble pad
      if (sec.pad > 0.01) {
        for (let ci = 0; ci < chord.length; ci++) {
          const pan = ((ci % 3) - 1) * 0.42;
          synthAcousticViolin(L, R, sr, barStart, chord[ci] + 12, barSec * 0.96, 0.068 * sec.pad, pan, false);
        }
      }

      // 2. Steel-string acoustic guitar Travis fingerpicking arpeggio
      for (let st = 0; st < stepsPerBar; st++) {
        const n = chord[pickPattern[st % pickPattern.length] % chord.length] + (st >= 4 ? 12 : 0);
        synthAcousticGuitar(L, R, sr, barStart + st * stepSec, n + 12, stepSec * 2.2, 0.12 * sec.energy, -0.34, rng);
      }

      // 3. Warm upright wood bass
      if (sec.bass > 0.01) {
        synthUprightWoodBass(L, R, sr, barStart, root - 12, beatSec * 1.85, 0.24 * sec.bass);
        synthUprightWoodBass(L, R, sr, barStart + beatSec * 2, root - 5, beatSec * 1.75, 0.18 * sec.bass);
      }

      // 4. Folk brushed acoustic drums
      if (sec.drums > 0.01) {
        const dAmp = sec.drums;
        if (b === 0 && isChorus) {
          synthFolkHat(L, R, sr, barStart, 0.3 * dAmp, true, rng, -0.35);
        }
        synthFolkKick(L, R, sr, barStart, 0.26 * dAmp);
        synthFolkKick(L, R, sr, barStart + beatSec * 2.5, 0.19 * dAmp);
        synthFolkBrushSnare(L, R, sr, barStart + beatSec * 1, 0.16 * dAmp, rng);
        synthFolkBrushSnare(L, R, sr, barStart + beatSec * 3, 0.18 * dAmp, rng);
        for (let st = 0; st < stepsPerBar; st += 2) {
          synthFolkHat(L, R, sr, barStart + st * stepSec, 0.13 * dAmp, false, rng, 0.2);
        }
      }

      // 5. Grand piano lead melody (+ solo violin doubling in choruses & bridge)
      for (let st = 0; st < stepsPerBar; st++) {
        const midi = melBar[st];
        if (midi === null || midi === undefined) continue;
        let span = 1;
        while (st + span < stepsPerBar && melBar[st + span] === null) span++;
        const noteDur = Math.max(stepSec * 0.85, span * stepSec * 0.92);
        const t = barStart + st * stepSec;
        const lAmp = 0.3 * (0.76 + 0.24 * sec.energy);

        synthGrandPiano(L, R, sr, t, midi, noteDur, lAmp * 1.12, 0.08, 1.05);
        if (isChorus || isBridge) {
          synthAcousticViolin(L, R, sr, t, midi, noteDur, lAmp * 0.42, -0.14, true);
        }
      }

      globalBar++;
    }

    // Yield briefly between sections so Song Select UI stays 60fps responsive on iPad
    if (typeof window !== 'undefined') {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  }

  applyWarmRoomAmbience(L, R, spec.reverbWet);

  // Soft-clip master & normalize to -1.0 dBFS
  let peak = 0.001;
  for (let i = 0; i < totalSamples; i++) {
    L[i] = Math.tanh(L[i] * 1.12);
    R[i] = Math.tanh(R[i] * 1.12);
    const aL = Math.abs(L[i]);
    const aR = Math.abs(R[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  const scale = 0.89 / peak;
  for (let i = 0; i < totalSamples; i++) {
    L[i] *= scale;
    R[i] *= scale;
  }

  const audioBuffer = ctx.createBuffer(2, totalSamples, sr);
  audioBuffer.copyToChannel(L, 0);
  audioBuffer.copyToChannel(R, 1);
  acousticBufferCache.set(cacheKey, audioBuffer);
  return audioBuffer;
}

/**
 * Track 01 — 《搖籃的星光》 (Cradle Starlight — 媽媽生孩子辛苦了)
 * 96 BPM, 4/4, C Major, 52 bars (~2:10) — Warm Acoustic Folk Guitar, Grand Piano, Upright Wood Bass & Solo Violin.
 */
export const CRADLE_STARLIGHT_SPEC: AcousticTrackSpec = {
  id: 'cradle-starlight',
  bpm: 96,
  beatsPerBar: 4,
  stepsPerBeat: 2,
  reverbWet: 0.12,
  sections: [
    {
      name: 'Intro',
      role: 'intro',
      bars: 4,
      energy: 0.48,
      intensity: 0.16,
      drums: 0.0,
      bass: 0.35,
      pad: 0.2,
      chords: [
        [48, 52, 55, 60], [45, 48, 52, 57], [41, 45, 48, 53], [43, 47, 50, 55],
      ],
      melody: [
        [72, null, 74, 76, 79, null, 76, null],
        [72, null, 74, 76, 72, null, null, null],
        [69, null, 72, 74, 76, null, 74, 72],
        [74, null, 71, null, 67, null, null, null],
      ],
    },
    {
      name: 'Verse 1',
      role: 'verse',
      bars: 8,
      energy: 0.6,
      intensity: 0.32,
      drums: 0.35,
      bass: 0.58,
      pad: 0.28,
      chords: [
        [48, 52, 55, 60], [43, 47, 50, 55], [45, 48, 52, 57], [40, 43, 47, 52],
        [41, 45, 48, 53], [48, 52, 55, 60], [50, 53, 57, 62], [43, 47, 50, 55],
      ],
      melody: [
        [67, 72, 72, null, 74, 72, 71, 69],
        [67, null, 71, 74, 71, null, null, null],
        [69, 72, 76, null, 74, 72, 69, null],
        [71, null, 67, null, 64, null, null, null],
        [69, 72, 74, null, 72, 69, 67, null],
        [72, 76, 79, null, 76, null, null, null],
        [74, 72, 69, 72, 74, null, 76, null],
        [74, null, null, null, 71, null, null, null],
      ],
    },
    {
      name: 'Pre-Chorus',
      role: 'build',
      bars: 4,
      energy: 0.74,
      intensity: 0.52,
      drums: 0.58,
      bass: 0.72,
      pad: 0.5,
      chords: [
        [41, 45, 48, 53], [43, 47, 50, 55], [40, 43, 47, 52], [45, 48, 52, 57],
      ],
      melody: [
        [76, 74, 72, null, 74, 76, 79, null],
        [77, 76, 74, null, 71, 74, 79, null],
        [76, 74, 71, null, 74, 76, 74, null],
        [72, null, 76, null, 79, null, null, null],
      ],
    },
    {
      name: 'Chorus 1',
      role: 'chorus',
      bars: 8,
      energy: 0.88,
      intensity: 0.74,
      drums: 0.78,
      bass: 0.86,
      pad: 0.65,
      chords: [
        [48, 52, 55, 60], [43, 47, 50, 55], [45, 48, 52, 57], [40, 43, 47, 52],
        [41, 45, 48, 53], [48, 52, 55, 60], [41, 45, 48, 53], [43, 47, 50, 55],
      ],
      melody: [
        [79, 81, 79, 76, 72, null, 76, 79],
        [74, 76, 74, 71, 67, null, null, null],
        [76, 79, 76, 72, 69, null, 72, 76],
        [71, 74, 76, null, 74, null, null, null],
        [77, 76, 74, 72, 69, null, 72, 74],
        [76, 79, 81, null, 79, null, null, null],
        [77, 76, 74, 72, 74, null, 76, null],
        [74, null, null, null, 72, null, null, null],
      ],
    },
    {
      name: 'Verse 2',
      role: 'verse',
      bars: 8,
      energy: 0.7,
      intensity: 0.48,
      drums: 0.6,
      bass: 0.72,
      pad: 0.42,
      chords: [
        [48, 52, 55, 60], [43, 47, 50, 55], [45, 48, 52, 57], [40, 43, 47, 52],
        [41, 45, 48, 53], [48, 52, 55, 60], [50, 53, 57, 62], [43, 47, 50, 55],
      ],
      melody: [
        [72, 74, 76, null, 74, 72, 67, null],
        [71, 69, 67, null, 71, 74, null, null],
        [72, 76, 79, null, 76, 74, 72, null],
        [74, 71, 67, null, 71, null, null, null],
        [72, 74, 76, null, 74, 72, 69, null],
        [72, 76, 79, null, 81, 79, null, null],
        [77, 74, 72, 74, 76, null, 74, null],
        [74, null, 71, null, 67, null, null, null],
      ],
    },
    {
      name: 'Bridge',
      role: 'build',
      bars: 4,
      energy: 0.82,
      intensity: 0.68,
      drums: 0.68,
      bass: 0.8,
      pad: 0.72,
      chords: [
        [41, 45, 48, 53], [40, 43, 47, 52], [50, 53, 57, 62], [43, 47, 50, 55],
      ],
      melody: [
        [81, 79, 77, 76, 77, null, 81, null],
        [79, 76, 74, 72, 76, null, null, null],
        [77, 76, 74, 72, 74, 76, 77, null],
        [79, null, 76, null, 74, null, null, null],
      ],
    },
    {
      name: 'Final Chorus',
      role: 'final',
      bars: 12,
      energy: 1.0,
      intensity: 0.92,
      drums: 0.92,
      bass: 0.96,
      pad: 0.78,
      chords: [
        [48, 52, 55, 60], [43, 47, 50, 55], [45, 48, 52, 57], [40, 43, 47, 52],
        [41, 45, 48, 53], [48, 52, 55, 60], [41, 45, 48, 53], [43, 47, 50, 55],
        [41, 45, 48, 53], [43, 47, 50, 55], [48, 52, 55, 60], [48, 52, 55, 60],
      ],
      melody: [
        [84, 81, 79, 76, 79, null, 81, 84],
        [79, 76, 74, 71, 74, null, null, null],
        [81, 79, 76, 72, 76, null, 79, 81],
        [79, 76, 74, null, 76, null, null, null],
        [81, 79, 77, 76, 74, null, 76, 77],
        [79, 81, 84, null, 81, null, null, null],
        [81, 79, 76, 74, 76, null, 74, null],
        [74, null, 79, null, 74, null, null, null],
        [81, 79, 77, 76, 74, 72, 74, 76],
        [74, 76, 79, null, 76, 74, null, null],
        [72, null, 76, null, 79, null, 84, null],
        [72, null, null, null, null, null, null, null],
      ],
    },
    {
      name: 'Outro',
      role: 'outro',
      bars: 4,
      energy: 0.4,
      intensity: 0.14,
      drums: 0.0,
      bass: 0.3,
      pad: 0.18,
      chords: [
        [41, 45, 48, 53], [43, 47, 50, 55], [48, 52, 55, 60], [48, 52, 55, 60],
      ],
      melody: [
        [76, null, 74, 72, 69, null, null, null],
        [74, null, 71, 69, 67, null, null, null],
        [72, null, 76, null, 79, null, null, null],
        [72, null, null, null, null, null, null, null],
      ],
    },
  ],
};
