export interface FixtureSection {
  fromSec: number;
  toSec: number;
  bpm: number;
  kickAmp: number;
  snareAmp: number;
  hatAmp: number;
  padAmp: number;
  subdivision: 1 | 2 | 4;
  padFreq?: number;
}

/**
 * Deterministic synthetic audio fixture generator for testing arc classification,
 * choreography curves, focus variety, loop limits, and section recall (zero copyrighted media!).
 */
export function renderFixture(sections: readonly FixtureSection[], sampleRate = 22050): Float32Array {
  const totalSec = sections.reduce((m, s) => Math.max(m, s.toSec), 0);
  const totalSamples = Math.ceil(totalSec * sampleRate);
  const out = new Float32Array(totalSamples);

  let prng = 0x51a7c0de >>> 0;
  const nextNoise = () => {
    prng = (prng * 1664525 + 1013904223) >>> 0;
    return (prng / 0xffffffff) * 2 - 1;
  };

  const addKick = (startSample: number, amp: number) => {
    if (amp <= 0) return;
    const len = Math.floor(0.12 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t / 0.045);
      out[startSample + i] += Math.sin(2 * Math.PI * 60 * t) * env * amp;
    }
  };

  const addSnare = (startSample: number, amp: number) => {
    if (amp <= 0) return;
    const len = Math.floor(0.09 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t / 0.032);
      out[startSample + i] += nextNoise() * env * amp * 0.7;
    }
  };

  const addHat = (startSample: number, amp: number) => {
    if (amp <= 0) return;
    const len = Math.floor(0.025 * sampleRate);
    let prev = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const n = nextNoise();
      const hp = (n - prev) * 0.5;
      prev = n;
      const env = Math.exp(-t / 0.009);
      out[startSample + i] += hp * env * amp * 0.6;
    }
  };

  for (const sec of sections) {
    const sStart = Math.max(0, Math.floor(sec.fromSec * sampleRate));
    const sEnd = Math.min(totalSamples, Math.floor(sec.toSec * sampleRate));
    const padFreq = sec.padFreq ?? 220;

    // Sustained pad harmonic pair
    if (sec.padAmp > 0) {
      for (let i = sStart; i < sEnd; i++) {
        const t = i / sampleRate;
        out[i] +=
          (Math.sin(2 * Math.PI * padFreq * t) + 0.5 * Math.sin(2 * Math.PI * padFreq * 1.5 * t)) *
          sec.padAmp *
          0.5;
      }
    }

    const beatSec = 60 / sec.bpm;
    let beatIdx = 0;
    for (let t = sec.fromSec; t < sec.toSec - 0.01; t += beatSec) {
      const baseSample = Math.floor(t * sampleRate);
      const posInBar = beatIdx % 4;
      if (posInBar === 0 || posInBar === 2) {
        addKick(baseSample, sec.kickAmp);
      } else {
        addSnare(baseSample, sec.snareAmp);
      }

      if (sec.hatAmp > 0) {
        const subStep = beatSec / sec.subdivision;
        for (let sub = 0; sub < sec.subdivision; sub++) {
          const ht = t + sub * subStep;
          if (ht < sec.toSec) {
            addHat(Math.floor(ht * sampleRate), sec.hatAmp);
          }
        }
      }
      beatIdx++;
    }
  }

  for (let i = 0; i < totalSamples; i++) {
    if (out[i] > 1) out[i] = 1;
    else if (out[i] < -1) out[i] = -1;
  }

  return out;
}

/**
 * Helper: runs the exact same 5ms 3-band filterbank & peak detector used by autoBeatmapGenerator
 * so songStructure tests exercise real PCM features.
 */
export function extractStructureFeaturesFromPcm(samples: Float32Array, sampleRate = 22050) {
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  const hopSize = Math.max(110, Math.round(sampleRate * 0.005));
  const frameSec = hopSize / sampleRate;
  const frameCount = Math.floor(samples.length / hopSize);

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
    let cnt = 0;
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
      cnt++;
    }
    const inv = 1 / Math.max(1, cnt);
    lowRms[f] = Math.sqrt(sL * inv);
    midRms[f] = Math.sqrt(sM * inv);
    highRms[f] = Math.sqrt(sH * inv);
    totalRms[f] = Math.sqrt(sT * inv);
  }

  const combinedFlux = new Float32Array(frameCount);
  const logScale = 28;
  for (let f = 1; f < frameCount; f++) {
    const lFlux =
      Math.max(0, Math.log1p(lowRms[f] * logScale) - Math.log1p(lowRms[f - 1] * logScale)) * 0.65 +
      Math.max(0, lowRms[f] - lowRms[f - 1]) * 4.5;
    const mFlux =
      Math.max(0, Math.log1p(midRms[f] * logScale) - Math.log1p(midRms[f - 1] * logScale)) * 0.65 +
      Math.max(0, midRms[f] - midRms[f - 1]) * 4.5;
    const hFlux =
      Math.max(0, Math.log1p(highRms[f] * logScale) - Math.log1p(highRms[f - 1] * logScale)) * 0.65 +
      Math.max(0, highRms[f] - highRms[f - 1]) * 4.0;
    combinedFlux[f] = lFlux * 1.45 + mFlux * 1.25 + hFlux * 0.6;
  }

  let activeFluxSum = 0;
  let activeFrames = 0;
  for (let f = 0; f < frameCount; f++) {
    if (totalRms[f] > 0.0025) {
      activeFluxSum += combinedFlux[f];
      activeFrames++;
    }
  }
  const activeFluxMean = Math.max(0.015, activeFluxSum / Math.max(1, activeFrames));
  const prefixFlux = new Float64Array(frameCount + 1);
  for (let f = 0; f < frameCount; f++) prefixFlux[f + 1] = prefixFlux[f] + combinedFlux[f];
  const ctxRadius = Math.max(24, Math.round(0.35 / frameSec));

  const onsets: { timeMs: number; strength: number }[] = [];
  for (let f = 3; f < frameCount - 3; f++) {
    const val = combinedFlux[f];
    if (val < activeFluxMean * 0.48) continue;
    let isPeak = true;
    for (let k = 1; k <= 3; k++) {
      if (combinedFlux[f - k] > val || combinedFlux[f + k] >= val) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    const lo = Math.max(0, f - ctxRadius);
    const hi = Math.min(frameCount - 1, f + ctxRadius);
    const localAvg = Math.max(activeFluxMean * 0.3, (prefixFlux[hi + 1] - prefixFlux[lo]) / (hi - lo + 1));
    const prominence = val / localAvg;
    if (prominence < 1.38) continue;
    const timeMs = Math.round(f * frameSec * 1000);
    if (onsets.length > 0 && timeMs - onsets[onsets.length - 1].timeMs < 55) continue;
    onsets.push({ timeMs, strength: prominence });
  }

  return { frameSec, lowRms, midRms, highRms, totalRms, onsets, durationMs };
}

export function buildClassicWaveFixture(sampleRate = 22050): Float32Array {
  return renderFixture(
    [
      { fromSec: 0, toSec: 14, bpm: 120, kickAmp: 0.25, snareAmp: 0, hatAmp: 0, padAmp: 0.05, subdivision: 1 },
      { fromSec: 14, toSec: 36, bpm: 120, kickAmp: 0.5, snareAmp: 0.4, hatAmp: 0.2, padAmp: 0.1, subdivision: 2 },
      { fromSec: 36, toSec: 40, bpm: 120, kickAmp: 0.7, snareAmp: 0.6, hatAmp: 0.4, padAmp: 0.15, subdivision: 4 },
      { fromSec: 40, toSec: 64, bpm: 120, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 64, toSec: 80, bpm: 120, kickAmp: 0.3, snareAmp: 0, hatAmp: 0.1, padAmp: 0.08, subdivision: 1 },
      { fromSec: 80, toSec: 110, bpm: 120, kickAmp: 1, snareAmp: 0.95, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 110, toSec: 120, bpm: 120, kickAmp: 0.3, snareAmp: 0, hatAmp: 0.1, padAmp: 0.05, subdivision: 1 },
    ],
    sampleRate,
  );
}

export function buildHotOpenFixture(sampleRate = 22050): Float32Array {
  return renderFixture(
    [
      { fromSec: 0, toSec: 40, bpm: 140, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 40, toSec: 55, bpm: 140, kickAmp: 0.7, snareAmp: 0.55, hatAmp: 0.3, padAmp: 0.18, subdivision: 2 },
      { fromSec: 55, toSec: 100, bpm: 140, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
    ],
    sampleRate,
  );
}

export function buildPlateauFixture(sampleRate = 22050): Float32Array {
  const secs: FixtureSection[] = [];
  for (let i = 0; i < 5; i++) {
    const scale = i % 2 === 0 ? 1.0 : 0.95;
    secs.push({
      fromSec: i * 22,
      toSec: (i + 1) * 22,
      bpm: 130,
      kickAmp: 0.95 * scale,
      snareAmp: 0.9 * scale,
      hatAmp: 0.6 * scale,
      padAmp: 0.3 * scale,
      subdivision: 2,
    });
  }
  return renderFixture(secs, sampleRate);
}

export function buildSlowBurnFixture(sampleRate = 22050): Float32Array {
  const secs: FixtureSection[] = [];
  for (let i = 0; i < 12; i++) {
    const f = i / 11;
    secs.push({
      fromSec: i * 10,
      toSec: (i + 1) * 10,
      bpm: 100,
      kickAmp: 0.15 + 0.85 * f,
      snareAmp: i < 3 ? 0 : 0.9 * ((i - 2) / 9),
      hatAmp: 0.6 * f,
      padAmp: 0.05 + 0.3 * f,
      subdivision: i < 5 ? 1 : i < 9 ? 2 : 4,
    });
  }
  return renderFixture(secs, sampleRate);
}

export function buildMultiPeakFixture(sampleRate = 22050): Float32Array {
  return renderFixture(
    [
      { fromSec: 0, toSec: 20, bpm: 128, kickAmp: 0.3, snareAmp: 0.2, hatAmp: 0, padAmp: 0.08, subdivision: 1 },
      { fromSec: 20, toSec: 40, bpm: 128, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 40, toSec: 60, bpm: 128, kickAmp: 0.3, snareAmp: 0.2, hatAmp: 0, padAmp: 0.08, subdivision: 1 },
      { fromSec: 60, toSec: 80, bpm: 128, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 80, toSec: 100, bpm: 128, kickAmp: 0.3, snareAmp: 0.2, hatAmp: 0, padAmp: 0.08, subdivision: 1 },
      { fromSec: 100, toSec: 120, bpm: 128, kickAmp: 1, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
      { fromSec: 120, toSec: 130, bpm: 128, kickAmp: 0.3, snareAmp: 0.2, hatAmp: 0, padAmp: 0.08, subdivision: 1 },
    ],
    sampleRate,
  );
}

export function buildThroughComposedFixture(sampleRate = 22050): Float32Array {
  const bpms = [90, 150, 110, 170, 100, 130, 120, 160];
  const kicks = [0.3, 0.9, 0.5, 1.0, 0.2, 0.7, 0.95, 0.4];
  const subdivs: (1 | 2 | 4)[] = [1, 4, 2, 1, 4, 2, 1, 2];
  const freqs = [180, 310, 220, 440, 160, 370, 260, 520];
  const secs: FixtureSection[] = bpms.map((bpm, idx) => ({
    fromSec: idx * 15,
    toSec: (idx + 1) * 15,
    bpm,
    kickAmp: kicks[idx],
    snareAmp: idx % 2 === 1 ? kicks[idx] * 0.85 : 0.15,
    hatAmp: subdivs[idx] >= 2 ? 0.45 : 0.05,
    padAmp: 0.12 + (idx % 3) * 0.08,
    subdivision: subdivs[idx],
    padFreq: freqs[idx],
  }));
  return renderFixture(secs, sampleRate);
}

export function buildGentleFlatFixture(sampleRate = 22050): Float32Array {
  return renderFixture(
    [
      { fromSec: 0, toSec: 110, bpm: 80, kickAmp: 0.2, snareAmp: 0, hatAmp: 0, padAmp: 0.05, subdivision: 1 },
    ],
    sampleRate,
  );
}

export function buildAmbiguousFixture(sampleRate = 22050): Float32Array {
  const durationSec = 100;
  const totalSamples = durationSec * sampleRate;
  const out = new Float32Array(totalSamples);
  let prng = 0x12345678 >>> 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    prng = (prng * 1664525 + 1013904223) >>> 0;
    const n = (prng / 0xffffffff) * 2 - 1;
    // Slowly wandering noisy texture (starts mid-level, no clear section boundaries or repeating peaks)
    const env = 0.22 + 0.06 * Math.sin(t * 0.13) - 0.04 * Math.cos(t * 0.07);
    out[i] = n * env;
  }
  return out;
}
