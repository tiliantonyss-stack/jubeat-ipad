import { describe, expect, it } from 'vitest';
import type { Chart, EntryTeachingMethod } from '../../types/game';
import { BUILT_IN_SONGS, getBuiltInAcousticSpec } from '../builtInSongs';
import { analyzeChartKeyIns, measureLoopiness, type ChoreoEvent } from '../choreographer';
import { choreographEntryMethod } from '../entryMethodCharts';
import { classifyEvent, isErgonomic } from '../patternLibrary';

function makeBeatEvents(count: number, bpm = 120): ChoreoEvent[] {
  const beatMs = 60000 / bpm;
  return Array.from({ length: count }, (_, i) => ({
    timeMs: Math.round(2000 + i * beatMs),
    strength: i % 4 === 0 ? 2.8 : 1.9,
    band: i % 4 === 0 ? 'low' : i % 2 === 1 ? 'high' : 'mid',
    isHeavyImpact: i % 4 === 0,
  }));
}

function groupByTime(chart: Chart): { timeMs: number; panels: number[] }[] {
  const map = new Map<number, number[]>();
  for (const n of chart.notes) {
    const arr = map.get(n.timeMs) ?? [];
    arr.push(n.panel);
    map.set(n.timeMs, arr);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeMs, panels]) => ({ timeMs, panels: panels.sort((a, b) => a - b) }));
}

describe('entryMethodCharts invisible step-by-step teaching curriculum (Stage 2)', () => {
  const ALL_METHODS: EntryTeachingMethod[] = [
    'center_timing',
    'orthogonal_slides',
    'mirror_pairs',
    'alternating_hands',
    'vertical_diagonal',
    'xcross_groove',
    'triples_quads_flow',
  ];

  it('enforces ergonomics, LoopGuard limits, and determinism across all 7 Entry methods', () => {
    const events = makeBeatEvents(64, 120);
    for (const method of ALL_METHODS) {
      const notes1 = choreographEntryMethod(events, { method, bpm: 120, seed: 2027 });
      const notes2 = choreographEntryMethod(events, { method, bpm: 120, seed: 2027 });
      expect(notes1).toEqual(notes2);

      const chart: Chart = { difficulty: 'BSC', level: 2, notes: notes1 };
      const loop = measureLoopiness(chart);
      expect(loop.maxChordIdenticalRun, method).toBeLessThanOrEqual(1);
      expect(loop.maxIdenticalRun, method).toBeLessThanOrEqual(2);
      expect(loop.maxPingPongCycles, method).toBeLessThanOrEqual(1);

      for (const ev of groupByTime(chart)) {
        expect(isErgonomic(ev.panels), `${method}: [${ev.panels.join(',')}]`).toBe(true);
      }
    }
  });

  it('gives each Entry method its unmistakable physical gameplay signature', () => {
    const events = makeBeatEvents(64, 120);

    // 1. center_timing: 100% singles, opening 40% strictly in center box [5,6,9,10]
    const c1: Chart = {
      difficulty: 'BSC',
      level: 1,
      notes: choreographEntryMethod(events, { method: 'center_timing', bpm: 96, seed: 11 }),
    };
    const ev1 = groupByTime(c1);
    expect(ev1.every((e) => e.panels.length === 1)).toBe(true);
    const centerSet = new Set([5, 6, 9, 10]);
    for (let i = 0; i < Math.floor(ev1.length * 0.35); i++) {
      expect(centerSet.has(ev1[i].panels[0])).toBe(true);
    }

    // 2. orthogonal_slides: >= 75% orthogonal Manhattan-1 finger glides
    const c2: Chart = {
      difficulty: 'BSC',
      level: 2,
      notes: choreographEntryMethod(events, { method: 'orthogonal_slides', bpm: 120, seed: 22 }),
    };
    const h2 = analyzeChartKeyIns(c2);
    expect(h2.single_slide / h2.events).toBeGreaterThanOrEqual(0.75);

    // 3. mirror_pairs: 100% of chords are sym2p, zero chords in first 18%
    const c3: Chart = {
      difficulty: 'BSC',
      level: 3,
      notes: choreographEntryMethod(events, { method: 'mirror_pairs', bpm: 138, seed: 33 }),
    };
    const ev3 = groupByTime(c3);
    const chords3 = ev3.filter((e) => e.panels.length >= 2);
    expect(chords3.length).toBeGreaterThan(4);
    expect(chords3.every((e) => classifyEvent(e.panels) === 'sym2p')).toBe(true);
    expect(ev3.slice(0, 10).every((e) => e.panels.length === 1)).toBe(true);

    // 4. alternating_hands: both LH2P and RH2P present, zero 3P/4P
    const c4: Chart = {
      difficulty: 'BSC',
      level: 4,
      notes: choreographEntryMethod(events, { method: 'alternating_hands', bpm: 152, seed: 44 }),
    };
    const h4 = analyzeChartKeyIns(c4);
    expect(h4.lh2p).toBeGreaterThan(2);
    expect(h4.rh2p).toBeGreaterThan(2);
    expect(h4.triple_2l1r + h4.triple_1l2r + h4.quad).toBe(0);

    // 5. vertical_diagonal: vertical pairs present, zero 3P/4P
    const c5: Chart = {
      difficulty: 'BSC',
      level: 5,
      notes: choreographEntryMethod(events, { method: 'vertical_diagonal', bpm: 154, seed: 55 }),
    };
    const h5 = analyzeChartKeyIns(c5);
    expect(h5.vert2p).toBeGreaterThan(4);
    expect(h5.triple_2l1r + h5.triple_1l2r + h5.quad).toBe(0);

    // 6. xcross_groove: X-cross pairs present, zero 3P/4P
    const c6: Chart = {
      difficulty: 'BSC',
      level: 5,
      notes: choreographEntryMethod(events, { method: 'xcross_groove', bpm: 175, seed: 66 }),
    };
    const h6 = analyzeChartKeyIns(c6);
    expect(h6.xcross2p).toBeGreaterThan(4);
    expect(h6.triple_2l1r + h6.triple_1l2r + h6.quad).toBe(0);

    // 7. triples_quads_flow: introduces ergonomic 3P triples + finale 4P quad
    const c7: Chart = {
      difficulty: 'BSC',
      level: 6,
      notes: choreographEntryMethod(events, { method: 'triples_quads_flow', bpm: 168, seed: 77 }),
    };
    const h7 = analyzeChartKeyIns(c7);
    expect(h7.triple_2l1r + h7.triple_1l2r).toBeGreaterThan(0);
    expect(h7.quad).toBeGreaterThanOrEqual(1);
  });

  it('places Track 01 (搖籃的星光) first with ascending invisible Entry progression (LV.01 -> LV.05)', () => {
    expect(BUILT_IN_SONGS[0].meta.id).toBe('cradle-starlight');
    expect(BUILT_IN_SONGS[0].meta.title).toBe('搖籃的星光');
    expect(BUILT_IN_SONGS[0].meta.bpm).toBe(96);
    expect(BUILT_IN_SONGS[0].meta.entryMethod).toBe('center_timing');
    expect(getBuiltInAcousticSpec('cradle-starlight')).not.toBeNull();

    // Starter BSC levels ascend smoothly 1 -> 2 -> 3 -> 4 -> 5
    const bscLevels = BUILT_IN_SONGS.map((s) => s.meta.charts.BSC.level);
    expect(bscLevels).toEqual([1, 2, 3, 4, 5]);

    // Track 01 BSC chart is 100% singles with calm center opening
    const evs = groupByTime(BUILT_IN_SONGS[0].meta.charts.BSC);
    expect(evs.length).toBeGreaterThan(100);
    expect(evs.every((e) => e.panels.length === 1)).toBe(true);
  });
});
