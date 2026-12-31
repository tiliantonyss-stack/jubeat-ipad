import type { Chart, Difficulty, Note } from '../types/game';
import type { PatternChoreographyStyle, PreferredQuadFamily } from './bundledTrackCatalog';

export interface ChordBreakdown {
  single: number;
  double: number;
  triple: number;
  quad: number;
}

export interface AutoChartAnalysis {
  estimatedBpm: number;
  firstOnsetMs: number;
  durationMs: number;
  charts: Record<Difficulty, Chart>;
  extChordBreakdown: ChordBreakdown;
}

export interface AutoChartOptions {
  overrideBpm?: number;
  offsetMs?: number;
  style?: PatternChoreographyStyle;
  densityBias?: number;
  chordBias?: number;
  maxChordSize?: 3 | 4;
  preferredQuadFamily?: PreferredQuadFamily;
  onsetSensitivity?: number;
  seed?: number;
  /** Optional SHA-256 content hash used to guarantee 100% deterministic seeds across devices */
  fileHash?: string;
}

interface DetectedOnset {
  /** Exact millisecond of the measured sound transient peak in the decoded PCM */
  timeMs: number;
  /** Relative prominence vs local context (1.0 = threshold, 2.5+ = big drum/vocal accent) */
  strength: number;
  /** Dominant spectral band driving this transient */
  band: 'low' | 'mid' | 'high';
  /** Normalized phrase energy (0 = quiet verse/intro, 1 = peak chorus/drop) */
  sectionEnergy: number;
  /** Phrase bucket index (~4 bars) for motif continuity */
  phraseIndex: number;
  /** True when this onset is a strong local rhythmic downbeat / heavy kick-snare impact */
  isHeavyImpact: boolean;
}

/**
 * Ergonomic Konami jubeat simultaneous press vocabulary (Row-Major 0..15).
 * EVERY 2-, 3-, and 4-button shape obeys the Two-Hand iPad Rule:
 * at most 2 adjacent panels in left columns (0..1) and at most 2 adjacent panels in right columns (2..3).
 */
export const JUBEAT_CHORD_SHAPES = {
  pairsSym: [
    [5, 6],
    [9, 10],
    [4, 7],
    [8, 11],
    [1, 2],
    [13, 14],
    [0, 3],
    [12, 15],
  ] as readonly (readonly [number, number])[],

  pairsVert: [
    [5, 9],
    [6, 10],
    [4, 8],
    [7, 11],
    [1, 5],
    [2, 6],
    [9, 13],
    [10, 14],
  ] as readonly (readonly [number, number])[],

  xCrossCycles: [
    [
      [5, 10],
      [6, 9],
    ],
    [
      [0, 15],
      [3, 12],
    ],
    [
      [1, 10],
      [2, 9],
    ],
    [
      [4, 11],
      [7, 8],
    ],
  ] as readonly (readonly [readonly [number, number], readonly [number, number]])[],

  doubleStompCycles: [
    [
      [4, 5],
      [6, 7],
      [8, 9],
      [10, 11],
    ],
    [
      [0, 4],
      [3, 7],
      [8, 12],
      [11, 15],
    ],
    [
      [1, 5],
      [2, 6],
      [9, 13],
      [10, 14],
    ],
  ] as readonly (readonly (readonly [number, number])[])[],

  // Ergonomic 3-button L-corner & triangle shapes (strictly <= 2 panels per hand!)
  triples: [
    [1, 5, 6],
    [2, 5, 6],
    [5, 6, 9],
    [5, 6, 10],
    [4, 5, 7],
    [4, 6, 7],
    [8, 9, 11],
    [8, 10, 11],
    [0, 1, 3],
    [0, 2, 3],
    [12, 13, 15],
    [12, 14, 15],
    [0, 4, 6],
    [3, 7, 5],
  ] as readonly (readonly [number, number, number])[],

  // Ergonomic 4-button Quad Smash shapes (strictly 2 left + 2 right!)
  quadsByFamily: {
    center_square: [
      [5, 6, 9, 10],
      [4, 5, 6, 7],
      [8, 9, 10, 11],
      [0, 3, 12, 15],
    ],
    four_corners: [
      [0, 3, 12, 15],
      [5, 6, 9, 10],
      [4, 7, 8, 11],
      [1, 2, 13, 14],
    ],
    full_row: [
      [4, 5, 6, 7],
      [8, 9, 10, 11],
      [0, 1, 2, 3],
      [12, 13, 14, 15],
    ],
    bloom: [
      [5, 6, 9, 10],
      [0, 3, 12, 15],
      [1, 2, 13, 14],
      [4, 7, 8, 11],
    ],
  } as Record<PreferredQuadFamily, readonly (readonly [number, number, number, number])[]>,
};

/**
 * Curated Konami jubeat 4x4 single-note flow motifs grouped by musical style.
 */
const CHOREOGRAPHY_BANKS: Record<PatternChoreographyStyle, readonly (readonly number[])[]> = {
  jubeat_classic: [
    [5, 6, 10, 9],
    [1, 2, 6, 5],
    [9, 10, 14, 13],
    [0, 5, 10, 15],
    [3, 6, 9, 12],
    [4, 5, 6, 7],
    [8, 9, 10, 11],
    [1, 4, 9, 14],
  ],
  cyber_fast: [
    [0, 1, 2, 3],
    [7, 6, 5, 4],
    [8, 9, 10, 11],
    [15, 14, 13, 12],
    [1, 6, 9, 14],
    [2, 5, 10, 13],
    [0, 4, 9, 13],
    [3, 7, 10, 14],
  ],
  march_anthem: [
    [0, 3, 4, 7],
    [8, 11, 12, 15],
    [5, 6, 9, 10],
    [0, 1, 5, 6],
    [3, 2, 6, 5],
    [12, 13, 9, 10],
    [15, 14, 10, 9],
  ],
  emotional_ballad: [
    [5, 6, 10, 9],
    [4, 5, 9, 8],
    [6, 7, 11, 10],
    [1, 5, 6, 2],
    [13, 9, 10, 14],
    [4, 9, 6, 11],
  ],
  jpop_drive: [
    [4, 5, 6, 7],
    [11, 10, 9, 8],
    [1, 2, 6, 5],
    [12, 8, 9, 13],
    [15, 11, 10, 14],
    [0, 5, 6, 3],
  ],
  groove_clap: [
    [5, 6, 5, 6],
    [9, 10, 9, 10],
    [4, 7, 5, 6],
    [8, 11, 9, 10],
    [1, 2, 9, 10],
    [13, 14, 5, 6],
    [0, 3, 12, 15],
  ],
  firework_bloom: [
    [5, 1, 0, 4],
    [6, 2, 3, 7],
    [10, 14, 15, 11],
    [9, 13, 12, 8],
    [5, 6, 10, 9],
    [1, 6, 14, 9],
  ],
  rock_drive: [
    [0, 4, 8, 12],
    [3, 7, 11, 15],
    [1, 5, 9, 13],
    [2, 6, 10, 14],
    [4, 9, 6, 11],
    [7, 10, 5, 8],
  ],
  euro_anthem: [
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [8, 9, 13, 12],
    [10, 11, 15, 14],
    [5, 6, 10, 9],
    [0, 5, 10, 15],
    [3, 6, 9, 12],
  ],
};

/**
 * Extracts a mono Float32Array from an AudioBuffer.
 */
export function extractMonoSamples(buffer: AudioBuffer): {
  samples: Float32Array;
  sampleRate: number;
} {
  const length = buffer.length;
  const channels = buffer.numberOfChannels;
  if (channels === 1) {
    return { samples: buffer.getChannelData(0), sampleRate: buffer.sampleRate };
  }
  const mono = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += ch[i] / channels;
    }
  }
  return { samples: mono, sampleRate: buffer.sampleRate };
}

function hashStringToSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Summarizes how many 1-, 2-, 3-, and 4-button timestamps exist in a chart.
 */
export function summarizeChartChords(chart: Chart): ChordBreakdown {
  const countsByTime = new Map<number, number>();
  for (const n of chart.notes) {
    countsByTime.set(n.timeMs, (countsByTime.get(n.timeMs) ?? 0) + 1);
  }
  const breakdown: ChordBreakdown = { single: 0, double: 0, triple: 0, quad: 0 };
  for (const c of countsByTime.values()) {
    if (c >= 4) breakdown.quad++;
    else if (c === 3) breakdown.triple++;
    else if (c === 2) breakdown.double++;
    else breakdown.single++;
  }
  return breakdown;
}

/**
 * v3 Direct Waveform Onset Peak-Locking & Authentic Konami jubeat Multi-Button Engine.
 *
 * Key upgrades over v2:
 * 1. 5ms hop 3-band log+linear spectral onset flux with parabolic sub-frame peak refinement (±2ms).
 * 2. Every note timestamp is locked DIRECTLY to the real measured acoustic transient peak
 *    in the decoded PCM — ZERO cumulative drift on YouTube MV intros, silence, rubato, or fractional BPM!
 * 3. Full Konami jubeat simultaneous press vocabulary (2-button pairs, X-crosses, double-stomps,
 *    3-button ergonomic triples, 4-button Center Square / Four Corners / Full-Row / Bloom quads).
 * 4. 100% deterministic from audio bytes + bundled profile / fileHash so the same music file
 *    always generates the exact same tuned pattern on any device!
 */
export function generateChartsFromPcm(
  samples: Float32Array,
  sampleRate: number,
  options?: AutoChartOptions,
): AutoChartAnalysis {
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  // 5ms hop resolution -> sharp transient accuracy (~±2ms after parabolic peak refinement)
  const hopSize = Math.max(110, Math.round(sampleRate * 0.005));
  const frameSec = hopSize / sampleRate;
  const frameCount = Math.floor(samples.length / hopSize);

  // 1. Fast 3-band perceptual IIR filterbank (Low <200Hz, Mid 200-2500Hz, High >2500Hz)
  // Stride by 2 on 44.1/48kHz audio (~22-24kHz effective rate -> 2x faster on iPad with identical ±2ms onset precision!)
  const stride = sampleRate > 28000 ? 2 : 1;
  const effSr = sampleRate / stride;
  const alphaLow = 1 - Math.exp((-2 * Math.PI * 200) / effSr);
  const alphaMid = 1 - Math.exp((-2 * Math.PI * 2500) / effSr);

  const lowRms = new Float32Array(frameCount);
  const midRms = new Float32Array(frameCount);
  const highRms = new Float32Array(frameCount);
  const totalRms = new Float32Array(frameCount);

  let lpLow = 0;
  let lpMid = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    const end = Math.min(samples.length, start + hopSize);
    let sL = 0;
    let sM = 0;
    let sH = 0;
    let sT = 0;
    let count = 0;

    for (let i = start; i < end; i += stride) {
      const x = samples[i];
      lpLow += alphaLow * (x - lpLow);
      lpMid += alphaMid * (x - lpMid);
      const low = lpLow;
      const mid = lpMid - lpLow;
      const high = x - lpMid;

      sL += low * low;
      sM += mid * mid;
      sH += high * high;
      sT += x * x;
      count++;
    }

    const inv = 1 / Math.max(1, count);
    lowRms[f] = Math.sqrt(sL * inv);
    midRms[f] = Math.sqrt(sM * inv);
    highRms[f] = Math.sqrt(sH * inv);
    totalRms[f] = Math.sqrt(sT * inv);
  }

  // Hybrid log-compressed + linear onset flux (handles soft piano intros AND loud brickwalled drops!)
  const lowFlux = new Float32Array(frameCount);
  const midFlux = new Float32Array(frameCount);
  const highFlux = new Float32Array(frameCount);
  const combinedFlux = new Float32Array(frameCount);

  const logScale = 28;
  for (let f = 1; f < frameCount; f++) {
    const lDiff = Math.max(0, lowRms[f] - lowRms[f - 1]);
    const mDiff = Math.max(0, midRms[f] - midRms[f - 1]);
    const hDiff = Math.max(0, highRms[f] - highRms[f - 1]);

    const lLog = Math.max(0, Math.log1p(lowRms[f] * logScale) - Math.log1p(lowRms[f - 1] * logScale));
    const mLog = Math.max(0, Math.log1p(midRms[f] * logScale) - Math.log1p(midRms[f - 1] * logScale));
    const hLog = Math.max(0, Math.log1p(highRms[f] * logScale) - Math.log1p(highRms[f - 1] * logScale));

    lowFlux[f] = lLog * 0.65 + lDiff * 4.5;
    midFlux[f] = mLog * 0.65 + mDiff * 4.5;
    highFlux[f] = hLog * 0.65 + hDiff * 4.0;

    combinedFlux[f] = lowFlux[f] * 1.45 + midFlux[f] * 1.25 + highFlux[f] * 0.6;
  }

  // 2. Estimate BPM (or use bundled profile / user override)
  const estimatedBpm =
    options?.overrideBpm && options.overrideBpm >= 40 && options.overrideBpm <= 300
      ? Math.round(options.overrideBpm)
      : estimateBpmFromFlux(combinedFlux, totalRms, frameSec);

  const beatMs = 60000 / estimatedBpm;
  const phraseMs = beatMs * 16; // 4 bars per musical phrase
  const userOffsetMs = options?.offsetMs ?? 0;
  const sensitivity = Math.max(0.75, Math.min(1.4, options?.onsetSensitivity ?? 1.0));

  // 3. Profile musical energy across 4-bar phrases (so verses breathe and choruses explode!)
  const phraseCount = Math.max(1, Math.ceil(durationMs / phraseMs));
  const phraseRms = new Float32Array(phraseCount);
  let maxPhraseRms = 0.0001;
  let minActivePhraseRms = Infinity;

  for (let p = 0; p < phraseCount; p++) {
    const fStart = Math.max(0, Math.floor(((p * phraseMs) / 1000) / frameSec));
    const fEnd = Math.min(frameCount, Math.floor((((p + 1) * phraseMs) / 1000) / frameSec));
    if (fEnd <= fStart) continue;
    let sum = 0;
    for (let f = fStart; f < fEnd; f++) sum += totalRms[f];
    const avg = sum / (fEnd - fStart);
    phraseRms[p] = avg;
    if (avg > maxPhraseRms) maxPhraseRms = avg;
    if (avg > 0.003 && avg < minActivePhraseRms) minActivePhraseRms = avg;
  }
  if (!Number.isFinite(minActivePhraseRms) || minActivePhraseRms >= maxPhraseRms) {
    minActivePhraseRms = 0;
  }

  const phraseEnergy = new Float32Array(phraseCount);
  for (let p = 0; p < phraseCount; p++) {
    phraseEnergy[p] = Math.max(
      0,
      Math.min(1, (phraseRms[p] - minActivePhraseRms) / Math.max(0.001, maxPhraseRms - minActivePhraseRms)),
    );
  }

  // 4. Direct Waveform Onset Peak-Picking across the entire track (NO rigid constant-BPM projection!)
  let activeFluxSum = 0;
  let activeFrames = 0;
  for (let f = 0; f < frameCount; f++) {
    if (totalRms[f] > 0.0025) {
      activeFluxSum += combinedFlux[f];
      activeFrames++;
    }
  }
  const activeFluxMean = Math.max(0.015, activeFluxSum / Math.max(1, activeFrames));
  const rmsSilenceFloor = Math.max(0.0022, maxPhraseRms * 0.035);
  const fluxSilenceFloor = activeFluxMean * (0.48 / sensitivity);

  // Adaptive local context window (~0.7s centered around each frame)
  const ctxRadius = Math.max(24, Math.round(0.35 / frameSec));
  // Prefix sum for O(1) moving average lookup
  const prefixFlux = new Float64Array(frameCount + 1);
  for (let f = 0; f < frameCount; f++) {
    prefixFlux[f + 1] = prefixFlux[f] + combinedFlux[f];
  }

  const peakWindow = 3; // ±15ms local maximum check
  const adaptiveThresh = 1.38 / sensitivity;
  const detectedOnsets: DetectedOnset[] = [];

  for (let f = peakWindow; f < frameCount - peakWindow; f++) {
    const val = combinedFlux[f];
    if (val < fluxSilenceFloor) continue;

    // Skip silent intro/outro pockets cleanly
    if (totalRms[f] < rmsSilenceFloor && totalRms[Math.min(frameCount - 1, f + 1)] < rmsSilenceFloor) {
      continue;
    }

    // Strict local peak within ±15ms (attack-leading tie-break: >= left, > right)
    let isPeak = true;
    for (let k = 1; k <= peakWindow; k++) {
      if (combinedFlux[f - k] > val || combinedFlux[f + k] >= val) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;

    const lo = Math.max(0, f - ctxRadius);
    const hi = Math.min(frameCount - 1, f + ctxRadius);
    const localAvg = Math.max(
      activeFluxMean * 0.3,
      (prefixFlux[hi + 1] - prefixFlux[lo]) / (hi - lo + 1),
    );
    const prominence = val / localAvg;
    if (prominence < adaptiveThresh) continue;

    // Parabolic sub-frame interpolation for ±2ms acoustic attack accuracy
    const yL = combinedFlux[f - 1];
    const yC = combinedFlux[f];
    const yR = combinedFlux[f + 1];
    const denom = yL - 2 * yC + yR;
    const subFrameShift =
      Math.abs(denom) > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (yL - yR)) / denom)) : 0;

    // Subtract ~2.5ms half-hop bias so visual marker locks right on the leading attack edge!
    const exactTimeMs = Math.round((f + subFrameShift) * frameSec * 1000 - 2 + userOffsetMs);
    if (exactTimeMs < 350 || exactTimeMs > durationMs - 220) continue;

    // Suppress micro-echo double peaks (< 55ms apart), keeping the stronger transient
    if (detectedOnsets.length > 0) {
      const prev = detectedOnsets[detectedOnsets.length - 1];
      if (exactTimeMs - prev.timeMs < 55) {
        if (prominence > prev.strength) {
          detectedOnsets.pop();
        } else {
          continue;
        }
      }
    }

    const l = lowFlux[f];
    const m = midFlux[f];
    const h = highFlux[f];
    const band: 'low' | 'mid' | 'high' =
      l * 1.25 >= m && l * 1.25 >= h ? 'low' : m >= h ? 'mid' : 'high';

    const phraseIndex = Math.max(0, Math.min(phraseCount - 1, Math.floor(exactTimeMs / phraseMs)));
    const sectionEnergy = phraseEnergy[phraseIndex] ?? 0.5;

    // Heavy impact = prominent kick/bass or big full-band hit
    const isHeavyImpact =
      (band === 'low' && prominence >= 2.05) ||
      prominence >= 2.65 ||
      (sectionEnergy > 0.65 && prominence >= 1.9);

    detectedOnsets.push({
      timeMs: exactTimeMs,
      strength: prominence,
      band,
      sectionEnergy,
      phraseIndex,
      isHeavyImpact,
    });
  }

  // Fallback only for silent/synthetic minimal audio that has < 6 detectable transients
  const onsets =
    detectedOnsets.length >= Math.max(6, Math.floor(durationMs / 4000))
      ? detectedOnsets
      : buildFallbackOnsets(durationMs, beatMs, userOffsetMs);

  const style = options?.style ?? 'jubeat_classic';
  const densityBias = options?.densityBias ?? 1.0;
  const chordBias = options?.chordBias ?? 1.0;
  const maxChordSize = options?.maxChordSize ?? 4;
  const preferredQuadFamily = options?.preferredQuadFamily ?? 'center_square';
  const seed =
    options?.seed ??
    (options?.fileHash
      ? hashStringToSeed(options.fileHash)
      : Math.round(estimatedBpm * 97 + (durationMs % 997)));

  const charts: Record<Difficulty, Chart> = {
    BSC: choreographOnsetChart(
      onsets,
      'BSC',
      estimatedBpm,
      durationMs,
      style,
      densityBias,
      chordBias,
      maxChordSize,
      preferredQuadFamily,
      seed + 11,
    ),
    ADV: choreographOnsetChart(
      onsets,
      'ADV',
      estimatedBpm,
      durationMs,
      style,
      densityBias,
      chordBias,
      maxChordSize,
      preferredQuadFamily,
      seed + 37,
    ),
    EXT: choreographOnsetChart(
      onsets,
      'EXT',
      estimatedBpm,
      durationMs,
      style,
      densityBias,
      chordBias,
      maxChordSize,
      preferredQuadFamily,
      seed + 73,
    ),
  };

  const firstOnsetMs = charts.ADV.notes.length > 0 ? charts.ADV.notes[0].timeMs : 0;
  const extChordBreakdown = summarizeChartChords(charts.EXT);

  return {
    estimatedBpm,
    firstOnsetMs,
    durationMs,
    charts,
    extChordBreakdown,
  };
}

export function generateChartsFromAudioBuffer(
  buffer: AudioBuffer,
  options?: AutoChartOptions,
): AutoChartAnalysis {
  const { samples, sampleRate } = extractMonoSamples(buffer);
  return generateChartsFromPcm(samples, sampleRate, options);
}

/**
 * Estimates BPM via autocorrelation over the active non-silent body of the song (80..186 BPM).
 */
function estimateBpmFromFlux(flux: Float32Array, rms: Float32Array, frameSec: number): number {
  if (flux.length < 200) return 128;

  // Skip leading MV silence so autocorrelation analyzes actual music
  let startFrame = 0;
  for (let f = 0; f < rms.length; f++) {
    if (rms[f] > 0.01) {
      startFrame = f;
      break;
    }
  }

  const maxEvalFrames = Math.min(flux.length - startFrame, Math.floor(48 / frameSec));
  if (maxEvalFrames < 180) return 128;

  // Downsample flux by 2 (~10ms) for fast autocorrelation
  const dsLen = Math.floor(maxEvalFrames / 2);
  const dsFlux = new Float32Array(dsLen);
  const dsSec = frameSec * 2;
  for (let i = 0; i < dsLen; i++) {
    dsFlux[i] = Math.max(flux[startFrame + i * 2], flux[startFrame + i * 2 + 1]);
  }

  const minBpm = 80;
  const maxBpm = 186;
  const scores = new Float32Array(maxBpm + 1);

  for (let bpm = minBpm; bpm <= maxBpm; bpm++) {
    const lag1 = Math.round(60 / bpm / dsSec);
    const lag2 = Math.round(120 / bpm / dsSec);
    if (lag1 <= 0 || lag2 >= dsLen) continue;

    let corr1 = 0;
    let corr2 = 0;
    for (let i = 0; i < dsLen - lag2; i++) {
      const v = dsFlux[i];
      corr1 += v * dsFlux[i + lag1];
      corr2 += v * dsFlux[i + lag2];
    }
    const prior = 1 - Math.abs(bpm - 138) * 0.0016;
    scores[bpm] = (corr1 * 0.65 + corr2 * 0.35) * prior;
  }

  let bestBpm = 128;
  let bestScore = -1;
  for (let bpm = minBpm; bpm <= maxBpm; bpm++) {
    if (scores[bpm] > bestScore) {
      bestScore = scores[bpm];
      bestBpm = bpm;
    }
  }

  return bestBpm;
}

function buildFallbackOnsets(durationMs: number, beatMs: number, offsetMs: number): DetectedOnset[] {
  const list: DetectedOnset[] = [];
  const stepMs = beatMs / 2;
  const phraseMs = beatMs * 16;
  let idx = 0;
  for (let t = Math.max(500, beatMs + offsetMs); t < durationMs - 300; t += stepMs) {
    const isDown = idx % 2 === 0;
    const phraseIndex = Math.floor(t / phraseMs);
    list.push({
      timeMs: Math.round(t),
      strength: isDown ? 2.6 : 1.7,
      band: isDown ? 'low' : 'mid',
      sectionEnergy: phraseIndex % 2 === 1 ? 0.85 : 0.45,
      phraseIndex,
      isHeavyImpact: idx % 8 === 0,
    });
    idx++;
  }
  return list;
}

function choreographOnsetChart(
  allOnsets: readonly DetectedOnset[],
  difficulty: Difficulty,
  bpm: number,
  durationMs: number,
  style: PatternChoreographyStyle,
  densityBias: number,
  chordBias: number,
  maxChordSize: 3 | 4,
  preferredQuadFamily: PreferredQuadFamily,
  seed: number,
): Chart {
  const durationSec = Math.max(1, durationMs / 1000);
  const beatMs = 60000 / bpm;
  const phraseDurationSec = (beatMs * 16) / 1000;

  // Target rhythmic EVENTS per second (multi-button chords count as 1 event timestamp!)
  const targetEps =
    (difficulty === 'BSC' ? 1.45 : difficulty === 'ADV' ? 2.35 : 3.35) * densityBias;
  const maxEventsBudget = Math.max(18, Math.round(durationSec * targetEps));

  // Minimum time gap between successive events (enforces readability & zero spam)
  const minGapMs =
    difficulty === 'BSC'
      ? Math.max(255, beatMs * 0.86)
      : difficulty === 'ADV'
        ? Math.max(155, beatMs * 0.44)
        : Math.max(105, beatMs * 0.23);

  // Group onsets by musical phrase so verses stay breathable and choruses shine!
  const phraseGroups = new Map<number, DetectedOnset[]>();
  for (const onset of allOnsets) {
    const arr = phraseGroups.get(onset.phraseIndex) ?? [];
    arr.push(onset);
    phraseGroups.set(onset.phraseIndex, arr);
  }

  const chosenEvents: DetectedOnset[] = [];
  for (const [, group] of Array.from(phraseGroups.entries()).sort((a, b) => a[0] - b[0])) {
    const avgEnergy = group.reduce((s, o) => s + o.sectionEnergy, 0) / Math.max(1, group.length);
    const energyScale = 0.62 + avgEnergy * 0.68;
    const phraseCap = Math.max(
      difficulty === 'BSC' ? 4 : difficulty === 'ADV' ? 6 : 8,
      Math.round(phraseDurationSec * targetEps * energyScale),
    );

    // Pick strongest acoustic transients in this phrase while respecting minGapMs
    const ranked = [...group].sort((a, b) => b.strength - a.strength);
    const picked: DetectedOnset[] = [];
    for (const cand of ranked) {
      if (picked.length >= phraseCap) break;
      if (picked.some((p) => Math.abs(p.timeMs - cand.timeMs) < minGapMs)) continue;
      picked.push(cand);
    }
    picked.sort((a, b) => a.timeMs - b.timeMs);
    chosenEvents.push(...picked);
  }

  chosenEvents.sort((a, b) => a.timeMs - b.timeMs);
  const events: DetectedOnset[] = [];
  for (const ev of chosenEvents) {
    if (events.length > 0 && ev.timeMs - events[events.length - 1].timeMs < minGapMs) {
      // Keep the stronger of two too-close boundary events
      if (ev.strength > events[events.length - 1].strength) {
        events[events.length - 1] = ev;
      }
      continue;
    }
    events.push(ev);
  }

  // Trim weakest events if above global event budget
  while (events.length > maxEventsBudget) {
    let weakestIdx = -1;
    let weakestScore = Infinity;
    for (let i = 0; i < events.length; i++) {
      const score = events[i].strength + (events[i].isHeavyImpact ? 1.2 : 0);
      if (score < weakestScore) {
        weakestScore = score;
        weakestIdx = i;
      }
    }
    if (weakestIdx < 0) break;
    events.splice(weakestIdx, 1);
  }

  // Assign authentic Konami jubeat 4x4 choreography with 1-, 2-, 3-, and 4-button patterns!
  const bank = CHOREOGRAPHY_BANKS[style] ?? CHOREOGRAPHY_BANKS.jubeat_classic;
  const quads = JUBEAT_CHORD_SHAPES.quadsByFamily[preferredQuadFamily] ?? JUBEAT_CHORD_SHAPES.quadsByFamily.center_square;

  let prng = seed >>> 0;
  const nextRand = () => {
    prng = (prng * 1664525 + 1013904223) >>> 0;
    return prng / 0xffffffff;
  };

  const chorusMotifA = bank[Math.floor(nextRand() * bank.length)];
  const chorusMotifB = bank[(Math.floor(nextRand() * bank.length) + 1) % bank.length];
  const stompCycle =
    JUBEAT_CHORD_SHAPES.doubleStompCycles[
      Math.floor(nextRand() * JUBEAT_CHORD_SHAPES.doubleStompCycles.length)
    ];
  const xCrossCycle =
    JUBEAT_CHORD_SHAPES.xCrossCycles[
      Math.floor(nextRand() * JUBEAT_CHORD_SHAPES.xCrossCycles.length)
    ];

  const notes: Note[] = [];
  let nextId = 1;
  let lastPanels = new Set<number>();
  let lastEventTimeMs = -9999;
  let lastQuadIdx = -999;
  let lastTripleIdx = -999;
  let currentPhrase = -1;
  let activeMotif = bank[0];
  let stepInMotif = 0;
  let reverseMotif = false;
  let stompStep = 0;
  let xCrossStep = 0;
  let quadCursor = 0;
  let tripleCursor = 0;
  let pairCursor = 0;

  // Thresholds scaled by chordBias so punchy EDM/rock gets juicy chords and ballads stay tasteful
  const cb = Math.max(0.65, Math.min(1.4, chordBias));

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const isFinalEvent = i === events.length - 1;
    const isPhraseStart = ev.phraseIndex !== currentPhrase;

    if (isPhraseStart) {
      currentPhrase = ev.phraseIndex;
      if (ev.sectionEnergy > 0.68) {
        activeMotif = ev.phraseIndex % 2 === 0 ? chorusMotifA : chorusMotifB;
      } else {
        activeMotif = bank[(ev.phraseIndex + Math.floor(nextRand() * 2)) % bank.length];
      }
      reverseMotif = ev.phraseIndex % 4 === 3;
      stepInMotif = 0;
    }

    const gapFromPrev = ev.timeMs - lastEventTimeMs;
    const highEnergy = ev.sectionEnergy >= 0.6;
    const peakChorus = ev.sectionEnergy >= 0.72;

    // Decide simultaneous chord size (1, 2, 3, or 4 panels) based on difficulty + acoustic impact!
    let chosenPanels: number[] | null = null;

    if (isFinalEvent && events.length >= 6) {
      // Iconic jubeat finale chord!
      if (difficulty === 'BSC') {
        chosenPanels = [5, 6];
      } else if (difficulty === 'ADV') {
        chosenPanels = maxChordSize >= 4 ? [5, 6, 9, 10] : [1, 5, 6];
      } else {
        chosenPanels = maxChordSize >= 4 ? [...quads[0]] : [5, 6, 10];
      }
    } else if (difficulty === 'EXT') {
      // 4-Button Quad Smash on major drop impacts / phrase bursts (spaced out for impact!)
      const quadReady =
        i >= 4 &&
        maxChordSize >= 4 &&
        i - lastQuadIdx >= Math.max(10, Math.round(14 / cb)) &&
        gapFromPrev >= Math.max(180, beatMs * 0.45) &&
        ((isPhraseStart && highEnergy && ev.isHeavyImpact) ||
          (peakChorus && ev.strength >= 2.75 / cb) ||
          (i === Math.floor(events.length * 0.5) && ev.isHeavyImpact));

      // 3-Button Ergonomic Triple Press on big chorus accents
      const tripleReady =
        i >= 2 &&
        !quadReady &&
        i - lastTripleIdx >= Math.max(6, Math.round(8 / cb)) &&
        gapFromPrev >= Math.max(145, beatMs * 0.36) &&
        ((highEnergy && ev.isHeavyImpact && ev.strength >= 2.25 / cb) ||
          (isPhraseStart && ev.strength >= 1.95 / cb));

      // 2-Button Pairs / X-Crosses / Alternating Double-Stomps (signature jubeat backbone!)
      const doubleReady =
        !quadReady &&
        !tripleReady &&
        gapFromPrev >= Math.max(120, beatMs * 0.3) &&
        (ev.isHeavyImpact ||
          (highEnergy && i % 2 === 0) ||
          (ev.band === 'low' && ev.strength >= 1.75 / cb) ||
          (style === 'groove_clap' && i % 3 === 0));

      if (quadReady) {
        chosenPanels = [...quads[quadCursor % quads.length]];
        quadCursor++;
        lastQuadIdx = i;
      } else if (tripleReady) {
        chosenPanels = [...JUBEAT_CHORD_SHAPES.triples[tripleCursor % JUBEAT_CHORD_SHAPES.triples.length]];
        tripleCursor++;
        lastTripleIdx = i;
      } else if (doubleReady) {
        chosenPanels = pickTwoButtonShape(
          style,
          ev,
          stompCycle,
          xCrossCycle,
          stompStep++,
          xCrossStep++,
          pairCursor++,
          peakChorus,
        );
      }
    } else if (difficulty === 'ADV') {
      // ADV: frequent 2-button pairs, X-crosses, double-stomps + occasional 3-button climax triples
      const tripleReady =
        i >= 3 &&
        i - lastTripleIdx >= Math.max(11, Math.round(14 / cb)) &&
        gapFromPrev >= Math.max(210, beatMs * 0.5) &&
        ((peakChorus && ev.isHeavyImpact && ev.strength >= 2.45 / cb) ||
          (i === Math.floor(events.length * 0.65) && ev.isHeavyImpact));

      const doubleReady =
        !tripleReady &&
        gapFromPrev >= Math.max(175, beatMs * 0.42) &&
        ((highEnergy && (ev.isHeavyImpact || i % 3 === 0)) ||
          (isPhraseStart && ev.strength >= 1.85 / cb) ||
          (ev.band === 'low' && ev.strength >= 2.2 / cb));

      if (tripleReady) {
        chosenPanels = [...JUBEAT_CHORD_SHAPES.triples[tripleCursor % JUBEAT_CHORD_SHAPES.triples.length]];
        tripleCursor++;
        lastTripleIdx = i;
      } else if (doubleReady) {
        chosenPanels = pickTwoButtonShape(
          style,
          ev,
          stompCycle,
          xCrossCycle,
          stompStep++,
          xCrossStep++,
          pairCursor++,
          peakChorus,
        );
      }
    } else {
      // BSC: mostly clean single-button flow + welcoming 2-button symmetrical chorus downbeats!
      const doubleReady =
        gapFromPrev >= Math.max(300, beatMs * 0.85) &&
        ((isPhraseStart && highEnergy) || (peakChorus && ev.isHeavyImpact && i % 4 === 0));

      if (doubleReady) {
        const sym = JUBEAT_CHORD_SHAPES.pairsSym[pairCursor % 4]; // center-friendly [5,6], [9,10], [4,7], [8,11]
        pairCursor++;
        chosenPanels = [...sym];
      }
    }

    if (!chosenPanels) {
      // Crisp single-note choreography motif
      const motifPos = reverseMotif ? 3 - (stepInMotif % 4) : stepInMotif % 4;
      let panel = activeMotif[motifPos];

      if (
        lastPanels.has(panel) &&
        gapFromPrev < 175 &&
        style !== 'groove_clap'
      ) {
        const row = Math.floor(panel / 4);
        const col = panel % 4;
        panel = row * 4 + ((col + 1) % 4);
      }
      chosenPanels = [panel];
      stepInMotif++;
    } else if (gapFromPrev < 175 && chosenPanels.length === 2) {
      // Avoid repeating identical 2-button panels on fast consecutive double-stomps
      const overlap = chosenPanels.every((p) => lastPanels.has(p));
      if (overlap) {
        chosenPanels = chosenPanels.map((p) => (p + 4) % 16);
      }
    }

    // Deduplicate & sort panels cleanly for this timestamp
    const uniquePanels = Array.from(new Set(chosenPanels)).sort((a, b) => a - b);
    for (const panel of uniquePanels) {
      notes.push({ id: nextId++, timeMs: ev.timeMs, panel });
    }
    lastPanels = new Set(uniquePanels);
    lastEventTimeMs = ev.timeMs;
  }

  // Authentic jubeat level rating (1..10) based on realized NPS & multi-button complexity
  const realizedNps = notes.length / durationSec;
  const level =
    difficulty === 'BSC'
      ? Math.max(1, Math.min(5, Math.round(realizedNps * 1.65 + 1)))
      : difficulty === 'ADV'
        ? Math.max(4, Math.min(8, Math.round(realizedNps * 1.4 + 1.5)))
        : Math.max(7, Math.min(10, Math.round(realizedNps * 1.2 + 2.2)));

  notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);
  return { difficulty, level, notes };
}

function pickTwoButtonShape(
  style: PatternChoreographyStyle,
  ev: DetectedOnset,
  stompCycle: readonly (readonly [number, number])[],
  xCrossCycle: readonly [readonly [number, number], readonly [number, number]],
  stompStep: number,
  xCrossStep: number,
  pairCursor: number,
  peakChorus: boolean,
): number[] {
  // Style-specific signature 2-button patterns!
  if (style === 'firework_bloom' && peakChorus) {
    // Expanding pairs: center -> outer!
    return pairCursor % 2 === 0 ? [5, 6] : [4, 7];
  }
  if (style === 'groove_clap') {
    const groovePairs: readonly [number, number][] = [
      [5, 6],
      [9, 10],
      [4, 7],
      [8, 11],
    ];
    return [...groovePairs[pairCursor % groovePairs.length]];
  }
  if (style === 'cyber_fast' || style === 'euro_anthem') {
    // Alternating X-crosses & symmetrical pairs
    if (pairCursor % 3 !== 0) {
      return [...xCrossCycle[xCrossStep % xCrossCycle.length]];
    }
    return [...JUBEAT_CHORD_SHAPES.pairsSym[pairCursor % JUBEAT_CHORD_SHAPES.pairsSym.length]];
  }
  if (style === 'rock_drive' || style === 'jpop_drive' || (peakChorus && ev.band === 'low')) {
    // Driving alternating left/right double-stomps!
    return [...stompCycle[stompStep % stompCycle.length]];
  }
  if (ev.band === 'high') {
    return [...JUBEAT_CHORD_SHAPES.pairsVert[pairCursor % JUBEAT_CHORD_SHAPES.pairsVert.length]];
  }
  return [...JUBEAT_CHORD_SHAPES.pairsSym[pairCursor % JUBEAT_CHORD_SHAPES.pairsSym.length]];
}
