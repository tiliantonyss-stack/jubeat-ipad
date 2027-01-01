import type { PreferredQuadFamily } from './bundledTrackCatalog';

export type ShapeFamily =
  | 'single_stair'
  | 'single_slide'
  | 'sym2p'
  | 'xcross2p'
  | 'vert2p'
  | 'split2p'
  | 'lh2p'
  | 'rh2p'
  | 'mix_phrase'
  | 'triple_2l1r'
  | 'triple_1l2r'
  | 'quad';

export type TransformId = 'identity' | 'flipH' | 'flipV' | 'rot180';

/**
 * Applies a hand-safe 4x4 board symmetry transform.
 * Horizontal flip, vertical flip, and 180-degree rotation all preserve the
 * Two-Hand iPad Rule (<= 2 panels in cols 0..1 AND <= 2 panels in cols 2..3).
 */
export function transformPanels(panels: readonly number[], t: TransformId): number[] {
  if (t === 'identity') return [...panels];
  return panels.map((p) => {
    const row = Math.floor(p / 4);
    const col = p % 4;
    const nRow = t === 'flipV' || t === 'rot180' ? 3 - row : row;
    const nCol = t === 'flipH' || t === 'rot180' ? 3 - col : col;
    return nRow * 4 + nCol;
  });
}

/**
 * Enforces the Two-Hand iPad Ergonomic Rule:
 * - All panel indices in 0..15 with no duplicates
 * - At most 2 panels on the left hand (cols 0..1) AND at most 2 panels on the right hand (cols 2..3).
 */
export function isErgonomic(panels: readonly number[]): boolean {
  if (panels.length === 0 || panels.length > 4) return false;
  const seen = new Set<number>();
  let left = 0;
  let right = 0;
  for (const p of panels) {
    if (!Number.isInteger(p) || p < 0 || p > 15) return false;
    if (seen.has(p)) return false;
    seen.add(p);
    if (p % 4 <= 1) left++;
    else right++;
  }
  return left <= 2 && right <= 2;
}

/**
 * Canonical deterministic key for a set of panels (sorted ascending, comma-separated).
 */
export function panelSignature(panels: readonly number[]): string {
  return [...panels].sort((a, b) => a - b).join(',');
}

/**
 * Classifies a simultaneous panel set into its Konami jubeat shape family.
 */
export function classifyEvent(panels: readonly number[]): ShapeFamily | 'single' | 'other' {
  const unique = Array.from(new Set(panels)).sort((a, b) => a - b);
  if (unique.length === 1) return 'single';
  if (unique.length === 2) {
    const [a, b] = unique;
    const r1 = Math.floor(a / 4);
    const c1 = a % 4;
    const r2 = Math.floor(b / 4);
    const c2 = b % 4;
    if (c1 === c2) return 'vert2p';
    if (c1 <= 1 && c2 <= 1) return 'lh2p';
    if (c1 >= 2 && c2 >= 2) return 'rh2p';
    if (r1 === r2 && c1 + c2 === 3) return 'sym2p';
    if (r1 !== r2 && c1 + c2 === 3) return 'xcross2p';
    return 'split2p';
  }
  if (unique.length === 3) {
    const leftCount = unique.filter((p) => p % 4 <= 1).length;
    if (leftCount === 2) return 'triple_2l1r';
    if (leftCount === 1) return 'triple_1l2r';
    return 'other';
  }
  if (unique.length === 4) {
    return isErgonomic(unique) ? 'quad' : 'other';
  }
  return 'other';
}

export const SYM_2P: readonly (readonly [number, number])[] = [
  [5, 6],
  [9, 10],
  [4, 7],
  [8, 11],
  [0, 3],
  [12, 15],
  [1, 2],
  [13, 14],
];

export const XCROSS_2P: readonly (readonly [number, number])[] = [
  [5, 10],
  [6, 9],
  [0, 15],
  [3, 12],
  [1, 14],
  [2, 13],
  [4, 11],
  [7, 8],
  [1, 10],
  [2, 9],
  [5, 14],
  [6, 13],
];

export const SPLIT_2P: readonly (readonly [number, number])[] = [
  [0, 6],
  [4, 10],
  [1, 7],
  [8, 14],
  [2, 8],
  [6, 12],
  [5, 11],
  [9, 15],
];

export const LH_2P: readonly (readonly [number, number])[] = [
  [0, 1],
  [4, 5],
  [8, 9],
  [12, 13],
  [0, 5],
  [4, 9],
  [8, 13],
  [1, 4],
  [5, 8],
  [9, 12],
];

export const RH_2P: readonly (readonly [number, number])[] = [
  [2, 3],
  [6, 7],
  [10, 11],
  [14, 15],
  [3, 6],
  [7, 10],
  [11, 14],
  [2, 7],
  [6, 11],
  [10, 15],
];

export const VERT_2P_LEFT: readonly (readonly [number, number])[] = [
  [0, 4],
  [4, 8],
  [8, 12],
  [1, 5],
  [5, 9],
  [9, 13],
  [0, 12],
  [1, 13],
  [0, 8],
  [4, 12],
];

export const VERT_2P_RIGHT: readonly (readonly [number, number])[] = [
  [3, 7],
  [7, 11],
  [11, 15],
  [2, 6],
  [6, 10],
  [10, 14],
  [3, 15],
  [2, 14],
  [3, 11],
  [7, 15],
];

export const VERT_2P: readonly (readonly [number, number])[] = [
  ...VERT_2P_LEFT,
  ...VERT_2P_RIGHT,
];

export const TRIPLE_2L1R: readonly (readonly [number, number, number])[] = [
  [0, 1, 3],
  [4, 5, 7],
  [8, 9, 11],
  [1, 5, 6],
  [5, 9, 6],
  [0, 4, 6],
  [12, 13, 15],
  [0, 1, 7],
  [4, 5, 3],
  [8, 9, 7],
];

export const TRIPLE_1L2R: readonly (readonly [number, number, number])[] = [
  [0, 2, 3],
  [4, 6, 7],
  [8, 10, 11],
  [2, 5, 6],
  [5, 6, 10],
  [3, 7, 5],
  [12, 14, 15],
  [1, 2, 3],
  [5, 7, 11],
];

export const QUADS_BY_FAMILY: Record<
  PreferredQuadFamily,
  readonly (readonly [number, number, number, number])[]
> = {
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
  pillars: [
    [0, 4, 3, 7],
    [4, 8, 7, 11],
    [8, 12, 11, 15],
    [1, 5, 2, 6],
  ],
};

/**
 * Flowing directional single-note slide / sweep paths across rows, columns, Z-paths, diagonals & perimeter.
 */
export const SLIDE_MOTIFS: readonly (readonly number[])[] = [
  // Continuous orthogonal snake & perimeter glides (Manhattan distance === 1 on every step)
  [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12],
  [12, 13, 14, 15, 11, 10, 9, 8, 4, 5, 6, 7, 3, 2, 1, 0],
  [0, 4, 8, 12, 13, 9, 5, 1, 2, 6, 10, 14, 15, 11, 7, 3],
  [3, 7, 11, 15, 14, 10, 6, 2, 1, 5, 9, 13, 12, 8, 4, 0],
  // Row & column orthogonal glides
  [0, 1, 2, 3, 2, 1],
  [7, 6, 5, 4, 5, 6],
  [8, 9, 10, 11, 10, 9],
  [15, 14, 13, 12, 13, 14],
  // Z-curves & center spirals
  [0, 1, 5, 6, 10, 9, 5, 4],
  [3, 2, 6, 5, 9, 10, 6, 7],
  [12, 13, 9, 10, 6, 5, 9, 8],
  [15, 14, 10, 9, 5, 6, 10, 11],
  // Perimeter loop
  [0, 1, 2, 3, 7, 11, 15, 14, 13, 12, 8, 4],
];

/**
 * Melodic single-note stair, diagonal, and leap motifs across all 4 quadrants
 * (every consecutive step has Manhattan distance >= 2, distinct from orthogonal slides).
 */
export const STAIR_MOTIFS: readonly (readonly number[])[] = [
  [1, 4, 9, 14],
  [2, 7, 10, 13],
  [0, 5, 10, 15],
  [3, 6, 9, 12],
  [4, 9, 6, 11],
  [1, 6, 9, 14],
  [2, 5, 10, 13],
  [0, 6, 9, 15],
  [3, 5, 10, 12],
  [0, 2, 5, 7],
  [8, 10, 13, 15],
  [1, 3, 4, 6],
  [9, 11, 12, 14],
  [0, 9, 2, 11],
];

/**
 * Official Konami jubeat rotating flower-diamond 2P sequence (inspired by 凛として咲く花の如く).
 */
export const FLOWER_DIAMOND_SEQUENCE: readonly (readonly [number, number])[] = [
  [1, 6],
  [2, 5],
  [9, 14],
  [10, 13],
];

/**
 * Multi-quadrant expanding firework bloom 2P sequence spanning all 4 quadrants & edges.
 */
export const BLOOM_SEQUENCE: readonly (readonly [number, number])[] = [
  [5, 6],
  [0, 3],
  [9, 10],
  [12, 15],
  [5, 9],
  [0, 12],
  [6, 10],
  [3, 15],
];

export const SHAPE_BANKS: Record<
  Exclude<ShapeFamily, 'single_stair' | 'single_slide' | 'mix_phrase' | 'quad'>,
  readonly (readonly number[])[]
> = {
  sym2p: SYM_2P,
  xcross2p: XCROSS_2P,
  vert2p: VERT_2P,
  split2p: SPLIT_2P,
  lh2p: LH_2P,
  rh2p: RH_2P,
  triple_2l1r: TRIPLE_2L1R,
  triple_1l2r: TRIPLE_1L2R,
};

/**
 * Backward-compatible chord shape export (preserved for existing consumers/tests).
 */
export const JUBEAT_CHORD_SHAPES = {
  pairsSym: SYM_2P,
  pairsVert: VERT_2P,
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
  triples: [...TRIPLE_2L1R, ...TRIPLE_1L2R] as readonly (readonly [number, number, number])[],
  quadsByFamily: QUADS_BY_FAMILY,
};
