import type { Chart, ChartFocusType, Difficulty, Note } from '../types/game';
import type { PreferredQuadFamily } from './bundledTrackCatalog';
import { FOCUS_PROFILES, FOCUS_QUAD_FAMILIES } from './chartFocus';
import {
  BLOOM_SEQUENCE,
  classifyEvent,
  FLOWER_DIAMOND_SEQUENCE,
  isErgonomic,
  LH_2P,
  panelSignature,
  QUADS_BY_FAMILY,
  RH_2P,
  SHAPE_BANKS,
  SLIDE_MOTIFS,
  STAIR_MOTIFS,
  transformPanels,
  type ShapeFamily,
  type TransformId,
} from './patternLibrary';
import { applyOpeningEnding, type StructureAnalysis } from './songStructure';

export type ComplexityTier = 0 | 1 | 2 | 3 | 4;

export interface ChoreoEvent {
  timeMs: number;
  strength: number;
  band: 'low' | 'mid' | 'high';
  isHeavyImpact: boolean;
}

export interface ChoreoContext {
  difficulty: Difficulty;
  bpm: number;
  focus: ChartFocusType;
  seed: number;
  chordBias: number;
  maxChordSize: 3 | 4;
  preferredQuadFamily?: PreferredQuadFamily;
  structure: StructureAnalysis;
}

export interface LoopinessReport {
  maxIdenticalRun: number;
  maxPingPongCycles: number;
  maxChordIdenticalRun: number;
}

export type KeyInHistogram = Record<ShapeFamily | 'single', number> & {
  events: number;
};

const TIER_THRESHOLDS: Record<Difficulty, readonly [number, number, number, number]> = {
  // [T1, T2, T3, T4]
  BSC: [0.6, Infinity, Infinity, Infinity],
  ADV: [0.4, 0.55, 0.72, 0.85],
  EXT: [0.25, 0.4, 0.58, 0.74],
};

const TIER_CHORD_RATE: Record<ComplexityTier, number> = {
  0: 0,
  1: 0.22,
  2: 0.32,
  3: 0.4,
  4: 0.45,
};

const FOCUS_CHORD_MULTIPLIER: Record<ChartFocusType, number> = {
  flower_symmetry: 1.05,
  slide_bloom: 0.82,
  stream_xcross: 0.9,
  chord_anthem: 1.28,
  groove_mixphrase: 1.15,
  vertical_stomp: 1.08,
  vocal_lyrical: 0.42,
};

const FAMILY_MIN_TIER: Record<ShapeFamily, ComplexityTier> = {
  single_stair: 0,
  single_slide: 0,
  sym2p: 1,
  xcross2p: 2,
  vert2p: 2,
  split2p: 2,
  lh2p: 2,
  rh2p: 2,
  mix_phrase: 3,
  triple_2l1r: 3,
  triple_1l2r: 3,
  quad: 4,
};

const CHORD_FAMILIES: readonly Exclude<ShapeFamily, 'single_stair' | 'single_slide'>[] = [
  'sym2p',
  'xcross2p',
  'vert2p',
  'split2p',
  'lh2p',
  'rh2p',
  'mix_phrase',
  'triple_2l1r',
  'triple_1l2r',
  'quad',
];

// Orthogonally adjacent slides (Manhattan distance = 1 between consecutive steps)
const ADJACENT_SLIDES = SLIDE_MOTIFS.filter((m) => {
  for (let i = 1; i < m.length; i++) {
    const r1 = Math.floor(m[i - 1] / 4);
    const c1 = m[i - 1] % 4;
    const r2 = Math.floor(m[i] / 4);
    const c2 = m[i] % 4;
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return false;
  }
  return true;
});

/**
 * Pure threshold lookup mapping intensity I in [0, 1] and difficulty to complexity tier T0..T4.
 */
export function rawTier(I: number, d: Difficulty): ComplexityTier {
  const [t1, t2, t3, t4] = TIER_THRESHOLDS[d];
  if (I >= t4) return 4;
  if (I >= t3) return 3;
  if (I >= t2) return 2;
  if (I >= t1) return 1;
  return 0;
}

/**
 * Stateful tier controller with hysteresis (±0.03) and smooth ramps:
 * - First call initializes directly from I (supports hot-open EXT start!).
 * - Later calls: +1 tier at most every 2 bars (8 beats), -1 tier at most every 1 bar (4 beats).
 */
export class TierController {
  private readonly difficulty: Difficulty;
  private readonly beatMs: number;
  private initialized = false;
  private currentTier: ComplexityTier = 0;
  private lastChangeMs = -Infinity;

  constructor(difficulty: Difficulty, beatMs: number) {
    this.difficulty = difficulty;
    this.beatMs = beatMs;
  }

  next(timeMs: number, I: number): ComplexityTier {
    if (!this.initialized) {
      this.initialized = true;
      this.currentTier = rawTier(I, this.difficulty);
      this.lastChangeMs = timeMs;
      return this.currentTier;
    }

    const thresholds = TIER_THRESHOLDS[this.difficulty];
    const upGap = this.beatMs * 8; // 2 bars
    const downGap = this.beatMs * 4; // 1 bar

    const cur = this.currentTier;
    if (cur < 4 && timeMs - this.lastChangeMs >= upGap) {
      const nextThresh = thresholds[cur as 0 | 1 | 2 | 3];
      if (Number.isFinite(nextThresh) && I >= nextThresh + 0.03) {
        this.currentTier = (cur + 1) as ComplexityTier;
        this.lastChangeMs = timeMs;
        return this.currentTier;
      }
    }

    if (cur > 0 && timeMs - this.lastChangeMs >= downGap) {
      const curThresh = thresholds[(cur - 1) as 0 | 1 | 2 | 3];
      if (I < curThresh - 0.03) {
        this.currentTier = (cur - 1) as ComplexityTier;
        this.lastChangeMs = timeMs;
        return this.currentTier;
      }
    }

    return this.currentTier;
  }
}

/**
 * Rolling 8-event anti-repetition guard:
 * - Rejects back-to-back identical chords.
 * - Rejects 3 identical singles in a row.
 * - Rejects A -> B -> A -> B ping-pong cycles.
 * On rejection, rotates through hand-safe symmetries, then alternate shapes in the same bank.
 */
export class LoopGuard {
  private readonly history: string[] = [];

  wouldReject(panels: readonly number[]): boolean {
    const sig = panelSignature(panels);
    const len = this.history.length;
    if (len === 0) return false;

    const last1 = this.history[len - 1];
    const isChord = panels.length >= 2;
    if (isChord && sig === last1) return true;
    if (!isChord && len >= 2 && sig === last1 && sig === this.history[len - 2]) return true;

    // Block A, B, A -> B (prevents any A,B,A,B ping-pong cycle!)
    if (len >= 3) {
      const last2 = this.history[len - 2];
      const last3 = this.history[len - 3];
      if (last3 === last1 && sig === last2 && last1 !== last2) {
        return true;
      }
    }
    return false;
  }

  accept(
    candidate: readonly number[],
    bank?: readonly (readonly number[])[],
    fallbackStartPanel = 0,
  ): number[] {
    const clean = Array.from(new Set(candidate)).sort((a, b) => a - b);

    if (isErgonomic(clean) && !this.wouldReject(clean)) {
      this.push(clean);
      return clean;
    }

    // 1. Try hand-safe 4x4 symmetry transforms
    const transforms: TransformId[] = ['flipH', 'flipV', 'rot180'];
    const baseSig = panelSignature(clean);
    for (const tr of transforms) {
      const alt = transformPanels(clean, tr).sort((a, b) => a - b);
      if (panelSignature(alt) !== baseSig && isErgonomic(alt) && !this.wouldReject(alt)) {
        this.push(alt);
        return alt;
      }
    }

    // 2. Try other shapes in the same family bank (with transforms)
    if (bank && bank.length > 0) {
      for (const shape of bank) {
        for (const tr of ['identity', 'flipH', 'flipV', 'rot180'] as const) {
          const alt = transformPanels(shape, tr).sort((a, b) => a - b);
          if (isErgonomic(alt) && !this.wouldReject(alt)) {
            this.push(alt);
            return alt;
          }
        }
      }
    }

    // 3. Fallback: pick a fresh neighboring single panel
    for (let offset = 1; offset <= 16; offset++) {
      const p = (fallbackStartPanel + offset) % 16;
      if (!this.wouldReject([p])) {
        this.push([p]);
        return [p];
      }
    }

    this.push(clean);
    return clean;
  }

  private push(panels: readonly number[]): void {
    this.history.push(panelSignature(panels));
    if (this.history.length > 8) {
      this.history.shift();
    }
  }
}

function createPrng(seed: number) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function composeTransform(a: TransformId, b: TransformId): TransformId {
  if (a === 'identity') return b;
  if (b === 'identity') return a;
  if (a === b) return 'identity';
  if ((a === 'flipH' && b === 'flipV') || (a === 'flipV' && b === 'flipH')) return 'rot180';
  if ((a === 'flipH' && b === 'rot180') || (a === 'rot180' && b === 'flipH')) return 'flipV';
  return 'flipH';
}

function weightedPick<T>(items: readonly { item: T; weight: number }[], draw: number): T {
  let total = 0;
  for (const entry of items) total += Math.max(0, entry.weight);
  if (total <= 0) return items[0].item;
  let target = draw * total;
  for (const entry of items) {
    target -= Math.max(0, entry.weight);
    if (target <= 0) return entry.item;
  }
  return items[items.length - 1].item;
}

function buildQuadPool(focus: ChartFocusType, preferred?: PreferredQuadFamily): (readonly number[])[] {
  const families: PreferredQuadFamily[] = [];
  if (preferred) families.push(preferred);
  for (const f of FOCUS_QUAD_FAMILIES[focus]) {
    if (!families.includes(f)) families.push(f);
  }
  const pool: (readonly number[])[] = [];
  const seen = new Set<string>();
  for (const f of families) {
    for (const q of QUADS_BY_FAMILY[f]) {
      const sig = panelSignature(q);
      if (!seen.has(sig)) {
        seen.add(sig);
        pool.push(q);
      }
    }
  }
  return pool;
}

/**
 * Shared v4 Konami jubeat Choreographer used by both onset-analyzed custom songs
 * and arrangement-driven built-in tracks.
 */
export function choreograph(events: readonly ChoreoEvent[], ctx: ChoreoContext): Note[] {
  if (events.length === 0) return [];

  const { difficulty, bpm, focus, seed, chordBias, maxChordSize, preferredQuadFamily, structure } =
    ctx;
  const beatMs = 60000 / Math.max(40, bpm);
  const miniPhraseMs = beatMs * 8; // 2-bar mini-phrases
  const rand = createPrng(seed);
  const tierCtrl = new TierController(difficulty, beatMs);
  const loopGuard = new LoopGuard();

  const focusWeights = FOCUS_PROFILES[focus];
  const quadPool = buildQuadPool(focus, preferredQuadFamily);
  const gentleMode = structure.arcType === 'gentle_flat';

  const chordShareCap = gentleMode
    ? 0.13
    : difficulty === 'BSC'
      ? 0.12
      : difficulty === 'ADV'
        ? 0.42
        : 0.58;
  const minChordGapMs =
    difficulty === 'BSC'
      ? Math.max(260, 0.85 * beatMs)
      : difficulty === 'ADV'
        ? Math.max(155, 0.42 * beatMs)
        : Math.max(120, 0.3 * beatMs);

  // Motif memory: per recurring section cluster, store mini-phrase draws & transforms for section recall
  interface MiniPhrasePlan {
    draws: number[];
    transform: TransformId;
    mixAnchorLeft: boolean;
    slideMotifIdx: number;
    stairMotifIdx: number;
    mixModeActive: boolean;
  }

  const clusterMemory = new Map<number, Map<number, MiniPhrasePlan>>();
  const sectionBaseA = new Map<number, MiniPhrasePlan>();

  const makeFreshDraws = (): number[] => {
    const arr: number[] = [];
    for (let k = 0; k < 16; k++) arr.push(rand());
    return arr;
  };

  const findSectionIdx = (timeMs: number): number => {
    for (let i = 0; i < structure.sections.length; i++) {
      if (timeMs < structure.sections[i].endMs || i === structure.sections.length - 1) {
        return i;
      }
    }
    return 0;
  };

  const getMiniPhrasePlan = (
    secIdx: number,
    relMini: number,
    tier: ComplexityTier,
    isLastMiniOfSection: boolean,
  ): MiniPhrasePlan => {
    const sec = structure.sections[secIdx];
    const cacheKey = secIdx * 1000 + relMini;
    const existingForSection = sectionPlans.get(cacheKey);
    if (existingForSection) return existingForSection;

    // 1. Section recall for recurring clusters (occurrence >= 2)
    if (sec && sec.clusterId !== null && sec.occurrence >= 2) {
      const storedCluster = clusterMemory.get(sec.clusterId);
      if (storedCluster && storedCluster.size > 0) {
        const recalled =
          storedCluster.get(relMini) ??
          storedCluster.get(relMini % storedCluster.size) ??
          Array.from(storedCluster.values())[0];

        const baseT: TransformId = sec.occurrence % 2 === 0 ? 'flipH' : 'flipV';
        const extExtra: TransformId =
          difficulty === 'EXT' && relMini % 2 === 1 ? 'rot180' : 'identity';
        const combinedT = composeTransform(recalled.transform, composeTransform(baseT, extExtra));
        const draws = [...recalled.draws];

        // Late pattern-break on EXT in the final mini-phrase of a recurring section
        if (difficulty === 'EXT' && isLastMiniOfSection) {
          draws[draws.length - 2] = rand();
          draws[draws.length - 1] = rand();
        }

        const plan: MiniPhrasePlan = {
          draws,
          transform: combinedT,
          mixAnchorLeft: !recalled.mixAnchorLeft,
          slideMotifIdx: (recalled.slideMotifIdx + sec.occurrence) % ADJACENT_SLIDES.length,
          stairMotifIdx: (recalled.stairMotifIdx + sec.occurrence) % STAIR_MOTIFS.length,
          mixModeActive: recalled.mixModeActive && tier >= 3,
        };
        sectionPlans.set(cacheKey, plan);
        return plan;
      }
    }

    // 2. Motif development inside section: A (0) -> A' (1) -> B (2) -> C (3)
    const slot = relMini % 4;
    const cycle = Math.floor(relMini / 4);
    let plan: MiniPhrasePlan;

    if (slot === 0) {
      const draws = makeFreshDraws();
      const mixProb =
        tier >= 3 && !gentleMode
          ? (focusWeights.mix_phrase / 14) * (difficulty === 'EXT' ? 0.55 : 0.25)
          : 0;
      plan = {
        draws,
        transform: 'identity',
        mixAnchorLeft: (secIdx + relMini) % 2 === 0,
        slideMotifIdx: Math.floor(rand() * ADJACENT_SLIDES.length),
        stairMotifIdx: Math.floor(rand() * STAIR_MOTIFS.length),
        mixModeActive: rand() < mixProb,
      };
      sectionBaseA.set(secIdx * 100 + cycle, plan);
    } else if (slot === 1) {
      const base = sectionBaseA.get(secIdx * 100 + cycle);
      const draws = base ? [...base.draws] : makeFreshDraws();
      plan = {
        draws,
        transform: cycle % 2 === 0 ? 'flipH' : 'flipV',
        mixAnchorLeft: base ? !base.mixAnchorLeft : relMini % 2 === 0,
        slideMotifIdx: base
          ? (base.slideMotifIdx + 1) % ADJACENT_SLIDES.length
          : Math.floor(rand() * ADJACENT_SLIDES.length),
        stairMotifIdx: base
          ? (base.stairMotifIdx + 1) % STAIR_MOTIFS.length
          : Math.floor(rand() * STAIR_MOTIFS.length),
        mixModeActive: base ? base.mixModeActive && tier >= 3 : false,
      };
    } else if (slot === 2) {
      const base = sectionBaseA.get(secIdx * 100 + cycle);
      const baseDraws = base ? base.draws : makeFreshDraws();
      const rotated = [...baseDraws.slice(3), ...baseDraws.slice(0, 3)];
      plan = {
        draws: rotated,
        transform: 'identity',
        mixAnchorLeft: (secIdx + relMini) % 2 === 0,
        slideMotifIdx: Math.floor(rand() * ADJACENT_SLIDES.length),
        stairMotifIdx: Math.floor(rand() * STAIR_MOTIFS.length),
        mixModeActive: tier >= 3 && !gentleMode && focus === 'groove_mixphrase' && rand() < 0.55,
      };
    } else {
      plan = {
        draws: makeFreshDraws(),
        transform: 'rot180',
        mixAnchorLeft: (secIdx + relMini) % 2 === 1,
        slideMotifIdx: Math.floor(rand() * ADJACENT_SLIDES.length),
        stairMotifIdx: Math.floor(rand() * STAIR_MOTIFS.length),
        mixModeActive: false,
      };
    }

    sectionPlans.set(cacheKey, plan);
    if (sec && sec.clusterId !== null && sec.occurrence === 1) {
      const cmap = clusterMemory.get(sec.clusterId) ?? new Map<number, MiniPhrasePlan>();
      cmap.set(relMini, plan);
      clusterMemory.set(sec.clusterId, cmap);
    }
    return plan;
  };

  const sectionPlans = new Map<number, MiniPhrasePlan>();
  const recentChordFlags: boolean[] = [];
  let advT4Used = 0;
  let lastChordTimeMs = -9999;
  let lastPanels = new Set<number>();
  let lastEventTimeMs = -9999;
  let lastSlideStep = 0;
  let lastStairStep = 0;
  let mixWalkIdx = 0;
  let flowerCursor = 0;
  let bloomCursor = 0;
  let quadCursor = 0;
  let currentMiniKey = -1;
  let eventIdxInMini = 0;

  const notes: Note[] = [];
  let nextId = 1;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const isFinalEvent = i === events.length - 1;
    const baseI = structure.intensityAt(ev.timeMs);
    const effI = applyOpeningEnding(baseI, ev.timeMs, structure, difficulty);
    let tier = tierCtrl.next(ev.timeMs, effI);

    if (difficulty === 'ADV' && tier === 4 && advT4Used >= 2) {
      tier = 3;
    }

    // 2. Finale chord rule (not suppressed by ending release!)
    if (isFinalEvent && events.length >= 6) {
      let finalePanels: readonly number[];
      if (gentleMode) {
        finalePanels = difficulty === 'EXT' ? [5, 6, 10] : [5, 6];
      } else if (difficulty === 'BSC') {
        finalePanels = [5, 6];
      } else if (difficulty === 'ADV') {
        finalePanels = maxChordSize >= 4 ? [5, 6, 9, 10] : [1, 5, 6];
      } else {
        finalePanels = maxChordSize >= 4 ? quadPool[0] : [5, 6, 10];
      }
      const uniqueFinale = Array.from(new Set(finalePanels)).sort((a, b) => a - b);
      for (const p of uniqueFinale) {
        notes.push({ id: nextId++, timeMs: ev.timeMs, panel: p });
      }
      break;
    }

    // Locate current section & 2-bar mini-phrase plan
    const secIdx = findSectionIdx(ev.timeMs);
    const sec = structure.sections[secIdx];
    const relMini = sec ? Math.floor(Math.max(0, ev.timeMs - sec.startMs) / miniPhraseMs) : 0;
    const secMiniTotal = sec ? Math.max(1, Math.ceil((sec.endMs - sec.startMs) / miniPhraseMs)) : 1;
    const isLastMiniOfSection = relMini >= secMiniTotal - 1;

    const miniKey = secIdx * 1000 + relMini;
    if (miniKey !== currentMiniKey) {
      currentMiniKey = miniKey;
      eventIdxInMini = 0;
    }
    const plan = getMiniPhrasePlan(secIdx, relMini, tier, isLastMiniOfSection);
    const drawA = plan.draws[eventIdxInMini % plan.draws.length];
    const drawB = plan.draws[(eventIdxInMini * 3 + 5) % plan.draws.length];
    const drawC = plan.draws[(eventIdxInMini * 7 + 11) % plan.draws.length];
    eventIdxInMini++;

    // Detect flowing melodic run (3+ consecutive mid-band onsets within 1.1 beats)
    const inMelodicRun =
      i >= 2 &&
      ev.band === 'mid' &&
      events[i - 1].band === 'mid' &&
      events[i - 2].band === 'mid' &&
      ev.timeMs - events[i - 1].timeMs <= beatMs * 1.1 &&
      events[i - 1].timeMs - events[i - 2].timeMs <= beatMs * 1.1;

    // 3. Decide chord vs single
    const recentChordCount = recentChordFlags.filter(Boolean).length;
    const recentChordRatio =
      recentChordFlags.length >= 6 ? recentChordCount / recentChordFlags.length : 0;

    const chordGapOk = ev.timeMs - lastChordTimeMs >= minChordGapMs;
    const gentleChordScale = gentleMode ? 0.42 : 1.0;
    const focusScale = FOCUS_CHORD_MULTIPLIER[focus];
    const pChord = Math.max(
      0,
      Math.min(
        0.9,
        chordBias *
          focusScale *
          gentleChordScale *
          TIER_CHORD_RATE[tier] *
          (ev.isHeavyImpact ? 1.8 : 1.0) *
          (inMelodicRun ? 0.4 : 1.0),
      ),
    );

    let wantChord =
      tier >= 1 && chordGapOk && recentChordRatio < chordShareCap && drawA < pChord;

    // Handle active Mixed Phrase (混フレ) 2-bar mode when tier >= 3
    let rawCandidate: number[] | null = null;
    let candidateBank: readonly (readonly number[])[] | undefined;

    if (plan.mixModeActive && tier >= 3) {
      const anchorBeat =
        chordGapOk &&
        recentChordRatio < chordShareCap &&
        (ev.band === 'low' || ev.band === 'high' || eventIdxInMini % 2 === 1);

      if (anchorBeat) {
        const bank = plan.mixAnchorLeft ? LH_2P : RH_2P;
        const idx = Math.floor(drawC * bank.length);
        rawCandidate = transformPanels(bank[idx], plan.transform);
        candidateBank = bank;
        wantChord = true;
      } else {
        // Opposite hand walks smoothly along its own columns
        const rightWalk = [2, 6, 10, 14, 10, 6];
        const leftWalk = [1, 5, 9, 13, 9, 5];
        const walk = plan.mixAnchorLeft ? rightWalk : leftWalk;
        const panel = walk[mixWalkIdx % walk.length];
        mixWalkIdx++;
        rawCandidate = transformPanels([panel], plan.transform);
        wantChord = false;
      }
    }

    // 4. Standard weighted family selection when not handled by mix_phrase mode
    if (!rawCandidate) {
      if (wantChord) {
        const eligible = CHORD_FAMILIES.filter((fam) => {
          if (FAMILY_MIN_TIER[fam] > tier) return false;
          if (fam === 'mix_phrase') return false; // handled via 2-bar mini-phrase mode
          if (fam === 'quad' && (maxChordSize < 4 || gentleMode)) return false;
          return true;
        });

        const weighted = eligible.map((fam) => {
          let w = focusWeights[fam];
          if (ev.band === 'high' && (fam === 'xcross2p' || fam === 'lh2p' || fam === 'rh2p')) {
            w *= 2.0;
          }
          if (ev.band === 'low') {
            w *= 1.5;
          }
          if (ev.isHeavyImpact && (fam === 'triple_2l1r' || fam === 'triple_1l2r' || fam === 'quad')) {
            w *= 2.0;
          }
          return { item: fam, weight: w };
        });

        const chosenFam = weightedPick(weighted, drawB);

        if (chosenFam === 'quad') {
          const baseQ = quadPool[quadCursor % quadPool.length];
          quadCursor++;
          rawCandidate = transformPanels(baseQ, plan.transform);
          candidateBank = quadPool;
          if (difficulty === 'ADV') advT4Used++;
        } else if (chosenFam === 'sym2p' && focus === 'flower_symmetry' && drawC < 0.45 && tier >= 2) {
          // Signature rotating flower-diamond 2P sequence
          const baseF = FLOWER_DIAMOND_SEQUENCE[flowerCursor % FLOWER_DIAMOND_SEQUENCE.length];
          flowerCursor++;
          rawCandidate = transformPanels(baseF, plan.transform);
          candidateBank = SHAPE_BANKS.sym2p;
        } else if (chosenFam === 'sym2p' && focus === 'slide_bloom' && drawC < 0.55 && tier >= 2) {
          // Signature multi-quadrant expanding firework bloom sequence (all 4 quadrants, never [5,6]<->[4,7]!)
          const baseB = BLOOM_SEQUENCE[bloomCursor % BLOOM_SEQUENCE.length];
          bloomCursor++;
          rawCandidate = transformPanels(baseB, plan.transform);
          candidateBank = BLOOM_SEQUENCE;
        } else {
          const bank = SHAPE_BANKS[chosenFam as keyof typeof SHAPE_BANKS];
          const shapeIdx = Math.floor(drawC * bank.length);
          rawCandidate = transformPanels(bank[shapeIdx], plan.transform);
          candidateBank = bank;
        }
      } else {
        // Single note: choose adjacent slide vs stair/cascade by focus weights
        const slideWeight = focusWeights.single_slide * (inMelodicRun ? 3.0 : 1.0);
        const stairWeight = focusWeights.single_stair;
        const pickSlide = drawB < slideWeight / (slideWeight + stairWeight);

        if (pickSlide) {
          const motif = ADJACENT_SLIDES[plan.slideMotifIdx % ADJACENT_SLIDES.length];
          const p = motif[lastSlideStep % motif.length];
          lastSlideStep++;
          rawCandidate = transformPanels([p], plan.transform);
        } else {
          const motif = STAIR_MOTIFS[plan.stairMotifIdx % STAIR_MOTIFS.length];
          const p = motif[lastStairStep % motif.length];
          lastStairStep++;
          rawCandidate = transformPanels([p], plan.transform);
        }
      }
    }

    // 5. Pass through LoopGuard (enforces zero back-to-back chord repeats & zero A-B-A-B ping-pong!)
    let finalPanels = loopGuard.accept(
      rawCandidate,
      candidateBank,
      rawCandidate[0] ?? (i % 16),
    );

    // 6. Prevent awkward rapid identical panel repeat (< 175ms)
    const gapFromPrev = ev.timeMs - lastEventTimeMs;
    if (gapFromPrev < 175 && finalPanels.length === 1 && lastPanels.has(finalPanels[0])) {
      const p = finalPanels[0];
      const row = Math.floor(p / 4);
      const col = p % 4;
      const alt = row * 4 + ((col + 1) % 4);
      if (!loopGuard.wouldReject([alt])) {
        finalPanels = [alt];
      }
    }

    for (const panel of finalPanels) {
      notes.push({ id: nextId++, timeMs: ev.timeMs, panel });
    }

    const emittedChord = finalPanels.length >= 2;
    if (emittedChord) lastChordTimeMs = ev.timeMs;
    recentChordFlags.push(emittedChord);
    if (recentChordFlags.length > 16) recentChordFlags.shift();

    lastPanels = new Set(finalPanels);
    lastEventTimeMs = ev.timeMs;
  }

  notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);
  return notes;
}

/**
 * Measures loopiness metrics on any finished chart:
 * - maxIdenticalRun: longest consecutive run of identical event signatures
 * - maxChordIdenticalRun: longest consecutive run of identical chord signatures
 * - maxPingPongCycles: longest A, B, A, B... alternation in full 2-step cycles
 */
export function measureLoopiness(chart: Chart): LoopinessReport {
  const byTime = new Map<number, number[]>();
  for (const n of chart.notes) {
    const arr = byTime.get(n.timeMs) ?? [];
    arr.push(n.panel);
    byTime.set(n.timeMs, arr);
  }
  const times = Array.from(byTime.keys()).sort((a, b) => a - b);
  const sigs = times.map((t) => panelSignature(byTime.get(t)!));
  const isChords = times.map((t) => byTime.get(t)!.length >= 2);

  let maxIdenticalRun = 0;
  let curIdentical = 0;
  let maxChordIdenticalRun = 0;
  let curChordIdentical = 0;

  for (let i = 0; i < sigs.length; i++) {
    if (i > 0 && sigs[i] === sigs[i - 1]) {
      curIdentical++;
    } else {
      curIdentical = 1;
    }
    if (curIdentical > maxIdenticalRun) maxIdenticalRun = curIdentical;

    if (isChords[i]) {
      if (i > 0 && isChords[i - 1] && sigs[i] === sigs[i - 1]) {
        curChordIdentical++;
      } else {
        curChordIdentical = 1;
      }
      if (curChordIdentical > maxChordIdenticalRun) maxChordIdenticalRun = curChordIdentical;
    } else {
      curChordIdentical = 0;
    }
  }

  let maxPingPongCycles = 0;
  for (let i = 0; i + 1 < sigs.length; i++) {
    const a = sigs[i];
    const b = sigs[i + 1];
    if (a === b) continue;
    let len = 2;
    while (i + len < sigs.length && sigs[i + len] === (len % 2 === 0 ? a : b)) {
      len++;
    }
    const cycles = Math.floor(len / 2);
    if (cycles > maxPingPongCycles) maxPingPongCycles = cycles;
  }

  return { maxIdenticalRun, maxPingPongCycles, maxChordIdenticalRun };
}

/**
 * Computes a complete Konami jubeat key-in histogram for a finished chart,
 * distinguishing orthogonal single slides (Manhattan distance 1) from stairs/leaps
 * and every 2P/3P/4P chord family.
 */
export function analyzeChartKeyIns(chart: Chart): KeyInHistogram {
  const counts: KeyInHistogram = {
    events: 0,
    single: 0,
    single_stair: 0,
    single_slide: 0,
    sym2p: 0,
    xcross2p: 0,
    vert2p: 0,
    split2p: 0,
    lh2p: 0,
    rh2p: 0,
    mix_phrase: 0,
    triple_2l1r: 0,
    triple_1l2r: 0,
    quad: 0,
  };

  const byTime = new Map<number, number[]>();
  for (const n of chart.notes) {
    const arr = byTime.get(n.timeMs) ?? [];
    arr.push(n.panel);
    byTime.set(n.timeMs, arr);
  }
  const times = Array.from(byTime.keys()).sort((a, b) => a - b);
  let prevSinglePanel: number | null = null;

  for (const t of times) {
    const panels = byTime.get(t)!;
    counts.events++;
    const cls = classifyEvent(panels);
    if (cls === 'single') {
      counts.single++;
      const p = panels[0];
      if (prevSinglePanel !== null) {
        const r1 = Math.floor(prevSinglePanel / 4);
        const c1 = prevSinglePanel % 4;
        const r2 = Math.floor(p / 4);
        const c2 = p % 4;
        const manhattan = Math.abs(r1 - r2) + Math.abs(c1 - c2);
        if (manhattan === 1) {
          counts.single_slide++;
        } else {
          counts.single_stair++;
        }
      } else {
        counts.single_stair++;
      }
      prevSinglePanel = p;
    } else if (cls !== 'other') {
      counts[cls]++;
      prevSinglePanel = null;
    }
  }

  return counts;
}
