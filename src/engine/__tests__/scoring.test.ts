import { describe, expect, it } from 'vitest';
import type { Note } from '../../types/game';
import {
  applyJudgment,
  CLEAR_SCORE_THRESHOLD,
  computeScoreSnapshot,
  createScoringState,
  getGrade,
  judgeDelta,
  MUSIC_BAR_SEGMENTS,
} from '../scoring';

function makeNotes(count: number, spacingMs = 500): Note[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    timeMs: (i + 1) * spacingMs,
    panel: i % 16,
  }));
}

describe('judgeDelta (Original Konami jubeat 60fps windows)', () => {
  it('classifies ±42ms PERFECT, ±83ms GREAT, ±167ms GOOD, ±250ms POOR symmetrically', () => {
    expect(judgeDelta(-300)).toBeNull();
    expect(judgeDelta(-251)).toBeNull();
    expect(judgeDelta(-250)).toBe('POOR');
    expect(judgeDelta(-168)).toBe('POOR');
    expect(judgeDelta(-167)).toBe('GOOD');
    expect(judgeDelta(-84)).toBe('GOOD');
    expect(judgeDelta(-83)).toBe('GREAT');
    expect(judgeDelta(-43)).toBe('GREAT');
    expect(judgeDelta(-42)).toBe('PERFECT');
    expect(judgeDelta(0)).toBe('PERFECT');
    expect(judgeDelta(42)).toBe('PERFECT');
    expect(judgeDelta(43)).toBe('GREAT');
    expect(judgeDelta(83)).toBe('GREAT');
    expect(judgeDelta(84)).toBe('GOOD');
    expect(judgeDelta(167)).toBe('GOOD');
    expect(judgeDelta(168)).toBe('POOR');
    expect(judgeDelta(250)).toBe('POOR');
    expect(judgeDelta(251)).toBe('MISS');
  });
});

describe('scoring and shutter mechanics', () => {
  it('awards exact 1,000,000 EXC score for all PERFECT notes including simultaneous 4-button quads', () => {
    const quadNotes: Note[] = [
      { id: 1, timeMs: 1000, panel: 5 },
      { id: 2, timeMs: 1000, panel: 6 },
      { id: 3, timeMs: 1000, panel: 9 },
      { id: 4, timeMs: 1000, panel: 10 },
      ...makeNotes(36, 500).map((n, idx) => ({ ...n, id: idx + 5, timeMs: 2000 + idx * 500 })),
    ];
    const state = createScoringState(quadNotes, 25000);
    for (const n of quadNotes) {
      applyJudgment(state, n, 'PERFECT', 5);
    }
    const snap = computeScoreSnapshot(state);
    expect(snap.noteScore).toBe(900000);
    expect(snap.shutterBonus).toBe(100000);
    expect(snap.score).toBe(1000000);
    expect(snap.grade).toBe('EXC');
    expect(snap.cleared).toBe(true);
    expect(snap.fullCombo).toBe(true);
    expect(snap.excellent).toBe(true);
    expect(snap.maxCombo).toBe(40);
    expect(snap.avgDeltaMs).toBe(5);
  });

  it('preserves combo on GOOD (+150ms) and breaks combo on POOR/MISS', () => {
    const notes = makeNotes(20);
    const state = createScoringState(notes, 12000);

    for (let i = 0; i < 6; i++) {
      applyJudgment(state, notes[i], 'GREAT', 60);
    }
    for (let i = 6; i < 10; i++) {
      applyJudgment(state, notes[i], 'GOOD', 150);
    }
    applyJudgment(state, notes[10], 'MISS', 260);
    for (let i = 11; i < 20; i++) {
      applyJudgment(state, notes[i], 'PERFECT', -10);
    }

    const snap = computeScoreSnapshot(state);
    expect(snap.maxCombo).toBe(10);
    expect(snap.combo).toBe(9);
    expect(snap.fullCombo).toBe(false);
    expect(snap.excellent).toBe(false);
    expect(snap.counts.PERFECT).toBe(9);
    expect(snap.counts.GREAT).toBe(6);
    expect(snap.counts.GOOD).toBe(4);
    expect(snap.counts.MISS).toBe(1);
    expect(snap.score).toBeGreaterThanOrEqual(CLEAR_SCORE_THRESHOLD);
    expect(snap.cleared).toBe(true);
  });

  it('updates 120-segment Music Bar colors live by segment accuracy', () => {
    const notes = [
      { id: 1, timeMs: 1000, panel: 0 },
      { id: 2, timeMs: 5000, panel: 5 },
      { id: 3, timeMs: 9000, panel: 10 },
    ];
    const state = createScoringState(notes, 10000);
    expect(state.musicBar).toHaveLength(MUSIC_BAR_SEGMENTS);

    applyJudgment(state, notes[0], 'PERFECT', 0);
    applyJudgment(state, notes[1], 'GREAT', 65);
    applyJudgment(state, notes[2], 'MISS', 260);

    const statuses = state.musicBar.filter((s) => s.noteCount > 0).map((s) => s.status);
    expect(statuses).toEqual(['perfect', 'great', 'miss']);
  });

  it('maps score thresholds to official jubeat grades', () => {
    expect(getGrade(1000000)).toBe('EXC');
    expect(getGrade(980000)).toBe('SSS');
    expect(getGrade(950000)).toBe('SS');
    expect(getGrade(900000)).toBe('S');
    expect(getGrade(850000)).toBe('A');
    expect(getGrade(800000)).toBe('B');
    expect(getGrade(700000)).toBe('C');
    expect(getGrade(500000)).toBe('D');
    expect(getGrade(499999)).toBe('E');
  });

  it('depletes life and fails early in PLAY mode after missing too many notes', () => {
    const notes = makeNotes(20);
    const state = createScoringState(notes, 12000, 'play');

    // 9 consecutive misses (9 * -12 = -108) should deplete 100% life and flag failedEarly
    for (let i = 0; i < 9; i++) {
      applyJudgment(state, notes[i], 'MISS', 260);
    }

    const snap = computeScoreSnapshot(state);
    expect(snap.life).toBe(0);
    expect(snap.failedEarly).toBe(true);
    expect(snap.cleared).toBe(false);
  });

  it('recovers life on PERFECT hits and never fails early in TRY mode', () => {
    const notes = makeNotes(25);
    const playState = createScoringState(notes, 15000, 'play');
    applyJudgment(playState, notes[0], 'MISS', 260); // 100 -> 88
    applyJudgment(playState, notes[1], 'PERFECT', 0); // 88 -> 92.5
    expect(playState.life).toBeCloseTo(92.5);
    expect(playState.failedEarly).toBe(false);

    // TRY mode should never fail even if every single note is missed
    const tryState = createScoringState(notes, 15000, 'try');
    for (const n of notes) {
      applyJudgment(tryState, n, 'MISS', 260);
    }
    const trySnap = computeScoreSnapshot(tryState);
    expect(trySnap.life).toBe(100);
    expect(trySnap.failedEarly).toBe(false);
    expect(trySnap.playMode).toBe('try');
  });
});
