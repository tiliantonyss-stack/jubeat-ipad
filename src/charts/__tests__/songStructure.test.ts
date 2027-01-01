import { describe, expect, it } from 'vitest';
import {
  analyzeSongStructure,
  applyOpeningEnding,
  STRUCTURE_CONSTANTS,
} from '../songStructure';
import {
  buildAmbiguousFixture,
  buildClassicWaveFixture,
  buildGentleFlatFixture,
  buildHotOpenFixture,
  buildMultiPeakFixture,
  buildPlateauFixture,
  buildSlowBurnFixture,
  buildThroughComposedFixture,
  extractStructureFeaturesFromPcm,
} from './fixtures';

function meanIntensityRange(
  intensityAt: (t: number) => number,
  fromSec: number,
  toSec: number,
): number {
  let sum = 0;
  let cnt = 0;
  for (let t = fromSec * 1000; t <= toSec * 1000; t += 500) {
    sum += intensityAt(t);
    cnt++;
  }
  return sum / Math.max(1, cnt);
}

describe('songStructure adaptive arc detection matrix (T3)', () => {
  it('classifies all 7 distinct arc archetypes without priors and gates ambiguous noise', () => {
    const cases = [
      { name: 'classic_wave', pcm: buildClassicWaveFixture(), expected: 'classic_wave' as const },
      { name: 'hot_open', pcm: buildHotOpenFixture(), expected: 'hot_open' as const },
      { name: 'plateau', pcm: buildPlateauFixture(), expected: 'plateau' as const },
      { name: 'slow_burn', pcm: buildSlowBurnFixture(), expected: 'slow_burn' as const },
      { name: 'multi_peak', pcm: buildMultiPeakFixture(), expected: 'multi_peak' as const },
      {
        name: 'through_composed',
        pcm: buildThroughComposedFixture(),
        expected: 'through_composed' as const,
      },
      { name: 'gentle_flat', pcm: buildGentleFlatFixture(), expected: 'gentle_flat' as const },
    ];

    for (const c of cases) {
      const feat = extractStructureFeaturesFromPcm(c.pcm);
      const res = analyzeSongStructure(feat);
      expect(res.arcType, `${c.name} scores=${JSON.stringify(res.scores)} conf=${res.arcConfidence}`).toBe(
        c.expected,
      );
      if (c.expected !== 'through_composed') {
        expect(res.arcConfidence, `${c.name} confidence`).toBeGreaterThanOrEqual(
          STRUCTURE_CONSTANTS.CONF_GATE,
        );
      }
      if (c.expected === 'classic_wave' || c.expected === 'slow_burn') {
        expect(res.openingHeat, `${c.name} openingHeat`).toBeLessThan(0.5);
      }
      if (c.expected === 'hot_open') {
        expect(res.openingHeat, `${c.name} openingHeat`).toBeGreaterThanOrEqual(0.8);
      }
    }

    // Ambiguous noise fixture falls below CONF_GATE and falls back to through_composed with arcStrength === 0
    const ambFeat = extractStructureFeaturesFromPcm(buildAmbiguousFixture());
    const ambRes = analyzeSongStructure(ambFeat);
    expect(ambRes.arcConfidence).toBeLessThan(STRUCTURE_CONSTANTS.CONF_GATE);
    expect(ambRes.arcStrength).toBe(0);
    expect(ambRes.arcType).toBe('through_composed');

    // With an arcPrior on ambiguous audio, uses prior with capped arcStrength <= 0.40
    const ambWithPrior = analyzeSongStructure({ ...ambFeat, arcPrior: 'plateau' });
    expect(ambWithPrior.arcType).toBe('plateau');
    expect(ambWithPrior.arcStrength).toBeLessThanOrEqual(STRUCTURE_CONSTANTS.PRIOR_LOWCONF_STRENGTH);

    // Determinism check
    const cwFeat = extractStructureFeaturesFromPcm(buildClassicWaveFixture());
    const r1 = analyzeSongStructure(cwFeat);
    const r2 = analyzeSongStructure(cwFeat);
    expect(r1.sections).toEqual(r2.sections);
    expect(r1.arcType).toBe(r2.arcType);
    expect(r1.arcConfidence).toBe(r2.arcConfidence);
  });

  it('produces distinct intensity curves and opening policies per archetype (9.2)', () => {
    const cw = analyzeSongStructure(extractStructureFeaturesFromPcm(buildClassicWaveFixture()));
    const cwIntro = meanIntensityRange((t) => applyOpeningEnding(cw.intensityAt(t), t, cw, 'EXT'), 0, 10);
    const cwPeak = meanIntensityRange((t) => applyOpeningEnding(cw.intensityAt(t), t, cw, 'EXT'), 44, 60);
    const cwBreak = meanIntensityRange((t) => applyOpeningEnding(cw.intensityAt(t), t, cw, 'EXT'), 66, 78);
    expect(cwIntro).toBeLessThan(0.5 * cwPeak);
    expect(cwBreak).toBeLessThan(0.7 * cwPeak);

    // Hot open: EXT has NO opening cap at 3s; BSC still eases in at 2s
    const ho = analyzeSongStructure(extractStructureFeaturesFromPcm(buildHotOpenFixture()));
    const baseAt3s = ho.intensityAt(3000);
    expect(applyOpeningEnding(baseAt3s, 3000, ho, 'EXT')).toBeCloseTo(baseAt3s, 6);
    expect(applyOpeningEnding(ho.intensityAt(2000), 2000, ho, 'BSC')).toBeLessThanOrEqual(
      0.4 + 0.6 * (2000 / 5000) + 1e-6,
    );

    // Gentle flat: intensity stays capped <= 0.55 everywhere
    const gf = analyzeSongStructure(extractStructureFeaturesFromPcm(buildGentleFlatFixture()));
    for (let t = 0; t <= 108000; t += 1000) {
      expect(gf.intensityAt(t)).toBeLessThanOrEqual(STRUCTURE_CONSTANTS.GENTLE_I_CAP + 1e-6);
    }
  });

  it('completes 4-minute 48kHz-equivalent structure analysis well within 1000ms budget (9.6)', () => {
    const frameSec = 0.005;
    const frameCount = Math.floor(240 / frameSec);
    const lowRms = new Float32Array(frameCount);
    const midRms = new Float32Array(frameCount);
    const highRms = new Float32Array(frameCount);
    const totalRms = new Float32Array(frameCount);
    const onsets: { timeMs: number; strength: number }[] = [];

    for (let f = 0; f < frameCount; f++) {
      const sec = f * frameSec;
      const env = sec < 20 ? 0.1 : sec < 90 ? 0.4 : sec < 130 ? 0.15 : 0.45;
      lowRms[f] = env * 0.5;
      midRms[f] = env * 0.4;
      highRms[f] = env * 0.2;
      totalRms[f] = env;
    }
    for (let ms = 500; ms < 238000; ms += 250) {
      onsets.push({ timeMs: ms, strength: 2.0 });
    }

    const t0 = performance.now();
    const res = analyzeSongStructure({
      frameSec,
      lowRms,
      midRms,
      highRms,
      totalRms,
      onsets,
      durationMs: 240000,
    });
    const elapsed = performance.now() - t0;
    expect(res.sections.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });
});
