import type {
  Grade,
  JudgmentType,
  MusicBarSegment,
  Note,
  PlayMode,
} from '../types/game';

/**
 * Original Konami jubeat standard judgment windows (60fps exact frame multiples):
 * - PERFECT: ±2.5 frames (±42 ms)
 * - GREAT:   ±5.0 frames (±83 ms)
 * - GOOD:    ±10.0 frames (±167 ms, preserves combo)
 * - POOR:    ±15.0 frames (±250 ms, breaks combo)
 * - MISS:    > +250 ms
 */
export const TIMING_WINDOWS = {
  PERFECT: 42,
  GREAT: 83,
  GOOD: 167,
  POOR: 250,
} as const;

export const CLEAR_SCORE_THRESHOLD = 700000;
export const MAX_NOTE_SCORE = 900000;
export const MAX_SHUTTER_BONUS = 100000;
export const MUSIC_BAR_SEGMENTS = 120;

export const JUDGMENT_WEIGHTS: Record<JudgmentType, number> = {
  PERFECT: 1.0,
  GREAT: 0.7,
  GOOD: 0.4,
  POOR: 0.1,
  MISS: 0.0,
};

export const INITIAL_LIFE = 100;

export const LIFE_DELTAS: Record<JudgmentType, number> = {
  PERFECT: 4.5,
  GREAT: 3.0,
  GOOD: 1.5,
  POOR: -6.0,
  MISS: -12.0,
};

export interface ScoringState {
  totalNotes: number;
  judgedNotes: number;
  counts: Record<JudgmentType, number>;
  weightedSum: number;
  shutterRatio: number;
  life: number;
  playMode: PlayMode;
  failedEarly: boolean;
  combo: number;
  maxCombo: number;
  deltaSumMs: number;
  deltaCount: number;
  durationMs: number;
  musicBar: MusicBarSegment[];
}

export interface ScoreSnapshot {
  score: number;
  noteScore: number;
  shutterBonus: number;
  shutterRatio: number;
  life: number;
  playMode: PlayMode;
  failedEarly: boolean;
  grade: Grade;
  cleared: boolean;
  combo: number;
  maxCombo: number;
  fullCombo: boolean;
  excellent: boolean;
  counts: Record<JudgmentType, number>;
  avgDeltaMs: number;
}

/**
 * Evaluates a tap offset (tapTimeMs - noteTimeMs).
 * Returns null if the tap is too early to match this note (earlier than -250ms).
 * Returns 'MISS' if later than +250ms.
 */
export function judgeDelta(deltaMs: number): JudgmentType | null {
  if (deltaMs < -TIMING_WINDOWS.POOR) return null;
  if (deltaMs > TIMING_WINDOWS.POOR) return 'MISS';
  const abs = Math.abs(deltaMs);
  if (abs <= TIMING_WINDOWS.PERFECT) return 'PERFECT';
  if (abs <= TIMING_WINDOWS.GREAT) return 'GREAT';
  if (abs <= TIMING_WINDOWS.GOOD) return 'GOOD';
  return 'POOR';
}

export function getGrade(score: number): Grade {
  if (score >= 1000000) return 'EXC';
  if (score >= 980000) return 'SSS';
  if (score >= 950000) return 'SS';
  if (score >= 900000) return 'S';
  if (score >= 850000) return 'A';
  if (score >= 800000) return 'B';
  if (score >= 700000) return 'C';
  if (score >= 500000) return 'D';
  return 'E';
}

export function getMusicBarBucket(
  timeMs: number,
  durationMs: number,
  segmentCount = MUSIC_BAR_SEGMENTS,
): number {
  if (durationMs <= 0) return 0;
  const ratio = Math.max(0, Math.min(0.999999, timeMs / durationMs));
  return Math.floor(ratio * segmentCount);
}

export function buildInitialMusicBar(
  notes: Note[],
  durationMs: number,
  segmentCount = MUSIC_BAR_SEGMENTS,
): MusicBarSegment[] {
  const effectiveDuration = Math.max(
    durationMs,
    notes.length > 0 ? notes[notes.length - 1].timeMs + 1000 : 1000,
  );
  const segments: MusicBarSegment[] = Array.from({ length: segmentCount }, () => ({
    noteCount: 0,
    hitCount: 0,
    perfectCount: 0,
    missCount: 0,
    status: 'empty',
  }));

  for (const n of notes) {
    const idx = getMusicBarBucket(n.timeMs, effectiveDuration, segmentCount);
    segments[idx].noteCount += 1;
    segments[idx].status = 'unplayed';
  }
  return segments;
}

export function createScoringState(
  notes: Note[],
  durationMs: number,
  playMode: PlayMode = 'play',
): ScoringState {
  const effectiveDuration = Math.max(
    durationMs,
    notes.length > 0 ? notes[notes.length - 1].timeMs + 1000 : 1000,
  );
  return {
    totalNotes: notes.length,
    judgedNotes: 0,
    counts: {
      PERFECT: 0,
      GREAT: 0,
      GOOD: 0,
      POOR: 0,
      MISS: 0,
    },
    weightedSum: 0,
    shutterRatio: 0,
    life: INITIAL_LIFE,
    playMode,
    failedEarly: false,
    combo: 0,
    maxCombo: 0,
    deltaSumMs: 0,
    deltaCount: 0,
    durationMs: effectiveDuration,
    musicBar: buildInitialMusicBar(notes, effectiveDuration),
  };
}

export function applyJudgment(
  state: ScoringState,
  note: Note,
  judgment: JudgmentType,
  deltaMs: number,
): void {
  state.judgedNotes += 1;
  state.counts[judgment] += 1;
  state.weightedSum += JUDGMENT_WEIGHTS[judgment];

  if (judgment !== 'MISS') {
    state.deltaSumMs += deltaMs;
    state.deltaCount += 1;
  }

  // Combo rules (jubeat classic: PERFECT, GREAT, GOOD continue combo; POOR & MISS break combo)
  if (judgment === 'PERFECT' || judgment === 'GREAT' || judgment === 'GOOD') {
    state.combo += 1;
    if (state.combo > state.maxCombo) {
      state.maxCombo = state.combo;
    }
  } else {
    state.combo = 0;
  }

  // Shutter gauge update (0..1)
  const scale = Math.max(
    1,
    Math.min(state.totalNotes * 1.5, Math.max(20, state.totalNotes * 0.3)),
  );
  let shutterDelta = 0;
  switch (judgment) {
    case 'PERFECT':
      shutterDelta = 2.0 / scale;
      break;
    case 'GREAT':
      shutterDelta = 1.0 / scale;
      break;
    case 'GOOD':
      shutterDelta = 0.4 / scale;
      break;
    case 'POOR':
      shutterDelta = -1.5 / scale;
      break;
    case 'MISS':
      shutterDelta = -3.0 / scale;
      break;
  }
  state.shutterRatio = Math.max(0, Math.min(1, state.shutterRatio + shutterDelta));

  // Play Mode Life Gauge: missing too many touches depletes life to 0 and triggers Stage Fail
  if (state.playMode === 'play' && !state.failedEarly) {
    state.life = Math.max(0, Math.min(INITIAL_LIFE, state.life + LIFE_DELTAS[judgment]));
    if (state.life <= 0) {
      state.failedEarly = true;
    }
  }

  // Update Music Bar segment live
  const bucketIdx = getMusicBarBucket(note.timeMs, state.durationMs, state.musicBar.length);
  const seg = state.musicBar[bucketIdx];
  if (seg && seg.noteCount > 0) {
    if (judgment === 'PERFECT') {
      seg.hitCount += 1;
      seg.perfectCount += 1;
    } else if (judgment === 'GREAT' || judgment === 'GOOD') {
      seg.hitCount += 1;
    } else {
      seg.missCount += 1;
    }

    if (seg.missCount > 0) {
      seg.status = 'miss';
    } else if (seg.hitCount === seg.perfectCount && seg.hitCount > 0) {
      seg.status = 'perfect';
    } else if (seg.hitCount > 0) {
      seg.status = 'great';
    }
  }
}

export function computeScoreSnapshot(state: ScoringState): ScoreSnapshot {
  const noteScore =
    state.totalNotes > 0
      ? Math.round((MAX_NOTE_SCORE * state.weightedSum) / state.totalNotes)
      : 0;
  const shutterBonus = Math.round(MAX_SHUTTER_BONUS * state.shutterRatio);
  const score = Math.min(1000000, noteScore + shutterBonus);
  const grade = getGrade(score);
  const cleared = !state.failedEarly && score >= CLEAR_SCORE_THRESHOLD;
  const allJudged = state.totalNotes > 0 && state.judgedNotes === state.totalNotes;
  const fullCombo =
    !state.failedEarly && allJudged && state.counts.MISS === 0 && state.counts.POOR === 0;
  const excellent = !state.failedEarly && allJudged && state.counts.PERFECT === state.totalNotes;
  const avgDeltaMs =
    state.deltaCount > 0 ? Math.round(state.deltaSumMs / state.deltaCount) : 0;

  return {
    score,
    noteScore,
    shutterBonus,
    shutterRatio: state.shutterRatio,
    life: state.life,
    playMode: state.playMode,
    failedEarly: state.failedEarly,
    grade,
    cleared,
    combo: state.combo,
    maxCombo: state.maxCombo,
    fullCombo,
    excellent,
    counts: { ...state.counts },
    avgDeltaMs,
  };
}
