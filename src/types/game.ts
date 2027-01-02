export type Difficulty = 'BSC' | 'ADV' | 'EXT';

export type PlayMode = 'play' | 'try';

export type JudgmentType = 'PERFECT' | 'GREAT' | 'GOOD' | 'POOR' | 'MISS';

export type MarkerSkin = 'shutter' | 'ripple' | 'flower' | 'prism';

export type Grade = 'EXC' | 'SSS' | 'SS' | 'S' | 'A' | 'B' | 'C' | 'D' | 'E';

export type ChartFocusType =
  | 'flower_symmetry'
  | 'slide_bloom'
  | 'stream_xcross'
  | 'chord_anthem'
  | 'groove_mixphrase'
  | 'vertical_stomp'
  | 'vocal_lyrical';

export type ArcArchetype =
  | 'classic_wave'
  | 'hot_open'
  | 'plateau'
  | 'slow_burn'
  | 'multi_peak'
  | 'through_composed'
  | 'gentle_flat';

export type SectionRole = 'PEAK' | 'GROOVE' | 'BREATHER' | 'RELEASE' | 'BODY';

export type EntryTeachingMethod =
  | 'center_timing'
  | 'orthogonal_slides'
  | 'mirror_pairs'
  | 'alternating_hands'
  | 'vertical_diagonal'
  | 'xcross_groove'
  | 'triples_quads_flow';

export type SynthSectionRole =
  | 'intro'
  | 'verse'
  | 'build'
  | 'chorus'
  | 'breakdown'
  | 'final'
  | 'outro';

export interface SynthSection {
  fromBar: number;
  toBar: number;
  role: SynthSectionRole;
  energy: number;
  intensity: number;
}

export interface SynthArrangement {
  sections: SynthSection[];
}

export interface StructureSummary {
  arcType: ArcArchetype;
  arcConfidence: number;
  openingHeat: number;
  sections: { startMs: number; endMs: number; role: SectionRole }[];
}

export interface Note {
  id: number;
  timeMs: number;
  /** 0..15 in row-major order (row = Math.floor(panel / 4), col = panel % 4) */
  panel: number;
}

export interface Chart {
  difficulty: Difficulty;
  level: number;
  notes: Note[];
}

export interface JacketPalette {
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  motif: 'ripple' | 'skyway' | 'prism' | 'overdrive' | 'custom';
}

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  durationMs: number;
  offsetMs: number;
  source: 'builtin' | 'custom';
  fileHash?: string;
  chartVersion?: number;
  patternProfileId?: string;
  focusType?: ChartFocusType;
  arcType?: ArcArchetype;
  arcConfidence?: number;
  entryMethod?: EntryTeachingMethod;
  structure?: StructureSummary;
  jacketUrl?: string;
  jacket: JacketPalette;
  charts: Record<Difficulty, Chart>;
}

export interface UserSettings {
  audioOffsetMs: number;
  markerSkin: MarkerSkin;
  musicVolume: number;
  sfxVolume: number;
  tapSfxEnabled: boolean;
  clapAssistEnabled: boolean;
  showKeyHints: boolean;
  playMode: PlayMode;
}

export interface HighScoreRecord {
  score: number;
  grade: Grade;
  cleared: boolean;
  fullCombo: boolean;
  excellent: boolean;
  maxCombo: number;
  updatedAt: number;
}

export type MusicBarSegmentStatus = 'empty' | 'unplayed' | 'perfect' | 'great' | 'miss';

export interface MusicBarSegment {
  noteCount: number;
  hitCount: number;
  perfectCount: number;
  missCount: number;
  status: MusicBarSegmentStatus;
}

export interface JudgmentEvent {
  noteId: number;
  panel: number;
  judgment: JudgmentType;
  deltaMs: number;
  songTimeMs: number;
}

export interface PlayResult {
  songId: string;
  songTitle: string;
  songArtist: string;
  difficulty: Difficulty;
  level: number;
  score: number;
  noteScore: number;
  shutterBonus: number;
  shutterRatio: number;
  grade: Grade;
  cleared: boolean;
  failedEarly: boolean;
  playMode: PlayMode;
  fullCombo: boolean;
  excellent: boolean;
  maxCombo: number;
  totalNotes: number;
  counts: Record<JudgmentType, number>;
  isNewHighScore: boolean;
  previousBest: number | null;
  musicBar: MusicBarSegment[];
  avgDeltaMs: number;
}

export interface CustomSongRecord {
  id: string;
  meta: SongMeta;
  audioData: ArrayBuffer;
  mimeType: string;
  createdAt: number;
}

export interface PatternVaultEntry {
  fileHash: string;
  chartVersion: number;
  title: string;
  artist: string;
  bpm: number;
  offsetMs: number;
  profileId?: string;
  focusType?: ChartFocusType;
  focusOverride?: ChartFocusType;
  arcType?: ArcArchetype;
  arcConfidence?: number;
  structure?: StructureSummary;
  jacket?: JacketPalette;
  charts: Record<Difficulty, Chart>;
  updatedAt: number;
}
