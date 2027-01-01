import type {
  ArcArchetype,
  Difficulty,
  SectionRole,
  StructureSummary,
  SynthArrangement,
} from '../types/game';

export const STRUCTURE_CONSTANTS = {
  WINDOW_MS: 2000,
  HOP_MS: 1000,
  STACK: 4,
  KERNEL_HALF: 4,
  NOVELTY_K: 0.8,
  MIN_SEGMENT_MS: 8000,
  RECUR_DIST: 0.12,
  RECUR_MIN_GAP_MS: 8000,
  CONF_GATE: 0.35,
  CONF_FULL: 0.8,
  PRIOR_BONUS: 0.12,
  PRIOR_LOWCONF_STRENGTH: 0.4,
  ROLE_BIAS: {
    PEAK: 0.18,
    GROOVE: 0,
    BREATHER: -0.15,
    RELEASE: -0.12,
    BODY: 0,
  } as Record<SectionRole, number>,
  GENTLE_I_CAP: 0.55,
  PLATEAU_BIAS_SCALE: 0.4,
} as const;

export interface StructureInput {
  frameSec: number;
  lowRms: Float32Array;
  midRms: Float32Array;
  highRms: Float32Array;
  totalRms: Float32Array;
  onsets: ReadonlyArray<{ timeMs: number; strength: number }>;
  durationMs: number;
  arcPrior?: ArcArchetype;
}

export interface StructureSection {
  startMs: number;
  endMs: number;
  role: SectionRole;
  clusterId: number | null;
  occurrence: number;
  meanIntensity: number;
}

export interface StructureAnalysis {
  arcType: ArcArchetype;
  arcConfidence: number;
  arcStrength: number;
  openingHeat: number;
  tailEnergy: number;
  meanEnergy: number;
  activeStartMs: number;
  activeEndMs: number;
  sections: StructureSection[];
  scores: Record<ArcArchetype, number>;
  intensityAt(timeMs: number): number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

function buildPrefix(arr: Float32Array): Float64Array {
  const out = new Float64Array(arr.length + 1);
  for (let i = 0; i < arr.length; i++) {
    out[i + 1] = out[i] + arr[i];
  }
  return out;
}

function rangeMean(prefix: Float64Array, lo: number, hi: number): number {
  const a = Math.max(0, Math.min(prefix.length - 1, lo));
  const b = Math.max(a, Math.min(prefix.length - 1, hi));
  if (b <= a) return 0;
  return (prefix[b] - prefix[a]) / (b - a);
}

export function toStructureSummary(a: StructureAnalysis): StructureSummary {
  return {
    arcType: a.arcType,
    arcConfidence: Math.round(a.arcConfidence * 1000) / 1000,
    openingHeat: Math.round(a.openingHeat * 1000) / 1000,
    sections: a.sections.map((s) => ({
      startMs: s.startMs,
      endMs: s.endMs,
      role: s.role,
    })),
  };
}

/**
 * Adaptive Tempo-Independent Song Structure Analyzer.
 * Computes 2s feature windows, self-similarity novelty boundaries, recurring section clusters,
 * archetype scores with confidence gating (falling back to through_composed when uncertain),
 * and a continuous intensity curve I(t) in [0, 1].
 */
export function analyzeSongStructure(input: StructureInput): StructureAnalysis {
  const { frameSec, lowRms, midRms, highRms, totalRms, onsets, durationMs, arcPrior } = input;
  const C = STRUCTURE_CONSTANTS;
  const frameCount = totalRms.length;

  const pLow = buildPrefix(lowRms);
  const pMid = buildPrefix(midRms);
  const pHigh = buildPrefix(highRms);
  const pTot = buildPrefix(totalRms);

  // 1. Build 2.0s feature windows with 1.0s hop
  interface RawWin {
    startMs: number;
    endMs: number;
    centerMs: number;
    low: number;
    mid: number;
    high: number;
    total: number;
    density: number;
    strength: number;
  }

  const rawWindows: RawWin[] = [];
  let onsetCursor = 0;
  const sortedOnsets = onsets;

  for (let startMs = 0; startMs + C.WINDOW_MS <= durationMs; startMs += C.HOP_MS) {
    const endMs = startMs + C.WINDOW_MS;
    const fLo = Math.floor(startMs / 1000 / frameSec);
    const fHi = Math.min(frameCount, Math.ceil(endMs / 1000 / frameSec));

    while (onsetCursor < sortedOnsets.length && sortedOnsets[onsetCursor].timeMs < startMs) {
      onsetCursor++;
    }
    let oCount = 0;
    let oStrength = 0;
    for (let k = onsetCursor; k < sortedOnsets.length && sortedOnsets[k].timeMs < endMs; k++) {
      oCount++;
      oStrength += sortedOnsets[k].strength;
    }

    rawWindows.push({
      startMs,
      endMs,
      centerMs: startMs + C.WINDOW_MS * 0.5,
      low: rangeMean(pLow, fLo, fHi),
      mid: rangeMean(pMid, fLo, fHi),
      high: rangeMean(pHigh, fLo, fHi),
      total: rangeMean(pTot, fLo, fHi),
      density: oCount / (C.WINDOW_MS / 1000),
      strength: oCount > 0 ? oStrength / oCount : 0,
    });
  }

  // 2. Find active non-silent range
  let maxWinTotal = 0;
  for (const w of rawWindows) {
    if (w.total > maxWinTotal) maxWinTotal = w.total;
  }
  const silenceFloor = Math.max(0.0022, 0.035 * maxWinTotal);

  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < rawWindows.length; i++) {
    if (rawWindows[i].total >= silenceFloor) {
      if (firstActive < 0) firstActive = i;
      lastActive = i;
    }
  }

  const activeCount = firstActive >= 0 ? lastActive - firstActive + 1 : 0;
  if (activeCount < 6) {
    const emptyScores: Record<ArcArchetype, number> = {
      classic_wave: 0,
      hot_open: 0,
      plateau: 0,
      slow_burn: 0,
      multi_peak: 0,
      through_composed: 0,
      gentle_flat: 0,
    };
    return {
      arcType: arcPrior ?? 'through_composed',
      arcConfidence: 0,
      arcStrength: 0,
      openingHeat: 0.5,
      tailEnergy: 0.5,
      meanEnergy: 0.5,
      activeStartMs: firstActive >= 0 ? rawWindows[firstActive].startMs : 0,
      activeEndMs: lastActive >= 0 ? rawWindows[lastActive].endMs : durationMs,
      sections: [
        {
          startMs: 0,
          endMs: Math.max(1, durationMs),
          role: 'BODY',
          clusterId: null,
          occurrence: 1,
          meanIntensity: 0.5,
        },
      ],
      scores: emptyScores,
      intensityAt: () => 0.5,
    };
  }

  const active = rawWindows.slice(firstActive, lastActive + 1);
  const N = active.length;
  const activeStartMs = active[0].startMs;
  const activeEndMs = active[N - 1].endMs;

  // 3. Anchored linear normalization preserving real loudness/density contrast
  //    (keeps quiet gentle_flat genuinely low, loud plateau genuinely high, and dynamic waves wide!)
  const p95Low = percentile(active.map((w) => w.low), 0.95);
  const p95Mid = percentile(active.map((w) => w.mid), 0.95);
  const p95High = percentile(active.map((w) => w.high), 0.95);
  const p95Tot = percentile(active.map((w) => w.total), 0.95);
  const p95Den = percentile(active.map((w) => w.density), 0.95);

  const linNorm = (val: number, ceilRef: number, floorCeil: number) =>
    clamp01(val / Math.max(floorCeil, ceilRef));

  const lowN = new Float32Array(N);
  const midN = new Float32Array(N);
  const highN = new Float32Array(N);
  const totN = new Float32Array(N);
  const denN = new Float32Array(N);
  const rawL = new Float32Array(N);

  const denCeil = Math.max(2.8, p95Den);

  for (let i = 0; i < N; i++) {
    const w = active[i];
    lowN[i] = linNorm(w.low, p95Low, 0.08);
    midN[i] = linNorm(w.mid, p95Mid, 0.08);
    highN[i] = linNorm(w.high, p95High, 0.025);
    totN[i] = linNorm(w.total, p95Tot, 0.15);
    denN[i] = clamp01(w.density / denCeil);

    const E = 0.5 * totN[i] + 0.2 * lowN[i] + 0.15 * midN[i] + 0.15 * highN[i];
    // Weight onset density by sqrt(E) so soft quiet intros stay calm even with rapid soft pulses
    rawL[i] = 0.65 * E + 0.35 * denN[i] * Math.sqrt(E);
  }

  // 3-window moving average for smooth local intensity L[w]
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(N - 1, i + 1);
    let s = 0;
    for (let k = a; k <= b; k++) s += rawL[k];
    L[i] = s / (b - a + 1);
  }

  // 4. Self-similarity matrix on 4-window stacked 5-dim feature vectors (20-dim)
  const stackDim = 5 * C.STACK;
  const stacked = new Float32Array(N * stackDim);
  for (let i = 0; i < N; i++) {
    const base = i * stackDim;
    for (let s = 0; s < C.STACK; s++) {
      const idx = Math.min(N - 1, i + s);
      const off = base + s * 5;
      stacked[off] = lowN[idx];
      stacked[off + 1] = midN[idx];
      stacked[off + 2] = highN[idx];
      stacked[off + 3] = totN[idx];
      stacked[off + 4] = denN[idx];
    }
  }

  const invSqrtStack = 1 / Math.sqrt(stackDim);
  const ssm = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    ssm[i * N + i] = 1;
    const baseI = i * stackDim;
    for (let j = i + 1; j < N; j++) {
      const baseJ = j * stackDim;
      let sq = 0;
      for (let d = 0; d < stackDim; d++) {
        const diff = stacked[baseI + d] - stacked[baseJ + d];
        sq += diff * diff;
      }
      const sim = clamp01(1 - Math.sqrt(sq) * invSqrtStack);
      ssm[i * N + j] = sim;
      ssm[j * N + i] = sim;
    }
  }

  // 5. Checkerboard novelty curve & peak-picked section boundaries
  const kh = C.KERNEL_HALF;
  const novelty = new Float32Array(N);
  for (let t = 0; t < N; t++) {
    let sum = 0;
    for (let a = -kh; a < kh; a++) {
      const ia = t + a;
      if (ia < 0 || ia >= N) continue;
      const sgnA = a >= 0 ? 1 : -1;
      const rowOff = ia * N;
      for (let b = -kh; b < kh; b++) {
        const ib = t + b;
        if (ib < 0 || ib >= N) continue;
        const sgnB = b >= 0 ? 1 : -1;
        sum += sgnA * sgnB * ssm[rowOff + ib];
      }
    }
    novelty[t] = Math.max(0, sum);
  }

  let novMean = 0;
  for (let i = 0; i < N; i++) novMean += novelty[i];
  novMean /= N;
  let novVar = 0;
  for (let i = 0; i < N; i++) {
    const d = novelty[i] - novMean;
    novVar += d * d;
  }
  const novStd = Math.sqrt(novVar / N);
  const novThresh = Math.max(0.45, novMean + C.NOVELTY_K * novStd);
  const minSegWins = Math.max(4, Math.round(C.MIN_SEGMENT_MS / C.HOP_MS));

  const candidateBounds: { idx: number; score: number }[] = [];
  for (let t = minSegWins; t <= N - minSegWins; t++) {
    const val = novelty[t];
    if (val < novThresh) continue;
    let isMax = true;
    for (let k = 1; k <= 3; k++) {
      if (t - k >= 0 && novelty[t - k] > val) isMax = false;
      if (t + k < N && novelty[t + k] >= val) isMax = false;
    }
    if (isMax) candidateBounds.push({ idx: t, score: val });
  }

  // Greedily pick strongest boundaries respecting minimum segment gap
  candidateBounds.sort((a, b) => b.score - a.score);
  const pickedBounds: number[] = [];
  for (const cand of candidateBounds) {
    if (pickedBounds.every((b) => Math.abs(b - cand.idx) >= minSegWins)) {
      pickedBounds.push(cand.idx);
    }
  }
  pickedBounds.sort((a, b) => a - b);
  const boundaries = [0, ...pickedBounds, N];

  // 6. Build sections with mean intensity & 5-dim feature vectors
  interface SegData {
    startIdx: number;
    endIdx: number;
    startMs: number;
    endMs: number;
    meanIntensity: number;
    vec: [number, number, number, number, number];
  }

  const segs: SegData[] = [];
  for (let s = 0; s < boundaries.length - 1; s++) {
    const a = boundaries[s];
    const b = boundaries[s + 1];
    if (b <= a) continue;
    let sumI = 0;
    let sL = 0;
    let sM = 0;
    let sH = 0;
    let sT = 0;
    let sD = 0;
    for (let i = a; i < b; i++) {
      sumI += L[i];
      sL += lowN[i];
      sM += midN[i];
      sH += highN[i];
      sT += totN[i];
      sD += denN[i];
    }
    const len = b - a;
    segs.push({
      startIdx: a,
      endIdx: b,
      startMs: active[a].startMs,
      endMs: active[b - 1].endMs,
      meanIntensity: sumI / len,
      vec: [sL / len, sM / len, sH / len, sT / len, sD / len],
    });
  }

  // 7. Repetition clustering via union-find (non-adjacent segments >= RECUR_MIN_GAP_MS apart)
  const S = segs.length;
  const parent = Array.from({ length: S }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const invSqrt5 = 1 / Math.sqrt(5);
  for (let i = 0; i < S; i++) {
    for (let j = i + 2; j < S; j++) {
      if (segs[j].startMs - segs[i].startMs < C.RECUR_MIN_GAP_MS) continue;
      let sq = 0;
      for (let d = 0; d < 5; d++) {
        const diff = segs[i].vec[d] - segs[j].vec[d];
        sq += diff * diff;
      }
      if (Math.sqrt(sq) * invSqrt5 < C.RECUR_DIST) {
        union(i, j);
      }
    }
  }

  const clusterMembers = new Map<number, number[]>();
  for (let i = 0; i < S; i++) {
    const r = find(i);
    const list = clusterMembers.get(r) ?? [];
    list.push(i);
    clusterMembers.set(r, list);
  }

  const recurringRoots: number[] = [];
  for (const [root, members] of clusterMembers.entries()) {
    if (members.length >= 2) recurringRoots.push(root);
  }

  // Assign deterministic 0-based cluster IDs to recurring clusters
  const rootToClusterId = new Map<number, number>();
  recurringRoots.sort((a, b) => a - b);
  recurringRoots.forEach((root, idx) => rootToClusterId.set(root, idx));

  // 8. Assign section roles from evidence
  const roles: SectionRole[] = new Array(S).fill('BODY');
  let peakClusterRoot: number | null = null;
  let bestPeakMean = -1;

  for (const root of recurringRoots) {
    const members = clusterMembers.get(root)!;
    const meanI = members.reduce((acc, idx) => acc + segs[idx].meanIntensity, 0) / members.length;
    // Tie -> prefer later cluster
    if (meanI >= bestPeakMean) {
      bestPeakMean = meanI;
      peakClusterRoot = root;
    }
  }

  if (peakClusterRoot !== null && bestPeakMean >= 0.48) {
    for (const idx of clusterMembers.get(peakClusterRoot)!) {
      roles[idx] = 'PEAK';
    }
    for (const root of recurringRoots) {
      if (root === peakClusterRoot) continue;
      for (const idx of clusterMembers.get(root)!) {
        roles[idx] = 'GROOVE';
      }
    }
  } else {
    const q75 = percentile(segs.map((s) => s.meanIntensity), 0.75);
    for (let i = 0; i < S; i++) {
      if (segs[i].meanIntensity >= Math.max(0.65, q75)) {
        roles[i] = 'PEAK';
      }
    }
  }

  const firstPeakIdx = roles.indexOf('PEAK');
  const lastPeakIdx = roles.lastIndexOf('PEAK');
  const medianSegI = percentile(segs.map((s) => s.meanIntensity), 0.5);

  if (firstPeakIdx >= 0) {
    for (let i = firstPeakIdx + 1; i < S; i++) {
      if (roles[i] === 'PEAK') continue;
      const root = find(i);
      const isRecurring = rootToClusterId.has(root);
      if (!isRecurring && segs[i].meanIntensity < 0.8 * medianSegI) {
        roles[i] = i < lastPeakIdx ? 'BREATHER' : 'RELEASE';
      }
    }
  }

  const sections: StructureSection[] = segs.map((seg, i) => {
    const root = find(i);
    const cid = rootToClusterId.get(root) ?? null;
    const members = cid !== null ? clusterMembers.get(root)! : [i];
    const occurrence = cid !== null ? members.indexOf(i) + 1 : 1;
    return {
      startMs: seg.startMs,
      endMs: seg.endMs,
      role: roles[i],
      clusterId: cid,
      occurrence,
      meanIntensity: seg.meanIntensity,
    };
  });

  // 9. Global envelope metrics
  const sortedL = [...L].sort((a, b) => a - b);
  const topThirdStart = Math.floor(sortedL.length * (2 / 3));
  let topThirdSum = 0;
  for (let i = topThirdStart; i < sortedL.length; i++) topThirdSum += sortedL[i];
  const topThirdMean = Math.max(0.05, topThirdSum / Math.max(1, sortedL.length - topThirdStart));

  const openWins = Math.min(10, N);
  let openSum = 0;
  for (let i = 0; i < openWins; i++) openSum += L[i];
  const openingHeat = openSum / openWins / topThirdMean;

  const tailWins = Math.min(8, N);
  let tailSum = 0;
  for (let i = N - tailWins; i < N; i++) tailSum += L[i];
  const tailEnergy = tailSum / tailWins;

  let meanE = 0;
  for (let i = 0; i < N; i++) meanE += L[i];
  meanE /= N;

  // Length-weighted std of section meanIntensity
  let totalDur = 0;
  let wMeanSec = 0;
  for (const sec of sections) {
    const d = Math.max(1, sec.endMs - sec.startMs);
    totalDur += d;
    wMeanSec += sec.meanIntensity * d;
  }
  wMeanSec /= Math.max(1, totalDur);
  let wVarSec = 0;
  for (const sec of sections) {
    const d = Math.max(1, sec.endMs - sec.startMs);
    const diff = sec.meanIntensity - wMeanSec;
    wVarSec += diff * diff * d;
  }
  const sigma = Math.sqrt(wVarSec / Math.max(1, totalDur));

  // Window-level std (captures continuous variation even when few hard boundaries exist)
  let winVar = 0;
  for (let i = 0; i < N; i++) {
    const diff = L[i] - meanE;
    winVar += diff * diff;
  }
  const winSigma = Math.sqrt(winVar / N);

  // Least-squares linear slope of L vs normalized time x in [0, 1]
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < N; i++) {
    const x = N > 1 ? i / (N - 1) : 0;
    const y = L[i];
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  const slopeDenom = N * sumXX - sumX * sumX;
  const slope = Math.abs(slopeDenom) > 1e-9 ? (N * sumXY - sumX * sumY) / slopeDenom : 0;

  let maxLIdx = 0;
  for (let i = 1; i < N; i++) {
    if (L[i] > L[maxLIdx]) maxLIdx = i;
  }
  const peakPosition = N > 1 ? maxLIdx / (N - 1) : 0.5;

  // Count maximal runs of consecutive PEAK sections
  let peakCount = 0;
  let inPeakRun = false;
  for (const sec of sections) {
    if (sec.role === 'PEAK') {
      if (!inPeakRun) {
        peakCount++;
        inPeakRun = true;
      }
    } else {
      inPeakRun = false;
    }
  }

  // Also check if a low dip separates two high regions (for hot_open vs plateau contrast)
  const minL = sortedL[0];
  const maxL = sortedL[sortedL.length - 1];
  const dynamicSpan = maxL - minL;
  const hasBreather = sections.some((s) => s.role === 'BREATHER') ||
    (firstPeakIdx >= 0 && lastPeakIdx > firstPeakIdx && sections.slice(firstPeakIdx + 1, lastPeakIdx).some((s) => s.meanIntensity < bestPeakMean * 0.78));

  let recurringDur = 0;
  for (const sec of sections) {
    if (sec.clusterId !== null) recurringDur += Math.max(0, sec.endMs - sec.startMs);
  }
  const repetitionScore = recurringDur / Math.max(1, totalDur);

  // Measure whether novelty actually found real structural transitions (for through_composed vs ambiguous noise!)
  const realTransitionClarity = clamp01((sections.length - 2) / 3) * clamp01((sigma - 0.08) / 0.1);

  // 10. Archetype scoring (raw scores in [0, 1])
  const effectiveSigma = Math.max(sigma, winSigma * 0.85);
  const scores: Record<ArcArchetype, number> = {
    hot_open:
      clamp01((openingHeat - 0.72) / 0.2) *
      clamp01((meanE - 0.42) / 0.18) *
      clamp01((effectiveSigma - 0.032) / 0.045) *
      (repetitionScore >= 0.2 || sections.length >= 2 ? 1 : 0.45),

    plateau:
      clamp01((0.065 - effectiveSigma) / 0.045) *
      clamp01((meanE - 0.50) / 0.18) *
      clamp01((0.22 - dynamicSpan) / 0.14),

    gentle_flat:
      clamp01((0.10 - effectiveSigma) / 0.07) *
      clamp01((0.40 - meanE) / 0.18),

    slow_burn:
      clamp01((slope - 0.25) / 0.35) *
      (peakPosition > 0.6 ? 1 : 0.3) *
      (openingHeat < 0.7 ? 1 : 0.5) *
      (hasBreather ? 0.45 : 1),

    multi_peak:
      (clamp01((peakCount - 1) / 2) * 0.7 + (hasBreather ? 0.3 : 0)) *
      (peakCount >= 3 ? 1 : 0.38) *
      (openingHeat < 0.82 ? 1 : 0.65),

    classic_wave:
      (openingHeat < 0.7 ? 1 : 0.25) *
      (peakCount >= 1 ? 1 : 0.2) *
      (hasBreather ? 1 : 0.45) *
      (peakCount >= 3 ? 0.55 : 1) *
      clamp01(sigma / 0.18) *
      (repetitionScore >= 0.18 ? 1 : 0.5),

    through_composed:
      clamp01((0.35 - repetitionScore) / 0.35) *
      realTransitionClarity *
      (slope > 0.45 && !hasBreather ? 0.45 : 1),
  };

  // 11. Pick winning archetype with optional soft prior + confidence gating
  const archetypes: ArcArchetype[] = [
    'classic_wave',
    'hot_open',
    'plateau',
    'slow_burn',
    'multi_peak',
    'through_composed',
    'gentle_flat',
  ];

  let bestArc: ArcArchetype = 'through_composed';
  let bestBiased = -1;
  for (const arc of archetypes) {
    const biased = scores[arc] + (arc === arcPrior ? C.PRIOR_BONUS : 0);
    if (biased > bestBiased) {
      bestBiased = biased;
      bestArc = arc;
    }
  }

  const bestRaw = scores[bestArc];
  let secondRaw = 0;
  for (const arc of archetypes) {
    if (arc !== bestArc && scores[arc] > secondRaw) {
      secondRaw = scores[arc];
    }
  }

  const rawConfidence = clamp01(
    Math.min(bestRaw, 0.6 * bestRaw + 0.8 * Math.max(0, bestRaw - secondRaw)),
  );

  let finalArc: ArcArchetype;
  let arcStrength: number;
  if (rawConfidence >= C.CONF_GATE) {
    finalArc = bestArc;
    arcStrength = smoothstep(C.CONF_GATE, C.CONF_FULL, rawConfidence);
  } else if (arcPrior) {
    finalArc = arcPrior;
    arcStrength = Math.min(C.PRIOR_LOWCONF_STRENGTH, smoothstep(0.15, C.CONF_FULL, rawConfidence));
  } else {
    finalArc = 'through_composed';
    arcStrength = 0;
  }

  // 12. Continuous intensity lookup I(t)
  const roleAt = (timeMs: number): SectionRole => {
    for (let i = 0; i < sections.length; i++) {
      if (timeMs < sections[i].endMs || i === sections.length - 1) {
        return sections[i].role;
      }
    }
    return 'BODY';
  };

  const intensityAt = (timeMs: number): number => {
    // Linear interpolation between active window centers
    let localVal: number;
    if (timeMs <= active[0].centerMs) {
      localVal = L[0];
    } else if (timeMs >= active[N - 1].centerMs) {
      localVal = L[N - 1];
    } else {
      const fIdx = (timeMs - active[0].centerMs) / C.HOP_MS;
      const lo = Math.max(0, Math.min(N - 2, Math.floor(fIdx)));
      const frac = clamp01(fIdx - lo);
      localVal = L[lo] * (1 - frac) + L[lo + 1] * frac;
    }

    const role = roleAt(timeMs);
    let bias = C.ROLE_BIAS[role] * arcStrength;
    if (finalArc === 'plateau') {
      bias *= C.PLATEAU_BIAS_SCALE;
    }
    let val = clamp01(localVal + bias);
    if (finalArc === 'gentle_flat') {
      val = Math.min(val, C.GENTLE_I_CAP);
    }
    return val;
  };

  return {
    arcType: finalArc,
    arcConfidence: rawConfidence,
    arcStrength,
    openingHeat,
    tailEnergy,
    meanEnergy: meanE,
    activeStartMs,
    activeEndMs,
    sections,
    scores,
    intensityAt,
  };
}

/**
 * Applies difficulty-specific continuous opening policy and ending release on top of base intensity.
 */
export function applyOpeningEnding(
  baseIntensity: number,
  timeMs: number,
  a: StructureAnalysis,
  difficulty: Difficulty,
): number {
  let val = clamp01(baseIntensity);

  // Opening ease-in policy (continuous, heat-driven; EXT gets NO cap on hot openings >= 0.8!)
  const elapsed = timeMs - a.activeStartMs;
  if (elapsed >= 0) {
    let capStart: number | null = null;
    let durMs = 0;

    if (a.openingHeat < 0.5) {
      capStart = 0.22;
      durMs = difficulty === 'BSC' ? 10000 : difficulty === 'ADV' ? 9000 : 8000;
    } else if (a.openingHeat < 0.8) {
      capStart = 0.38;
      durMs = 6000;
    } else {
      // Hot open (>= 0.8): short ease-in for BSC/ADV, full complexity immediately on EXT!
      if (difficulty === 'BSC') {
        capStart = 0.4;
        durMs = 5000;
      } else if (difficulty === 'ADV') {
        capStart = 0.5;
        durMs = 4000;
      }
    }

    if (capStart !== null && elapsed < durMs) {
      const limit = capStart + (1 - capStart) * (elapsed / durMs);
      val = Math.min(val, limit);
    }
  }

  // Ending release only if tail energy actually winds down
  if (a.tailEnergy < 0.7 * a.meanEnergy) {
    const tailStart = a.activeEndMs - 6000;
    if (timeMs > tailStart && timeMs <= a.activeEndMs) {
      const progress = clamp01((timeMs - tailStart) / 6000);
      val *= 1 - 0.4 * progress; // lerp(1, 0.6, progress)
    }
  }

  return clamp01(val);
}

/**
 * Builds a StructureAnalysis directly from a built-in synth track's declared SynthArrangement
 * so its chart intensity & recall follow the exact musical arrangement being synthesized.
 */
export function structureFromArrangement(
  arrangement: SynthArrangement,
  bpm: number,
  arcType: ArcArchetype,
): StructureAnalysis {
  const barMs = (60000 / bpm) * 4;
  const rawSecs = arrangement.sections;
  const totalBars = rawSecs.length > 0 ? rawSecs[rawSecs.length - 1].toBar : 32;

  const mapRole = (r: SynthArrangement['sections'][number]['role']): SectionRole => {
    if (r === 'chorus' || r === 'final') return 'PEAK';
    if (r === 'breakdown') return 'BREATHER';
    if (r === 'outro') return 'RELEASE';
    return 'BODY';
  };

  let peakOcc = 0;
  let verseOcc = 0;
  const sections: StructureSection[] = rawSecs.map((s) => {
    const role = mapRole(s.role);
    let clusterId: number | null = null;
    let occurrence = 1;
    if (role === 'PEAK') {
      clusterId = 0;
      peakOcc++;
      occurrence = peakOcc;
    } else if (s.role === 'verse') {
      clusterId = 1;
      verseOcc++;
      occurrence = verseOcc;
    }
    return {
      startMs: Math.round(s.fromBar * barMs),
      endMs: Math.round(s.toBar * barMs),
      role,
      clusterId,
      occurrence,
      meanIntensity: s.intensity,
    };
  });

  // Bar-weighted top-third mean intensity for openingHeat
  const perBarI: number[] = [];
  for (const s of rawSecs) {
    for (let b = s.fromBar; b < s.toBar; b++) perBarI.push(s.intensity);
  }
  const sortedI = [...perBarI].sort((a, b) => a - b);
  const topStart = Math.floor(sortedI.length * (2 / 3));
  let topSum = 0;
  for (let i = topStart; i < sortedI.length; i++) topSum += sortedI[i];
  const topMean = Math.max(0.05, topSum / Math.max(1, sortedI.length - topStart));
  const meanEnergy = perBarI.reduce((acc, v) => acc + v, 0) / Math.max(1, perBarI.length);
  const openingHeat = (rawSecs[0]?.intensity ?? 0.5) / topMean;
  const tailEnergy = rawSecs[rawSecs.length - 1]?.intensity ?? 0.2;

  const activeStartMs = Math.round((rawSecs[0]?.fromBar ?? 0) * barMs);
  const activeEndMs = Math.round(totalBars * barMs);

  // Smooth intensity across 1-bar transitions at section boundaries
  const intensityAt = (timeMs: number): number => {
    if (rawSecs.length === 0) return 0.5;
    let idx = rawSecs.length - 1;
    for (let i = 0; i < rawSecs.length; i++) {
      if (timeMs < rawSecs[i].toBar * barMs) {
        idx = i;
        break;
      }
    }
    const cur = rawSecs[idx];
    const startMs = cur.fromBar * barMs;
    const endMs = cur.toBar * barMs;
    const halfBlend = barMs * 0.5;

    if (idx > 0 && timeMs - startMs < halfBlend) {
      const prev = rawSecs[idx - 1];
      const frac = 0.5 + ((timeMs - startMs) / halfBlend) * 0.5;
      return clamp01(prev.intensity * (1 - frac) + cur.intensity * frac);
    }
    if (idx < rawSecs.length - 1 && endMs - timeMs < halfBlend) {
      const next = rawSecs[idx + 1];
      const frac = 0.5 + ((endMs - timeMs) / halfBlend) * 0.5;
      return clamp01(next.intensity * (1 - frac) + cur.intensity * frac);
    }
    return clamp01(cur.intensity);
  };

  const scores: Record<ArcArchetype, number> = {
    classic_wave: 0,
    hot_open: 0,
    plateau: 0,
    slow_burn: 0,
    multi_peak: 0,
    through_composed: 0,
    gentle_flat: 0,
  };
  scores[arcType] = 1;

  return {
    arcType,
    arcConfidence: 1,
    arcStrength: 1,
    openingHeat,
    tailEnergy,
    meanEnergy,
    activeStartMs,
    activeEndMs,
    sections,
    scores,
    intensityAt,
  };
}
