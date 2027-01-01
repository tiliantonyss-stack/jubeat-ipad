import { describe, expect, it } from 'vitest';
import {
  analyzeChartKeyIns,
  choreograph,
  LoopGuard,
  measureLoopiness,
  rawTier,
  TierController,
  type ChoreoEvent,
} from '../choreographer';
import { classifyEvent, isErgonomic } from '../patternLibrary';
import type { StructureAnalysis } from '../songStructure';

function makeFlatStructure(intensity: number, durationMs: number): StructureAnalysis {
  return {
    arcType: 'plateau',
    arcConfidence: 0.9,
    arcStrength: 0.9,
    openingHeat: 0.95,
    tailEnergy: intensity,
    meanEnergy: intensity,
    activeStartMs: 0,
    activeEndMs: durationMs,
    sections: [
      {
        startMs: 0,
        endMs: durationMs,
        role: 'PEAK',
        clusterId: 0,
        occurrence: 1,
        meanIntensity: intensity,
      },
    ],
    scores: {
      classic_wave: 0,
      hot_open: 0,
      plateau: 1,
      slow_burn: 0,
      multi_peak: 0,
      through_composed: 0,
      gentle_flat: 0,
    },
    intensityAt: () => intensity,
  };
}

function makeSyntheticEvents(count: number, stepMs = 300): ChoreoEvent[] {
  const bands: ('low' | 'mid' | 'high')[] = ['low', 'mid', 'high', 'mid'];
  return Array.from({ length: count }, (_, i) => ({
    timeMs: 1000 + i * stepMs,
    strength: i % 4 === 0 ? 2.8 : 1.9,
    band: bands[i % bands.length],
    isHeavyImpact: i % 4 === 0,
  }));
}

describe('choreographer, TierController & LoopGuard (T5)', () => {
  it('enforces tier ramp limits (at most +1 per 2 bars after first event) and hysteresis', () => {
    expect(rawTier(0.1, 'EXT')).toBe(0);
    expect(rawTier(0.3, 'EXT')).toBe(1);
    expect(rawTier(0.45, 'EXT')).toBe(2);
    expect(rawTier(0.65, 'EXT')).toBe(3);
    expect(rawTier(0.85, 'EXT')).toBe(4);
    expect(rawTier(0.95, 'BSC')).toBe(1);

    const beatMs = 500; // 120 BPM -> 2 bars = 4000ms
    const ctrl = new TierController('EXT', beatMs);
    expect(ctrl.next(0, 0.1)).toBe(0); // initializes directly to T0
    // Jumping intensity to 0.95 immediately after 1000ms must NOT ramp yet
    expect(ctrl.next(1000, 0.95)).toBe(0);
    // After 2 bars (4000ms): steps at most +1 tier (0 -> 1, NEVER 0 -> 4!)
    expect(ctrl.next(4000, 0.95)).toBe(1);
    expect(ctrl.next(8000, 0.95)).toBe(2);
    expect(ctrl.next(12000, 0.95)).toBe(3);
    expect(ctrl.next(16000, 0.95)).toBe(4);
  });

  it('LoopGuard blocks back-to-back chord repeats and A-B-A-B ping-pong loops', () => {
    const guard = new LoopGuard();
    const s1 = guard.accept([5, 6]);
    expect(s1).toEqual([5, 6]);
    const s2 = guard.accept([5, 6]); // back-to-back chord repeat rejected -> transformed!
    expect(s2).not.toEqual([5, 6]);

    const g2 = new LoopGuard();
    g2.accept([5, 6]);
    g2.accept([4, 7]);
    g2.accept([5, 6]);
    const fourth = g2.accept([4, 7]); // A, B, A -> B blocked!
    expect(fourth).not.toEqual([4, 7]);
  });

  it('enforces loop limits, BSC ceilings, ergonomics, and determinism on a 60-event high-intensity stream', () => {
    const events = makeSyntheticEvents(60, 300);
    const structure = makeFlatStructure(0.92, 22000);

    const ext1 = choreograph(events, {
      difficulty: 'EXT',
      bpm: 130,
      focus: 'slide_bloom',
      seed: 9607,
      chordBias: 1.15,
      maxChordSize: 4,
      structure,
    });
    const ext2 = choreograph(events, {
      difficulty: 'EXT',
      bpm: 130,
      focus: 'slide_bloom',
      seed: 9607,
      chordBias: 1.15,
      maxChordSize: 4,
      structure,
    });
    expect(ext1).toEqual(ext2); // 100% deterministic

    const extChart = { difficulty: 'EXT' as const, level: 9, notes: ext1 };
    const loop = measureLoopiness(extChart);
    expect(loop.maxChordIdenticalRun).toBeLessThanOrEqual(1);
    expect(loop.maxIdenticalRun).toBeLessThanOrEqual(2);
    expect(loop.maxPingPongCycles).toBeLessThanOrEqual(1);

    // Every emitted event is ergonomic
    const byTime = new Map<number, number[]>();
    for (const n of ext1) {
      const arr = byTime.get(n.timeMs) ?? [];
      arr.push(n.panel);
      byTime.set(n.timeMs, arr);
    }
    for (const panels of byTime.values()) {
      expect(isErgonomic(panels)).toBe(true);
    }

    // BSC ceiling: no event >= 3 panels and every 2-panel event is sym2p
    const bscNotes = choreograph(events, {
      difficulty: 'BSC',
      bpm: 130,
      focus: 'chord_anthem',
      seed: 1234,
      chordBias: 1.2,
      maxChordSize: 4,
      structure,
    });
    const bscByTime = new Map<number, number[]>();
    for (const n of bscNotes) {
      const arr = bscByTime.get(n.timeMs) ?? [];
      arr.push(n.panel);
      bscByTime.set(n.timeMs, arr);
    }
    for (const panels of bscByTime.values()) {
      expect(panels.length).toBeLessThanOrEqual(2);
      if (panels.length === 2) {
        expect(classifyEvent(panels)).toBe('sym2p');
      }
    }

    const hist = analyzeChartKeyIns(extChart);
    expect(hist.events).toBe(60);
  });
});
