import type { ArcArchetype, ChartFocusType, JacketPalette } from '../types/game';
export { ARC_LABELS, CHART_FOCUS_LABELS } from './chartLabels';

export type PatternChoreographyStyle =
  | 'jubeat_classic'
  | 'cyber_fast'
  | 'march_anthem'
  | 'emotional_ballad'
  | 'jpop_drive'
  | 'groove_clap'
  | 'firework_bloom'
  | 'rock_drive'
  | 'euro_anthem';

export type PreferredQuadFamily =
  | 'center_square'
  | 'four_corners'
  | 'full_row'
  | 'bloom'
  | 'pillars';

export interface BundledTrackProfile {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  style: PatternChoreographyStyle;
  /** Primary Konami jubeat pattern focus archetype for this track */
  focusType: ChartFocusType;
  /** Soft structural arc prior (overridable by acoustic detector) */
  arcPrior?: ArcArchetype;
  /** Target average event density multiplier relative to standard curve (0.75..1.18) */
  densityBias: number;
  /** Multi-button simultaneous press intensity (0.7..1.35) */
  chordBias: number;
  /** Maximum simultaneous buttons in EXT climax hits (3 or 4) */
  maxChordSize: 3 | 4;
  /** Signature Konami jubeat 4-button climax family for this song */
  preferredQuadFamily: PreferredQuadFamily;
  /** Onset detector sensitivity multiplier (higher catches softer piano/vocal attacks) */
  onsetSensitivity: number;
  /** Seed used for 100% deterministic, reproducible pattern choreography */
  patternSeed: number;
  /** Normalized case-insensitive keyword groups (any group matching all terms identifies this track) */
  matchPatterns: string[][];
  jacket: JacketPalette;
}

/**
 * v4: Direct 5ms Waveform Onset Peak-Locking + Adaptive Song Structure + Per-Song Focus Profiles
 *     + Motif Development & Rolling LoopGuard.
 * Bumping this version automatically upgrades all existing local imported songs in the background!
 */
export const CURRENT_CHART_VERSION = 4;

/**
 * Server/Package-bundled track profiles shipped directly with the app (ZERO copyrighted audio!).
 */
export const BUNDLED_TRACK_PROFILES: readonly BundledTrackProfile[] = [
  {
    id: 'rin-to-shite',
    title: '凛として咲く花の如く',
    artist: '紅色リトマス',
    bpm: 163,
    style: 'jubeat_classic',
    focusType: 'flower_symmetry',
    arcPrior: 'hot_open',
    densityBias: 1.08,
    chordBias: 1.22,
    maxChordSize: 4,
    preferredQuadFamily: 'center_square',
    onsetSensitivity: 1.05,
    patternSeed: 16301,
    matchPatterns: [['凛として咲く花の如く'], ['rin', 'saku', 'hana'], ['紅色リトマス']],
    jacket: { primary: '#ff4da6', secondary: '#00f0ff', accent: '#ffd15c', bg: '#1a0a18', motif: 'prism' },
  },
  {
    id: 'kaibutsu',
    title: '怪物 (Monster)',
    artist: 'YOASOBI',
    bpm: 170,
    style: 'cyber_fast',
    focusType: 'stream_xcross',
    arcPrior: 'multi_peak',
    densityBias: 1.12,
    chordBias: 1.28,
    maxChordSize: 4,
    preferredQuadFamily: 'full_row',
    onsetSensitivity: 1.0,
    patternSeed: 17002,
    matchPatterns: [['怪物'], ['yoasobi', 'monster'], ['yoasobi', 'kaibutsu']],
    jacket: { primary: '#ff2a6d', secondary: '#8b5cf6', accent: '#00f0ff', bg: '#160916', motif: 'overdrive' },
  },
  {
    id: 'geki-teikoku',
    title: '檄!帝国華撃団',
    artist: '横山智佐 & 帝国歌劇団',
    bpm: 142,
    style: 'march_anthem',
    focusType: 'chord_anthem',
    arcPrior: 'plateau',
    densityBias: 1.02,
    chordBias: 1.18,
    maxChordSize: 4,
    preferredQuadFamily: 'four_corners',
    onsetSensitivity: 1.04,
    patternSeed: 14203,
    matchPatterns: [['帝国華撃団'], ['サクラ大戦'], ['sakura', 'taisen'], ['sakura', 'wars']],
    jacket: { primary: '#ff4d94', secondary: '#ffd15c', accent: '#00f0ff', bg: '#190b16', motif: 'skyway' },
  },
  {
    id: 'machigaisagashi',
    title: 'まちがいさがし',
    artist: '菅田将暉',
    bpm: 86,
    style: 'emotional_ballad',
    focusType: 'vocal_lyrical',
    arcPrior: 'gentle_flat',
    densityBias: 0.8,
    chordBias: 0.78,
    maxChordSize: 4,
    preferredQuadFamily: 'center_square',
    onsetSensitivity: 1.16,
    patternSeed: 8604,
    matchPatterns: [['まちがいさがし'], ['machigaisagashi'], ['找錯遊戲'], ['suda', 'masaki'], ['masaki', 'suda']],
    jacket: { primary: '#ffd15c', secondary: '#ff7a33', accent: '#00f0ff', bg: '#18110a', motif: 'ripple' },
  },
  {
    id: 'anata-dake',
    title: 'あなただけ見つめてる',
    artist: '大黒摩季',
    bpm: 148,
    style: 'jpop_drive',
    focusType: 'vertical_stomp',
    arcPrior: 'classic_wave',
    densityBias: 1.02,
    chordBias: 1.15,
    maxChordSize: 4,
    preferredQuadFamily: 'pillars',
    onsetSensitivity: 1.02,
    patternSeed: 14805,
    matchPatterns: [['あなただけ見つめてる'], ['maki ohguro', 'mitsumeteru'], ['大黒摩季']],
    jacket: { primary: '#00f0ff', secondary: '#ffd15c', accent: '#ff2a9d', bg: '#09151d', motif: 'skyway' },
  },
  {
    id: 'apt',
    title: 'APT.',
    artist: 'ROSÉ & Bruno Mars',
    bpm: 149,
    style: 'groove_clap',
    focusType: 'groove_mixphrase',
    arcPrior: 'hot_open',
    densityBias: 1.05,
    chordBias: 1.32,
    maxChordSize: 4,
    preferredQuadFamily: 'center_square',
    onsetSensitivity: 1.0,
    patternSeed: 14906,
    matchPatterns: [['apt.'], ['apt', 'bruno'], ['apt', 'rose']],
    jacket: { primary: '#ff2a9d', secondary: '#ff70b8', accent: '#00f0ff', bg: '#1c0a16', motif: 'prism' },
  },
  {
    id: 'uchiage-hanabi',
    title: '打上花火',
    artist: 'DAOKO × 米津玄師',
    bpm: 96,
    style: 'firework_bloom',
    focusType: 'slide_bloom',
    arcPrior: 'classic_wave',
    densityBias: 0.88,
    chordBias: 1.12,
    maxChordSize: 4,
    preferredQuadFamily: 'bloom',
    onsetSensitivity: 1.14,
    patternSeed: 9607,
    matchPatterns: [['打上花火'], ['uchiage', 'hanabi'], ['daoko', 'yonezu']],
    jacket: { primary: '#00e5ff', secondary: '#8b5cf6', accent: '#ffd15c', bg: '#081122', motif: 'ripple' },
  },
  {
    id: 'totsugeki-love-heart',
    title: '突撃ラブハート',
    artist: 'FIRE BOMBER',
    bpm: 170,
    style: 'rock_drive',
    focusType: 'vertical_stomp',
    arcPrior: 'plateau',
    densityBias: 1.12,
    chordBias: 1.24,
    maxChordSize: 4,
    preferredQuadFamily: 'pillars',
    onsetSensitivity: 1.0,
    patternSeed: 17008,
    matchPatterns: [['突撃ラブハート'], ['fire bomber'], ['マクロス7', 'ラブハート'], ['マクロス７', 'ラブハート']],
    jacket: { primary: '#ff3b6b', secondary: '#ffd15c', accent: '#00f0ff', bg: '#1a0a10', motif: 'overdrive' },
  },
  {
    id: 'cruel-angel',
    title: '残酷な天使のテーゼ',
    artist: '高橋洋子',
    bpm: 128,
    style: 'euro_anthem',
    focusType: 'chord_anthem',
    arcPrior: 'hot_open',
    densityBias: 1.04,
    chordBias: 1.22,
    maxChordSize: 4,
    preferredQuadFamily: 'four_corners',
    onsetSensitivity: 1.06,
    patternSeed: 12809,
    matchPatterns: [['残酷な天使のテーゼ'], ['zankoku', 'tenshi'], ['cruel angel'], ['yoko takahashi']],
    jacket: { primary: '#8b5cf6', secondary: '#00f0ff', accent: '#2ef2a4', bg: '#120a20', motif: 'prism' },
  },
];

function normalizeForMatch(text: string): string {
  // NFKC normalizes macOS NFD decomposed Japanese dakuten (が -> が) & fullwidth characters!
  return text.normalize('NFKC').toLowerCase();
}

/**
 * Matches a track by raw filename, title, or artist against the bundled package catalog.
 */
export function matchBundledTrackProfile(
  ...candidates: (string | undefined)[]
): BundledTrackProfile | null {
  const haystack = normalizeForMatch(candidates.filter(Boolean).join(' '));
  if (!haystack) return null;

  for (const profile of BUNDLED_TRACK_PROFILES) {
    for (const group of profile.matchPatterns) {
      if (group.every((token) => haystack.includes(normalizeForMatch(token)))) {
        return profile;
      }
    }
  }
  return null;
}

export function getBundledProfileById(id?: string): BundledTrackProfile | null {
  if (!id) return null;
  return BUNDLED_TRACK_PROFILES.find((p) => p.id === id) ?? null;
}
