import type { EntryTeachingMethod, Note } from '../types/game';
import { LoopGuard, type ChoreoEvent } from './choreographer';
import {
  LH_2P,
  QUADS_BY_FAMILY,
  RH_2P,
  SLIDE_MOTIFS,
  STAIR_MOTIFS,
  SYM_2P,
  TRIPLE_1L2R,
  TRIPLE_2L1R,
  VERT_2P,
  XCROSS_2P,
  transformPanels,
  type TransformId,
} from './patternLibrary';

export interface EntryChoreoOptions {
  method: EntryTeachingMethod;
  bpm: number;
  seed: number;
}

const CENTER_BOX_RING: readonly number[] = [5, 6, 10, 9];
const INNER_EXPANDED_RING: readonly number[] = [5, 6, 10, 9, 1, 2, 7, 11, 14, 13, 8, 4];

const ORTHOGONAL_SLIDES = SLIDE_MOTIFS.filter((m) => {
  for (let i = 1; i < m.length; i++) {
    const r1 = Math.floor(m[i - 1] / 4);
    const c1 = m[i - 1] % 4;
    const r2 = Math.floor(m[i] / 4);
    const c2 = m[i] % 4;
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return false;
  }
  return true;
});

function createPrng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * Invisible Step-by-Step Entry (BSC) Chart Choreographer.
 *
 * Teaches one distinct physical 4x4 rhythm-game technique per starter song purely through
 * gameplay feel (no classroom labels or tutorial banners), while guaranteeing 100% two-hand
 * iPad ergonomics, anti-loop variety (LoopGuard), and deterministic seeded phrasing.
 */
export function choreographEntryMethod(
  events: readonly ChoreoEvent[],
  options: EntryChoreoOptions,
): Note[] {
  if (events.length === 0) return [];

  const { method, bpm, seed } = options;
  const beatMs = 60000 / Math.max(40, bpm);
  const rand = createPrng(seed);
  const guard = new LoopGuard();
  const notes: Note[] = [];
  let nextId = 1;

  const totalSpanMs = Math.max(1, events[events.length - 1].timeMs - events[0].timeMs);
  const firstMs = events[0].timeMs;

  let slideMotifIdx = Math.floor(rand() * ORTHOGONAL_SLIDES.length);
  let slideCursor = 0;
  let stairMotifIdx = Math.floor(rand() * STAIR_MOTIFS.length);
  let stairCursor = 0;
  let handTurnLeft = true;
  let chordCursor = 0;
  let lastChordMs = -9999;

  const phraseTransforms: readonly TransformId[] = ['identity', 'flipH', 'flipV', 'rot180'];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const progress = (ev.timeMs - firstMs) / totalSpanMs;
    const isFinale = i === events.length - 1;
    const phraseNum = Math.floor((ev.timeMs - firstMs) / (beatMs * 16));
    const tr = phraseTransforms[phraseNum % phraseTransforms.length];

    let candidate: number[];
    let bank: readonly (readonly number[])[] | undefined;

    if (method === 'center_timing') {
      // Stage 1 (LV.01): 100% spacious singles.
      // First 40% stays strictly inside center 4 panels [5,6,9,10] to teach Shutter timing lock;
      // remaining 60% gently expands across the inner frame without ever introducing chords.
      if (progress < 0.4) {
        const panel = CENTER_BOX_RING[i % CENTER_BOX_RING.length];
        candidate = [panel];
      } else {
        const panel = INNER_EXPANDED_RING[i % INNER_EXPANDED_RING.length];
        candidate = [panel];
      }
    } else if (method === 'orthogonal_slides') {
      // Stage 2 (LV.02): Continuous adjacent Manhattan-1 finger glides across rows, columns & Z-paths.
      // Keep the same long snake/perimeter slide motif across phrases so >= 80% of steps are Manhattan-1!
      const motif = ORTHOGONAL_SLIDES[slideMotifIdx % ORTHOGONAL_SLIDES.length];
      const panel = motif[slideCursor % motif.length];
      slideCursor++;
      if (slideCursor >= motif.length) {
        slideCursor = 0;
        slideMotifIdx = (slideMotifIdx + 1) % ORTHOGONAL_SLIDES.length;
      }
      candidate = [panel];
    } else if (method === 'mirror_pairs') {
      // Stage 3 (LV.03): Calm single-note opening (first 20%), then symmetric 2-hand mirror pairs
      // on strong downbeats so players naturally internalize simultaneous two-hand taps.
      const chordGapOk = ev.timeMs - lastChordMs >= beatMs * 1.4;
      const wantPair =
        isFinale || (progress >= 0.2 && chordGapOk && (ev.isHeavyImpact || i % 4 === 0));
      if (wantPair) {
        const shape = SYM_2P[chordCursor % SYM_2P.length];
        chordCursor++;
        candidate = transformPanels(shape, tr);
        bank = SYM_2P;
      } else {
        const panel = INNER_EXPANDED_RING[i % INNER_EXPANDED_RING.length];
        candidate = [panel];
      }
    } else if (method === 'alternating_hands') {
      // Stage 4 (LV.04): Left-hand 2P (LH2P) answered by Right-hand 2P (RH2P) with smooth single transitions.
      const chordGapOk = ev.timeMs - lastChordMs >= beatMs * 1.3;
      const wantHandPair =
        isFinale || (progress >= 0.16 && chordGapOk && (ev.isHeavyImpact || i % 4 === 0));
      if (wantHandPair) {
        const handBank = handTurnLeft ? LH_2P : RH_2P;
        const shape = handBank[chordCursor % handBank.length];
        handTurnLeft = !handTurnLeft;
        chordCursor++;
        candidate = [...shape];
        bank = handBank;
      } else {
        const leftSingles = [0, 1, 5, 4, 8, 9, 13, 12];
        const rightSingles = [3, 2, 6, 7, 11, 10, 14, 15];
        const pool = handTurnLeft ? leftSingles : rightSingles;
        candidate = [pool[i % pool.length]];
      }
    } else if (method === 'vertical_diagonal') {
      // Stage 5 (LV.05): Vertical same-column stomps (VERT_2P) + diagonal leaping stairs (Manhattan >= 2).
      const chordGapOk = ev.timeMs - lastChordMs >= beatMs * 1.25;
      const wantVert =
        isFinale || (progress >= 0.12 && chordGapOk && (ev.isHeavyImpact || i % 4 === 0));
      if (wantVert) {
        const shape = VERT_2P[chordCursor % VERT_2P.length];
        chordCursor++;
        candidate = transformPanels(shape, tr);
        bank = VERT_2P;
      } else {
        const motif = STAIR_MOTIFS[stairMotifIdx % STAIR_MOTIFS.length];
        const panel = motif[stairCursor % motif.length];
        stairCursor++;
        if (stairCursor >= motif.length) {
          stairCursor = 0;
          stairMotifIdx = (stairMotifIdx + 1) % STAIR_MOTIFS.length;
        }
        candidate = transformPanels([panel], tr);
      }
    } else if (method === 'xcross_groove') {
      // Stage 6 (LV.05): Opposite-corner X-crosses (XCROSS_2P) + energetic diagonal/stair groove.
      const chordGapOk = ev.timeMs - lastChordMs >= beatMs * 1.2;
      const wantXCross =
        isFinale || (progress >= 0.12 && chordGapOk && (ev.isHeavyImpact || i % 4 === 0));
      if (wantXCross) {
        const shape = XCROSS_2P[chordCursor % XCROSS_2P.length];
        chordCursor++;
        candidate = transformPanels(shape, tr);
        bank = XCROSS_2P;
      } else {
        const motif = STAIR_MOTIFS[stairMotifIdx % STAIR_MOTIFS.length];
        const panel = motif[stairCursor % motif.length];
        stairCursor++;
        if (stairCursor >= motif.length) {
          stairCursor = 0;
          stairMotifIdx = (stairMotifIdx + 1) % STAIR_MOTIFS.length;
        }
        candidate = transformPanels([panel], tr);
      }
    } else {
      // Stage 7 (LV.06, triples_quads_flow): Combines slides, mirror/X-cross 2P,
      // ergonomic 3P triples on chorus climaxes, and a rewarding 4P quad finale!
      const chordGapOk = ev.timeMs - lastChordMs >= beatMs * 1.15;
      if (isFinale) {
        candidate = [...QUADS_BY_FAMILY.center_square[0]];
        bank = QUADS_BY_FAMILY.center_square;
      } else if (progress >= 0.55 && chordGapOk && ev.isHeavyImpact && chordCursor % 3 === 2) {
        const tBank = chordCursor % 2 === 0 ? TRIPLE_2L1R : TRIPLE_1L2R;
        const shape = tBank[chordCursor % tBank.length];
        chordCursor++;
        candidate = transformPanels(shape, tr);
        bank = tBank;
      } else if (progress >= 0.15 && chordGapOk && (ev.isHeavyImpact || i % 4 === 0)) {
        const cBank = chordCursor % 2 === 0 ? SYM_2P : XCROSS_2P;
        const shape = cBank[chordCursor % cBank.length];
        chordCursor++;
        candidate = transformPanels(shape, tr);
        bank = cBank;
      } else {
        const motif = ORTHOGONAL_SLIDES[slideMotifIdx % ORTHOGONAL_SLIDES.length];
        const panel = motif[slideCursor % motif.length];
        slideCursor++;
        if (slideCursor >= motif.length) {
          slideCursor = 0;
          slideMotifIdx = (slideMotifIdx + 1) % ORTHOGONAL_SLIDES.length;
        }
        candidate = [panel];
      }
    }

    const accepted = guard.accept(candidate, bank, candidate[0] ?? (i % 16));
    if (accepted.length >= 2) {
      lastChordMs = ev.timeMs;
    }
    for (const p of accepted) {
      notes.push({ id: nextId++, timeMs: ev.timeMs, panel: p });
    }
  }

  notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);
  return notes;
}
