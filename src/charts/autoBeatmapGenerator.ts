import type { Chart, Difficulty, Note } from '../types/game';
import type { PatternChoreographyStyle } from './bundledTrackCatalog';

export interface AutoChartAnalysis {
  estimatedBpm: number;
  phaseOffsetMs: number;
  durationMs: number;
  charts: Record<Difficulty, Chart>;
}

export interface AutoChartOptions {
  overrideBpm?: number;
  offsetMs?: number;
  style?: PatternChoreographyStyle;
  densityBias?: number;
  seed?: number;
}

interface MusicalBeatSlot {
  slotIndex: number;
  timeMs: number;
  /** 0..15 position inside a 4-beat bar */
  stepInBar: number;
  barIndex: number;
  /** Combined onset prominence (normalized 0..3+) */
  strength: number;
  /** Dominant spectral band driving this beat */
  band: 'low' | 'mid' | 'high';
  /** Local 4-bar section energy (0 = quiet verse, 1 = peak chorus) */
  sectionEnergy: number;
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

/**
 * v2 Multi-Band Musical Analyzer & Authentic jubeat 4x4 Choreography Engine.
 *
 * Improvements over v1:
 * 1. Separates PCM into Low (kick/bass <200Hz), Mid (vocals/lead 200-2500Hz), and High (snare/hats >2500Hz).
 * 2. Locks onto exact beat phase (firstBeatOffsetMs) so markers land squarely on musical beats.
 * 3. Profiles 4-bar section energy so quiet verses stay breathable while choruses burst with jubeat shapes.
 * 4. Enforces realistic Konami jubeat NPS budgets (BSC ~1.5, ADV ~2.8, EXT ~4.3 NPS) with ergonomic two-hand phrasing.
 * 5. 100% deterministic for the same audio & options!
 */
export function generateChartsFromPcm(
  samples: Float32Array,
  sampleRate: number,
  options?: AutoChartOptions,
): AutoChartAnalysis {
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  const hopSize = Math.max(256, Math.round(sampleRate * 0.01)); // 10ms frames
  const frameSec = hopSize / sampleRate;
  const frameCount = Math.floor(samples.length / hopSize);

  // 1. Fast 3-band IIR decomposition (Low <200Hz, Mid 200-2500Hz, High >2500Hz)
  const alphaLow = 1 - Math.exp((-2 * Math.PI * 200) / sampleRate);
  const alphaMid = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);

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

    for (let i = start; i < end; i++) {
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
    }

    const inv = 1 / Math.max(1, end - start);
    lowRms[f] = Math.sqrt(sL * inv);
    midRms[f] = Math.sqrt(sM * inv);
    highRms[f] = Math.sqrt(sH * inv);
    totalRms[f] = Math.sqrt(sT * inv);
  }

  // Positive onset flux per band
  const lowFlux = new Float32Array(frameCount);
  const midFlux = new Float32Array(frameCount);
  const highFlux = new Float32Array(frameCount);
  const combinedFlux = new Float32Array(frameCount);

  for (let f = 1; f < frameCount; f++) {
    lowFlux[f] = Math.max(0, lowRms[f] - lowRms[f - 1]);
    midFlux[f] = Math.max(0, midRms[f] - midRms[f - 1]);
    highFlux[f] = Math.max(0, highRms[f] - highRms[f - 1]);
    // Weight low & mid higher so vocals/kick/snare drive rhythm rather than hi-hat hiss
    combinedFlux[f] = lowFlux[f] * 1.45 + midFlux[f] * 1.15 + highFlux[f] * 0.55;
  }

  // 2. Estimate BPM (or use curated/user override) + find exact Beat Phase alignment
  const estimatedBpm =
    options?.overrideBpm && options.overrideBpm >= 40 && options.overrideBpm <= 300
      ? Math.round(options.overrideBpm)
      : estimateBpmFromFlux(combinedFlux, frameSec);

  const beatMs = 60000 / estimatedBpm;
  const stepMs = beatMs / 4; // 16th note duration
  const userOffsetMs = options?.offsetMs ?? 0;
  const detectedPhaseMs = estimateBeatPhaseMs(combinedFlux, lowFlux, frameSec, beatMs);
  const phaseOffsetMs = Math.round(detectedPhaseMs + userOffsetMs);

  // 3. Compute 4-bar phrase energy curve (normalized 0..1) so verse vs chorus dynamics feel musical
  const barMs = beatMs * 4;
  const totalBars = Math.max(1, Math.ceil(durationMs / barMs));
  const barEnergies = new Float32Array(totalBars);
  let maxBarEnergy = 0.0001;
  let minBarEnergy = Infinity;

  for (let b = 0; b < totalBars; b++) {
    const fStart = Math.max(0, Math.floor(((b * barMs + phaseOffsetMs) / 1000) / frameSec));
    const fEnd = Math.min(frameCount, Math.floor((((b + 1) * barMs + phaseOffsetMs) / 1000) / frameSec));
    if (fEnd <= fStart) continue;
    let sum = 0;
    for (let f = fStart; f < fEnd; f++) sum += totalRms[f];
    const avg = sum / (fEnd - fStart);
    barEnergies[b] = avg;
    if (avg > maxBarEnergy) maxBarEnergy = avg;
    if (avg > 0.002 && avg < minBarEnergy) minBarEnergy = avg;
  }
  if (!Number.isFinite(minBarEnergy) || minBarEnergy >= maxBarEnergy) {
    minBarEnergy = 0;
  }

  // Smooth over 4-bar sections
  const sectionEnergyByBar = new Float32Array(totalBars);
  for (let b = 0; b < totalBars; b++) {
    const secStart = Math.floor(b / 4) * 4;
    const secEnd = Math.min(totalBars, secStart + 4);
    let sum = 0;
    for (let k = secStart; k < secEnd; k++) sum += barEnergies[k];
    const avg = sum / Math.max(1, secEnd - secStart);
    sectionEnergyByBar[b] = Math.max(
      0,
      Math.min(1, (avg - minBarEnergy) / Math.max(0.001, maxBarEnergy - minBarEnergy)),
    );
  }

  // 4. Evaluate every 16th-note musical grid slot directly against the 3-band onset flux!
  const totalSlots = Math.floor((durationMs - 300 - phaseOffsetMs) / stepMs);
  const candidateSlots: MusicalBeatSlot[] = [];

  // Compute global flux mean for clean silence rejection
  let globalFluxSum = 0;
  for (let f = 0; f < frameCount; f++) globalFluxSum += combinedFlux[f];
  const globalFluxMean = Math.max(0.004, globalFluxSum / Math.max(1, frameCount));

  const halfSlotFrames = Math.max(1, Math.round((stepMs * 0.42) / 1000 / frameSec));
  const localContextFrames = Math.max(20, Math.round((beatMs * 1.5) / 1000 / frameSec));

  for (let slot = 0; slot < totalSlots; slot++) {
    const timeMs = Math.round(phaseOffsetMs + slot * stepMs);
    if (timeMs < 450 || timeMs > durationMs - 300) continue;

    const centerFrame = Math.round((timeMs / 1000) / frameSec);
    if (centerFrame < 2 || centerFrame >= frameCount - 2) continue;

    // Peak onset energy within ±42% of this 16th-note slot
    let peakComb = 0;
    let peakL = 0;
    let peakM = 0;
    let peakH = 0;
    const loF = Math.max(0, centerFrame - halfSlotFrames);
    const hiF = Math.min(frameCount - 1, centerFrame + halfSlotFrames);
    for (let f = loF; f <= hiF; f++) {
      if (combinedFlux[f] > peakComb) peakComb = combinedFlux[f];
      if (lowFlux[f] > peakL) peakL = lowFlux[f];
      if (midFlux[f] > peakM) peakM = midFlux[f];
      if (highFlux[f] > peakH) peakH = highFlux[f];
    }

    if (peakComb < globalFluxMean * 0.55) continue;

    // Local moving average to measure relative prominence (adapts cleanly to quiet verses & loud choruses)
    const ctxLo = Math.max(0, centerFrame - localContextFrames);
    const ctxHi = Math.min(frameCount - 1, centerFrame + localContextFrames);
    let ctxSum = 0;
    for (let f = ctxLo; f <= ctxHi; f++) ctxSum += combinedFlux[f];
    const ctxAvg = Math.max(globalFluxMean * 0.35, ctxSum / (ctxHi - ctxLo + 1));

    const stepInBar = ((slot % 16) + 16) % 16;
    const barIndex = Math.floor(slot / 16);
    const sectionEnergy = sectionEnergyByBar[Math.min(totalBars - 1, Math.max(0, barIndex))] ?? 0.5;

    // Musical metric weight: downbeats & 8ths feel much cleaner than random stray 16ths
    const metricBonus =
      stepInBar === 0 || stepInBar === 8
        ? 1.28
        : stepInBar === 4 || stepInBar === 12
          ? 1.22
          : stepInBar % 2 === 0
            ? 1.05
            : 0.78;

    const strength = (peakComb / ctxAvg) * metricBonus;
    const band: 'low' | 'mid' | 'high' =
      peakL * 1.35 >= peakM && peakL * 1.35 >= peakH
        ? 'low'
        : peakM >= peakH
          ? 'mid'
          : 'high';

    candidateSlots.push({
      slotIndex: slot,
      timeMs,
      stepInBar,
      barIndex,
      strength,
      band,
      sectionEnergy,
    });
  }

  // Fallback if audio is extremely quiet/uniform (e.g. minimal test signal)
  const slots =
    candidateSlots.length >= Math.max(8, durationMs / 3500)
      ? candidateSlots
      : buildFallbackBeatSlots(durationMs, phaseOffsetMs, stepMs);

  const style = options?.style ?? 'jubeat_classic';
  const densityBias = options?.densityBias ?? 1.0;
  const seed = options?.seed ?? Math.round(estimatedBpm * 97 + (durationMs % 997));

  const charts: Record<Difficulty, Chart> = {
    BSC: choreographChart(slots, 'BSC', estimatedBpm, durationMs, style, densityBias, seed + 11),
    ADV: choreographChart(slots, 'ADV', estimatedBpm, durationMs, style, densityBias, seed + 37),
    EXT: choreographChart(slots, 'EXT', estimatedBpm, durationMs, style, densityBias, seed + 73),
  };

  return { estimatedBpm, phaseOffsetMs, durationMs, charts };
}

export function generateChartsFromAudioBuffer(
  buffer: AudioBuffer,
  options?: AutoChartOptions,
): AutoChartAnalysis {
  const { samples, sampleRate } = extractMonoSamples(buffer);
  return generateChartsFromPcm(samples, sampleRate, options);
}

/**
 * Estimates BPM via autocorrelation with octave disambiguation (80..186 BPM).
 */
function estimateBpmFromFlux(flux: Float32Array, frameSec: number): number {
  if (flux.length < 100) return 128;

  const minBpm = 80;
  const maxBpm = 186;
  const maxFrames = Math.min(flux.length, Math.floor(45 / frameSec));
  const scores = new Float32Array(maxBpm + 1);

  for (let bpm = minBpm; bpm <= maxBpm; bpm++) {
    const lag1 = Math.round(60 / bpm / frameSec);
    const lag2 = Math.round((120 / bpm) / frameSec);
    if (lag1 <= 0 || lag2 >= maxFrames) continue;

    let corr1 = 0;
    let corr2 = 0;
    for (let i = 0; i < maxFrames - lag2; i++) {
      const v = flux[i];
      corr1 += v * flux[i + lag1];
      corr2 += v * flux[i + lag2];
    }
    // Slight preference for typical rhythm-game BPM center (125..165)
    const prior = 1 - Math.abs(bpm - 140) * 0.0018;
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

/**
 * Finds the exact phase offset within [0, beatMs) that maximizes kick/onset energy on beats.
 */
function estimateBeatPhaseMs(
  combinedFlux: Float32Array,
  lowFlux: Float32Array,
  frameSec: number,
  beatMs: number,
): number {
  const beatFrames = beatMs / 1000 / frameSec;
  if (beatFrames < 4 || combinedFlux.length < beatFrames * 4) return 0;

  const maxEvalFrames = Math.min(combinedFlux.length - 1, Math.floor(beatFrames * 64));
  const phaseSteps = 32;
  let bestPhase = 0;
  let bestEnergy = -1;

  for (let p = 0; p < phaseSteps; p++) {
    const offsetFrames = (p / phaseSteps) * beatFrames;
    let sum = 0;
    for (let k = 0; k < 64; k++) {
      const idx = Math.round(offsetFrames + k * beatFrames);
      if (idx >= maxEvalFrames) break;
      sum += combinedFlux[idx] + lowFlux[idx] * 0.8;
    }
    if (sum > bestEnergy) {
      bestEnergy = sum;
      bestPhase = (p / phaseSteps) * beatMs;
    }
  }

  return bestPhase;
}

function buildFallbackBeatSlots(
  durationMs: number,
  phaseOffsetMs: number,
  stepMs: number,
): MusicalBeatSlot[] {
  const slots: MusicalBeatSlot[] = [];
  const totalSlots = Math.floor((durationMs - 300 - phaseOffsetMs) / stepMs);
  for (let slot = 4; slot < totalSlots; slot += 2) {
    const stepInBar = slot % 16;
    const barIndex = Math.floor(slot / 16);
    slots.push({
      slotIndex: slot,
      timeMs: Math.round(phaseOffsetMs + slot * stepMs),
      stepInBar,
      barIndex,
      strength: stepInBar % 4 === 0 ? 2.6 : 1.7,
      band: stepInBar % 4 === 0 ? 'low' : 'mid',
      sectionEnergy: barIndex % 16 >= 8 ? 0.85 : 0.45,
    });
  }
  return slots;
}

/**
 * Curated Konami jubeat 4x4 choreography motifs grouped by musical feel.
 * Each motif is a 4-step ergonomic hand pattern across the 16 square panels.
 */
const CHOREOGRAPHY_BANKS: Record<PatternChoreographyStyle, number[][]> = {
  jubeat_classic: [
    [5, 6, 10, 9], // iconic center flower box
    [1, 2, 6, 5],
    [9, 10, 14, 13],
    [0, 5, 10, 15], // diagonal sweep
    [3, 6, 9, 12],
    [4, 5, 6, 7], // horizontal sweep
    [8, 9, 10, 11],
    [1, 4, 9, 14], // classic knight cascade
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
    [5, 6, 5, 6], // bouncy hook bounce
    [9, 10, 9, 10],
    [4, 7, 5, 6],
    [8, 11, 9, 10],
    [1, 2, 9, 10],
    [13, 14, 5, 6],
    [0, 3, 12, 15],
  ],
  firework_bloom: [
    [5, 1, 0, 4], // center-to-outer blooming quadrants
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

function choreographChart(
  allSlots: readonly MusicalBeatSlot[],
  difficulty: Difficulty,
  bpm: number,
  durationMs: number,
  style: PatternChoreographyStyle,
  densityBias: number,
  seed: number,
): Chart {
  const durationSec = Math.max(1, durationMs / 1000);
  const beatMs = 60000 / bpm;

  // Authentic Konami jubeat target density budgets (notes per second)
  const targetNps =
    (difficulty === 'BSC' ? 1.55 : difficulty === 'ADV' ? 2.85 : 4.35) * densityBias;
  const maxNotesBudget = Math.max(24, Math.round(durationSec * targetNps));

  // Minimum time gap between successive events (enforces readability & prevents spam!)
  const minGapMs =
    difficulty === 'BSC'
      ? Math.max(260, beatMs * 0.92)
      : difficulty === 'ADV'
        ? Math.max(165, beatMs * 0.46)
        : Math.max(115, beatMs * 0.24);

  // Filter candidate slots by difficulty musical rules
  const eligible = allSlots.filter((s) => {
    if (difficulty === 'BSC') {
      // Basic sticks strictly to quarter notes (0, 4, 8, 12) + very strong off-beat 8ths on chorus
      return s.stepInBar % 4 === 0 || (s.stepInBar % 2 === 0 && s.sectionEnergy > 0.7 && s.strength > 2.4);
    }
    if (difficulty === 'ADV') {
      // Advanced plays quarters + 8ths, allowing rare 16th flourishes only on peak chorus accents
      return s.stepInBar % 2 === 0 || (s.sectionEnergy > 0.78 && s.strength > 2.8);
    }
    // Extreme plays quarters, 8ths, and musical 16th streams during high-energy sections
    return s.stepInBar % 2 === 0 || (s.sectionEnergy > 0.55 && s.strength > 1.75);
  });

  // Select top musical events per 4-bar phrase so note density naturally breathes between verse & chorus!
  const phraseGroups = new Map<number, MusicalBeatSlot[]>();
  for (const slot of eligible) {
    const phraseIdx = Math.floor(slot.barIndex / 4);
    const list = phraseGroups.get(phraseIdx) ?? [];
    list.push(slot);
    phraseGroups.set(phraseIdx, list);
  }

  const chosenEvents: MusicalBeatSlot[] = [];
  const phraseDurationSec = (beatMs * 16) / 1000;

  for (const [, phraseSlots] of Array.from(phraseGroups.entries()).sort((a, b) => a[0] - b[0])) {
    const avgEnergy =
      phraseSlots.reduce((acc, s) => acc + s.sectionEnergy, 0) / Math.max(1, phraseSlots.length);

    // Quiet verses get ~62% of base density; peak choruses get ~128%!
    const energyScale = 0.62 + avgEnergy * 0.68;
    const phraseCap = Math.max(
      difficulty === 'BSC' ? 4 : difficulty === 'ADV' ? 6 : 8,
      Math.round(phraseDurationSec * targetNps * energyScale),
    );

    // Pick strongest musical moments in this phrase, then enforce chronological minGapMs
    const ranked = [...phraseSlots].sort((a, b) => b.strength - a.strength);
    const picked: MusicalBeatSlot[] = [];
    for (const candidate of ranked) {
      if (picked.length >= phraseCap) break;
      if (picked.some((p) => Math.abs(p.timeMs - candidate.timeMs) < minGapMs)) continue;
      picked.push(candidate);
    }
    picked.sort((a, b) => a.timeMs - b.timeMs);
    chosenEvents.push(...picked);
  }

  // Final chronological pass + global cap check
  chosenEvents.sort((a, b) => a.timeMs - b.timeMs);
  const filteredEvents: MusicalBeatSlot[] = [];
  for (const ev of chosenEvents) {
    if (
      filteredEvents.length > 0 &&
      ev.timeMs - filteredEvents[filteredEvents.length - 1].timeMs < minGapMs
    ) {
      continue;
    }
    filteredEvents.push(ev);
  }

  // If still slightly above budget, trim weakest off-beat events while preserving strong beats
  while (filteredEvents.length > maxNotesBudget) {
    let weakestIdx = -1;
    let weakestScore = Infinity;
    for (let i = 0; i < filteredEvents.length; i++) {
      const ev = filteredEvents[i];
      const priority = ev.strength + (ev.stepInBar % 4 === 0 ? 1.5 : 0);
      if (priority < weakestScore) {
        weakestScore = priority;
        weakestIdx = i;
      }
    }
    if (weakestIdx < 0) break;
    filteredEvents.splice(weakestIdx, 1);
  }

  // Assign ergonomic, memorable 4x4 jubeat panel choreography!
  const bank = CHOREOGRAPHY_BANKS[style] ?? CHOREOGRAPHY_BANKS.jubeat_classic;
  const notes: Note[] = [];
  let nextId = 1;
  let lastPanel = -1;
  let lastPanelTime = -9999;

  // Map recurring chorus/verse phrases to recognizable motifs
  let prng = seed >>> 0;
  const nextRand = () => {
    prng = (prng * 1664525 + 1013904223) >>> 0;
    return prng / 0xffffffff;
  };
  const chorusMotifIdx = Math.floor(nextRand() * bank.length);
  const chorusMotifAlt = (chorusMotifIdx + 1) % bank.length;

  let currentBar = -1;
  let activeMotif = bank[0];
  let stepInMotif = 0;
  let reverseMotif = false;

  for (let i = 0; i < filteredEvents.length; i++) {
    const ev = filteredEvents[i];

    // Switch choreography motif cleanly on bar boundaries (repeating signature motifs in choruses!)
    if (ev.barIndex !== currentBar) {
      currentBar = ev.barIndex;
      if (ev.sectionEnergy > 0.72) {
        activeMotif = ev.barIndex % 2 === 0 ? bank[chorusMotifIdx] : bank[chorusMotifAlt];
      } else {
        const idx = (ev.barIndex + Math.floor(nextRand() * 2)) % bank.length;
        activeMotif = bank[idx];
      }
      reverseMotif = ev.barIndex % 4 === 3;
      stepInMotif = 0;
    }

    const motifPos = reverseMotif ? 3 - (stepInMotif % 4) : stepInMotif % 4;
    let panel = activeMotif[motifPos];

    // Prevent awkward same-panel rapid double-tap (< 160ms) unless intentional groove_clap bounce
    if (
      panel === lastPanel &&
      ev.timeMs - lastPanelTime < 165 &&
      style !== 'groove_clap'
    ) {
      const row = Math.floor(panel / 4);
      const col = panel % 4;
      panel = row * 4 + ((col + 1) % 4);
    }

    notes.push({ id: nextId++, timeMs: ev.timeMs, panel });
    lastPanel = panel;
    lastPanelTime = ev.timeMs;
    stepInMotif++;

    // Add ergonomic mirrored 2-hand chords ONLY on prominent strong beats in ADV & EXT
    const canChord =
      notes.length < maxNotesBudget &&
      (ev.stepInBar === 0 || ev.stepInBar === 4 || ev.stepInBar === 8 || ev.stepInBar === 12);

    const shouldChord =
      canChord &&
      ((difficulty === 'ADV' && ev.sectionEnergy > 0.75 && ev.stepInBar === 0 && ev.strength > 2.2) ||
        (difficulty === 'EXT' &&
          ((ev.sectionEnergy > 0.7 && (ev.stepInBar === 0 || ev.stepInBar === 8) && ev.strength > 1.85) ||
            (ev.band === 'low' && ev.strength > 2.65 && ev.stepInBar % 4 === 0))));

    if (shouldChord) {
      // Mirror left-hand <-> right-hand horizontally for natural two-hand iPad play
      const row = Math.floor(panel / 4);
      const col = panel % 4;
      let pairPanel = row * 4 + (3 - col);
      if (pairPanel === panel) {
        pairPanel = ((row + 1) % 4) * 4 + ((col + 2) % 4);
      }
      notes.push({ id: nextId++, timeMs: ev.timeMs, panel: pairPanel });
    }
  }

  // Authentic jubeat level rating (1..10) based on realized NPS
  const realizedNps = notes.length / durationSec;
  const level =
    difficulty === 'BSC'
      ? Math.max(1, Math.min(5, Math.round(realizedNps * 1.8 + 1)))
      : difficulty === 'ADV'
        ? Math.max(4, Math.min(8, Math.round(realizedNps * 1.65 + 1.5)))
        : Math.max(7, Math.min(10, Math.round(realizedNps * 1.45 + 2.5)));

  notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);

  return { difficulty, level, notes };
}
