import type {
  ArcArchetype,
  Chart,
  ChartFocusType,
  Difficulty,
  StructureSummary,
} from '../types/game';
import type { PatternChoreographyStyle, PreferredQuadFamily } from './bundledTrackCatalog';
import { detectAcousticFocusType } from './chartFocus';
import { choreograph, type ChoreoEvent } from './choreographer';
import {
  analyzeSongStructure,
  applyOpeningEnding,
  toStructureSummary,
  type StructureAnalysis,
} from './songStructure';
export { JUBEAT_CHORD_SHAPES } from './patternLibrary';
export { analyzeChartKeyIns, measureLoopiness } from './choreographer';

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
  focusType: ChartFocusType;
  arcType: ArcArchetype;
  arcConfidence: number;
  structure: StructureSummary;
}

export interface AutoChartOptions {
  overrideBpm?: number;
  offsetMs?: number;
  /** Deprecated legacy field kept for backward compatibility (ignored in v4). */
  style?: PatternChoreographyStyle;
  focus?: ChartFocusType;
  arcPrior?: ArcArchetype;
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
  timeMs: number;
  strength: number;
  band: 'low' | 'mid' | 'high';
  isHeavyImpact: boolean;
}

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
 * v4 Direct Waveform Onset Peak-Locking + Adaptive Song Structure + Per-Song Focus Choreography.
 *
 * Onset timestamps remain 100% locked to the exact v3 5ms 3-band parabolic acoustic peaks.
 * Structure detection, per-song focus profiles, motif development, and loop guards drive
 * WHICH onsets become notes and WHICH panels they occupy across BSC, ADV, and EXT.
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

  // Hybrid log-compressed + linear onset flux
  const lowFlux = new Float32Array(frameCount);
  const midFlux = new Float32Array(frameCount);
  const highFlux = new Float32Array(frameCount);
  const combinedFlux = new Float32Array(frameCount);

  const logScale = 28;
  for (let f = 1; f < frameCount; f++) {
    const lDiff = Math.max(0, lowRms[f] - lowRms[f - 1]);
    const mDiff = Math.max(0, midRms[f] - midRms[f - 1]);
    const hDiff = Math.max(0, highRms[f] - highRms[f - 1]);

    const lLog = Math.max(
      0,
      Math.log1p(lowRms[f] * logScale) - Math.log1p(lowRms[f - 1] * logScale),
    );
    const mLog = Math.max(
      0,
      Math.log1p(midRms[f] * logScale) - Math.log1p(midRms[f - 1] * logScale),
    );
    const hLog = Math.max(
      0,
      Math.log1p(highRms[f] * logScale) - Math.log1p(highRms[f - 1] * logScale),
    );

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
  const phraseMs = beatMs * 16;
  const userOffsetMs = options?.offsetMs ?? 0;
  const sensitivity = Math.max(0.75, Math.min(1.4, options?.onsetSensitivity ?? 1.0));

  // Coarse phrase energy for preserving exact v3 silence floor & heavy-impact tagging
  const phraseCount = Math.max(1, Math.ceil(durationMs / phraseMs));
  const phraseRms = new Float32Array(phraseCount);
  let maxPhraseRms = 0.0001;
  let minActivePhraseRms = Infinity;

  for (let p = 0; p < phraseCount; p++) {
    const fStart = Math.max(0, Math.floor((p * phraseMs) / 1000 / frameSec));
    const fEnd = Math.min(frameCount, Math.floor(((p + 1) * phraseMs) / 1000 / frameSec));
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
      Math.min(
        1,
        (phraseRms[p] - minActivePhraseRms) / Math.max(0.001, maxPhraseRms - minActivePhraseRms),
      ),
    );
  }

  // 3. Direct Waveform Onset Peak-Picking across the entire track (UNCHANGED from v3!)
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

  const ctxRadius = Math.max(24, Math.round(0.35 / frameSec));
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

    if (
      totalRms[f] < rmsSilenceFloor &&
      totalRms[Math.min(frameCount - 1, f + 1)] < rmsSilenceFloor
    ) {
      continue;
    }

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

    // Subtract ~2ms half-hop bias so visual marker locks right on the leading attack edge!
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
    const isHeavyImpact =
      (band === 'low' && prominence >= 2.05) ||
      prominence >= 2.65 ||
      (sectionEnergy > 0.65 && prominence >= 1.9);

    detectedOnsets.push({
      timeMs: exactTimeMs,
      strength: prominence,
      band,
      isHeavyImpact,
    });
  }

  const onsets =
    detectedOnsets.length >= Math.max(6, Math.floor(durationMs / 4000))
      ? detectedOnsets
      : buildFallbackOnsets(durationMs, beatMs, userOffsetMs);

  // 4. Adaptive Song Structure Analyzer (Axis 2)
  const structure = analyzeSongStructure({
    frameSec,
    lowRms,
    midRms,
    highRms,
    totalRms,
    onsets,
    durationMs,
    arcPrior: options?.arcPrior,
  });

  // 5. Resolve Per-Song Focus Archetype (Axis 1: explicit/bundled OR acoustic DNA)
  const focusType =
    options?.focus ??
    computeAcousticFocusFromPcm(
      lowRms,
      midRms,
      highRms,
      frameSec,
      onsets,
      estimatedBpm,
      structure,
    );

  const densityBias = options?.densityBias ?? 1.0;
  const chordBias = options?.chordBias ?? 1.0;
  const maxChordSize = options?.maxChordSize ?? 4;
  const preferredQuadFamily = options?.preferredQuadFamily;
  const seed =
    options?.seed ??
    (options?.fileHash
      ? hashStringToSeed(options.fileHash)
      : Math.round(estimatedBpm * 97 + (durationMs % 997)));

  const buildDiffChart = (difficulty: Difficulty, seedOffset: number): Chart => {
    const selectedEvents = selectEventsByIntensity(
      onsets,
      difficulty,
      estimatedBpm,
      durationMs,
      densityBias,
      structure,
    );
    const notes = choreograph(selectedEvents, {
      difficulty,
      bpm: estimatedBpm,
      focus: focusType,
      seed: seed + seedOffset,
      chordBias,
      maxChordSize,
      preferredQuadFamily,
      structure,
    });

    const durationSec = Math.max(1, durationMs / 1000);
    const realizedNps = notes.length / durationSec;
    const level =
      difficulty === 'BSC'
        ? Math.max(1, Math.min(5, Math.round(realizedNps * 1.65 + 1)))
        : difficulty === 'ADV'
          ? Math.max(4, Math.min(8, Math.round(realizedNps * 1.4 + 1.5)))
          : Math.max(7, Math.min(10, Math.round(realizedNps * 1.2 + 2.2)));

    return { difficulty, level, notes };
  };

  const charts: Record<Difficulty, Chart> = {
    BSC: buildDiffChart('BSC', 11),
    ADV: buildDiffChart('ADV', 37),
    EXT: buildDiffChart('EXT', 73),
  };

  const firstOnsetMs = charts.ADV.notes.length > 0 ? charts.ADV.notes[0].timeMs : 0;
  const extChordBreakdown = summarizeChartChords(charts.EXT);

  return {
    estimatedBpm,
    firstOnsetMs,
    durationMs,
    charts,
    extChordBreakdown,
    focusType,
    arcType: structure.arcType,
    arcConfidence: structure.arcConfidence,
    structure: toStructureSummary(structure),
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
 * Selects rhythmic events in 4000ms blocks scaled smoothly by the StructureAnalysis intensity curve I(t).
 */
function selectEventsByIntensity(
  allOnsets: readonly DetectedOnset[],
  difficulty: Difficulty,
  bpm: number,
  durationMs: number,
  densityBias: number,
  structure: StructureAnalysis,
): ChoreoEvent[] {
  const durationSec = Math.max(1, durationMs / 1000);
  const beatMs = 60000 / bpm;

  const baseEps = difficulty === 'BSC' ? 1.45 : difficulty === 'ADV' ? 2.35 : 3.35;
  const minCap = difficulty === 'BSC' ? 1 : difficulty === 'ADV' ? 2 : 3;
  const minGapMs =
    difficulty === 'BSC'
      ? Math.max(255, beatMs * 0.86)
      : difficulty === 'ADV'
        ? Math.max(155, beatMs * 0.44)
        : Math.max(105, beatMs * 0.23);

  const blockMs = 4000;
  const blocks = new Map<number, DetectedOnset[]>();
  for (const onset of allOnsets) {
    const bIdx = Math.floor(onset.timeMs / blockMs);
    const list = blocks.get(bIdx) ?? [];
    list.push(onset);
    blocks.set(bIdx, list);
  }

  const chosen: DetectedOnset[] = [];
  const isThroughComposed = structure.arcType === 'through_composed';
  const tcKeepRatio = difficulty === 'BSC' ? 0.35 : difficulty === 'ADV' ? 0.55 : 0.72;

  for (const [bIdx, group] of Array.from(blocks.entries()).sort((a, b) => a[0] - b[0])) {
    const midMs = bIdx * blockMs + blockMs * 0.5;
    const baseI = structure.intensityAt(midMs);
    const effI = applyOpeningEnding(baseI, midMs, structure, difficulty);
    const densityScale = 0.46 + 0.82 * effI;
    const arcCap = Math.max(minCap, Math.round(4 * baseEps * densityBias * densityScale));
    const cap = isThroughComposed
      ? Math.max(
          minCap,
          Math.min(
            Math.round(4 * baseEps * densityBias * 1.65),
            Math.round(group.length * tcKeepRatio),
          ),
        )
      : arcCap;

    const ranked = [...group].sort((a, b) => b.strength - a.strength);
    const picked: DetectedOnset[] = [];
    for (const cand of ranked) {
      if (picked.length >= cap) break;
      if (picked.some((p) => Math.abs(p.timeMs - cand.timeMs) < minGapMs)) continue;
      picked.push(cand);
    }
    picked.sort((a, b) => a.timeMs - b.timeMs);
    chosen.push(...picked);
  }

  chosen.sort((a, b) => a.timeMs - b.timeMs);
  const events: DetectedOnset[] = [];
  for (const ev of chosen) {
    if (events.length > 0 && ev.timeMs - events[events.length - 1].timeMs < minGapMs) {
      if (ev.strength > events[events.length - 1].strength) {
        events[events.length - 1] = ev;
      }
      continue;
    }
    events.push(ev);
  }

  const budgetFactor = isThroughComposed ? 1.45 : 1.15;
  const maxEventsBudget = Math.max(
    18,
    Math.round(durationSec * baseEps * densityBias * budgetFactor),
  );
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

  return events;
}

function computeAcousticFocusFromPcm(
  lowRms: Float32Array,
  midRms: Float32Array,
  highRms: Float32Array,
  frameSec: number,
  onsets: readonly DetectedOnset[],
  bpm: number,
  structure: StructureAnalysis,
): ChartFocusType {
  const fStart = Math.max(0, Math.floor(structure.activeStartMs / 1000 / frameSec));
  const fEnd = Math.min(lowRms.length, Math.ceil(structure.activeEndMs / 1000 / frameSec));

  let sL = 0;
  let sM = 0;
  let sH = 0;
  for (let f = fStart; f < fEnd; f++) {
    sL += lowRms[f];
    sM += midRms[f];
    sH += highRms[f];
  }
  const sumBands = Math.max(1e-6, sL + sM + sH);
  const bassShare = sL / sumBands;
  const percShare = sH / sumBands;

  // Compute contrast = p90(I) - p10(I) across active span
  const samplesI: number[] = [];
  for (let t = structure.activeStartMs; t <= structure.activeEndMs; t += 1000) {
    samplesI.push(structure.intensityAt(t));
  }
  samplesI.sort((a, b) => a - b);
  const p10 = samplesI[Math.floor(0.1 * Math.max(0, samplesI.length - 1))] ?? 0.3;
  const p90 = samplesI[Math.floor(0.9 * Math.max(0, samplesI.length - 1))] ?? 0.7;
  const contrast = Math.max(0, p90 - p10);

  // Melodic run share (onsets in runs of >= 3 consecutive mid-band hits < 1.1 beats apart)
  const beatMs = 60000 / Math.max(40, bpm);
  const inMelodic = new Uint8Array(onsets.length);
  for (let i = 2; i < onsets.length; i++) {
    if (
      onsets[i].band === 'mid' &&
      onsets[i - 1].band === 'mid' &&
      onsets[i - 2].band === 'mid' &&
      onsets[i].timeMs - onsets[i - 1].timeMs <= beatMs * 1.1 &&
      onsets[i - 1].timeMs - onsets[i - 2].timeMs <= beatMs * 1.1
    ) {
      inMelodic[i] = 1;
      inMelodic[i - 1] = 1;
      inMelodic[i - 2] = 1;
    }
  }
  let melodicCount = 0;
  let offbeatCount = 0;
  const phaseAnchor = onsets[0]?.timeMs ?? 0;
  for (let i = 0; i < onsets.length; i++) {
    if (inMelodic[i]) melodicCount++;
    const phase = (((onsets[i].timeMs - phaseAnchor) % beatMs) + beatMs) % beatMs / beatMs;
    if (phase >= 0.2 && phase <= 0.8) offbeatCount++;
  }
  const melodicRunShare = onsets.length > 0 ? melodicCount / onsets.length : 0;
  const offbeatShare = onsets.length > 0 ? offbeatCount / onsets.length : 0;

  return detectAcousticFocusType({
    bpm,
    bassShare,
    percShare,
    contrast,
    meanIntensity: structure.meanEnergy,
    melodicRunShare,
    offbeatShare,
  });
}

function estimateBpmFromFlux(flux: Float32Array, rms: Float32Array, frameSec: number): number {
  if (flux.length < 200) return 128;

  let startFrame = 0;
  for (let f = 0; f < rms.length; f++) {
    if (rms[f] > 0.01) {
      startFrame = f;
      break;
    }
  }

  const maxEvalFrames = Math.min(flux.length - startFrame, Math.floor(48 / frameSec));
  if (maxEvalFrames < 180) return 128;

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
  let idx = 0;
  for (let t = Math.max(500, beatMs + offsetMs); t < durationMs - 300; t += stepMs) {
    const isDown = idx % 2 === 0;
    list.push({
      timeMs: Math.round(t),
      strength: isDown ? 2.6 : 1.7,
      band: isDown ? 'low' : 'mid',
      isHeavyImpact: idx % 8 === 0,
    });
    idx++;
  }
  return list;
}
