import type { ChartFocusType } from '../types/game';
import type { PreferredQuadFamily } from './bundledTrackCatalog';
import type { ShapeFamily } from './patternLibrary';

export type FocusWeights = Record<ShapeFamily, number>;

/**
 * Relative pattern-family weights for each of the 7 Konami jubeat Focus Archetypes.
 * Higher weight = stronger specialization in that physical hand mechanic.
 */
export const FOCUS_PROFILES: Record<ChartFocusType, FocusWeights> = {
  flower_symmetry: {
    single_stair: 5,
    single_slide: 2,
    sym2p: 9,
    xcross2p: 4,
    vert2p: 2,
    split2p: 3,
    lh2p: 2,
    rh2p: 2,
    mix_phrase: 3,
    triple_2l1r: 6,
    triple_1l2r: 6,
    quad: 6,
  },
  slide_bloom: {
    single_stair: 2,
    single_slide: 10,
    sym2p: 5,
    xcross2p: 2,
    vert2p: 2,
    split2p: 2,
    lh2p: 3,
    rh2p: 3,
    mix_phrase: 2,
    triple_2l1r: 3,
    triple_1l2r: 3,
    quad: 5,
  },
  stream_xcross: {
    single_stair: 5,
    single_slide: 8,
    sym2p: 3,
    xcross2p: 9,
    vert2p: 2,
    split2p: 4,
    lh2p: 3,
    rh2p: 3,
    mix_phrase: 3,
    triple_2l1r: 3,
    triple_1l2r: 3,
    quad: 4,
  },
  chord_anthem: {
    single_stair: 3,
    single_slide: 2,
    sym2p: 7,
    xcross2p: 2,
    vert2p: 2,
    split2p: 3,
    lh2p: 2,
    rh2p: 2,
    mix_phrase: 1,
    triple_2l1r: 10,
    triple_1l2r: 10,
    quad: 9,
  },
  groove_mixphrase: {
    single_stair: 4,
    single_slide: 3,
    sym2p: 4,
    xcross2p: 3,
    vert2p: 2,
    split2p: 3,
    lh2p: 6,
    rh2p: 6,
    mix_phrase: 10,
    triple_2l1r: 3,
    triple_1l2r: 3,
    quad: 3,
  },
  vertical_stomp: {
    single_stair: 4,
    single_slide: 3,
    sym2p: 3,
    xcross2p: 2,
    vert2p: 9,
    split2p: 4,
    lh2p: 4,
    rh2p: 4,
    mix_phrase: 3,
    triple_2l1r: 4,
    triple_1l2r: 4,
    quad: 6,
  },
  vocal_lyrical: {
    single_stair: 10,
    single_slide: 2,
    sym2p: 6,
    xcross2p: 1,
    vert2p: 1,
    split2p: 1,
    lh2p: 1,
    rh2p: 1,
    mix_phrase: 0.5,
    triple_2l1r: 0.4,
    triple_1l2r: 0.4,
    quad: 0.3,
  },
};

export const FOCUS_QUAD_FAMILIES: Record<ChartFocusType, readonly PreferredQuadFamily[]> = {
  flower_symmetry: ['center_square', 'bloom'],
  slide_bloom: ['bloom', 'center_square'],
  stream_xcross: ['full_row', 'four_corners'],
  chord_anthem: ['four_corners', 'center_square', 'full_row'],
  groove_mixphrase: ['center_square', 'full_row'],
  vertical_stomp: ['pillars', 'full_row'],
  vocal_lyrical: ['center_square'],
};

export interface AcousticFocusFeatures {
  bpm: number;
  bassShare: number;
  percShare: number;
  contrast: number;
  meanIntensity: number;
  melodicRunShare: number;
  offbeatShare: number;
}

/**
 * Pure acoustic-DNA classifier that assigns an unlisted imported song its best-matching
 * Konami jubeat Focus Archetype deterministically.
 */
export function detectAcousticFocusType(f: AcousticFocusFeatures): ChartFocusType {
  if (f.meanIntensity < 0.35 && f.contrast < 0.35) {
    return 'vocal_lyrical';
  }
  if (f.bpm >= 160 && f.percShare >= 0.3) {
    return 'stream_xcross';
  }
  if (f.bassShare >= 0.55 && f.contrast >= 0.45) {
    return 'chord_anthem';
  }
  if (f.melodicRunShare >= 0.45) {
    return 'slide_bloom';
  }
  if (f.bpm >= 110 && f.bpm <= 150 && f.offbeatShare >= 0.4) {
    return 'groove_mixphrase';
  }
  if (f.bassShare >= 0.4) {
    return 'vertical_stomp';
  }
  return 'flower_symmetry';
}
