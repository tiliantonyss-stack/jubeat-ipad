import { describe, expect, it } from 'vitest';
import type { Chart } from '../../types/game';
import { defaultArrangement, sectionAtBar } from '../../audio/trackSynthesizer';
import {
  analyzeChartKeyIns,
  generateChartsFromPcm,
  measureLoopiness,
} from '../autoBeatmapGenerator';
import { BUILT_IN_SONGS } from '../builtInSongs';
import { FOCUS_ORDER } from '../chartLabels';
import { classifyEvent, isErgonomic, panelSignature } from '../patternLibrary';
import { analyzeSongStructure } from '../songStructure';
import {
  buildClassicWaveFixture,
  buildGentleFlatFixture,
  buildHotOpenFixture,
  buildMultiPeakFixture,
  buildPlateauFixture,
  buildSlowBurnFixture,
  buildThroughComposedFixture,
  extractStructureFeaturesFromPcm,
  renderFixture,
} from './fixtures';

function groupEventsByTime(chart: Chart): { timeMs: number; panels: number[] }[] {
  const byTime = new Map<number, number[]>();
  for (const n of chart.notes) {
    const arr = byTime.get(n.timeMs) ?? [];
    arr.push(n.panel);
    byTime.set(n.timeMs, arr);
  }
  return Array.from(byTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeMs, panels]) => ({ timeMs, panels: panels.sort((a, b) => a - b) }));
}

function binEvents(chart: Chart, binMs: number, totalMs: number): number[] {
  const numBins = Math.floor(totalMs / binMs);
  const counts = new Array<number>(numBins).fill(0);
  for (const ev of groupEventsByTime(chart)) {
    const idx = Math.floor(ev.timeMs / binMs);
    if (idx >= 0 && idx < numBins) counts[idx]++;
  }
  return counts;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}

function cosineSim(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

function assertAllErgonomic(chart: Chart): void {
  for (const ev of groupEventsByTime(chart)) {
    expect(isErgonomic(ev.panels), `non-ergonomic [${ev.panels.join(',')}]`).toBe(true);
  }
}

describe('v4 chart curves per arc archetype (9.3)', () => {
  const sampleRate = 22050;

  it('classic_wave: easy opening (0 chords in first 10s) and clear breather dip', () => {
    const pcm = buildClassicWaveFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:cw-curve' });
    expect(res.arcType).toBe('classic_wave');

    const bins = binEvents(res.charts.EXT, 10000, 120000);
    const maxBin = Math.max(...bins);
    expect(bins[0]).toBeLessThanOrEqual(0.6 * maxBin);
    // Breather is 64..80s -> bin[7] (70..80s)
    expect(bins[7]).toBeLessThanOrEqual(0.6 * maxBin);

    const first10Chords = groupEventsByTime(res.charts.EXT).filter(
      (e) => e.timeMs < 10000 && e.panels.length >= 2,
    );
    expect(first10Chords).toHaveLength(0);
    assertAllErgonomic(res.charts.EXT);
  });

  it('hot_open: EXT opens strong with chords in first 10s while BSC eases in cleanly', () => {
    const pcm = buildHotOpenFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:ho-curve' });
    expect(res.arcType).toBe('hot_open');

    const bins = binEvents(res.charts.EXT, 10000, 100000);
    const maxBin = Math.max(...bins);
    expect(bins[0]).toBeGreaterThanOrEqual(0.85 * maxBin);

    const extFirst10Chords = groupEventsByTime(res.charts.EXT).filter(
      (e) => e.timeMs < 10000 && e.panels.length >= 2,
    );
    expect(extFirst10Chords.length).toBeGreaterThan(0);

    const bscFirst4Chords = groupEventsByTime(res.charts.BSC).filter(
      (e) => e.timeMs < 4000 && e.panels.length >= 2,
    );
    expect(bscFirst4Chords).toHaveLength(0);
  });

  it('plateau: low density CV <= 0.25 with high chord-shape diversity (>= 8 unique chords)', () => {
    const pcm = buildPlateauFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:pl-curve' });
    expect(res.arcType).toBe('plateau');

    const bins = binEvents(res.charts.EXT, 10000, 100000);
    const mean = bins.reduce((a, b) => a + b, 0) / bins.length;
    const std = Math.sqrt(bins.reduce((a, b) => a + (b - mean) ** 2, 0) / bins.length);
    expect(std / mean).toBeLessThanOrEqual(0.25);

    const uniqueChords = new Set(
      groupEventsByTime(res.charts.EXT)
        .filter((e) => e.panels.length >= 2)
        .map((e) => panelSignature(e.panels)),
    );
    expect(uniqueChords.size).toBeGreaterThanOrEqual(8);
  });

  it('slow_burn: monotonically rising trend with last third >= 1.4x first third', () => {
    const pcm = buildSlowBurnFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:sb-curve' });
    expect(res.arcType).toBe('slow_burn');

    const bins = binEvents(res.charts.EXT, 10000, 120000);
    const firstThird = bins.slice(0, 4).reduce((a, b) => a + b, 0) / 4;
    const lastThird = bins.slice(8, 12).reduce((a, b) => a + b, 0) / 4;
    expect(lastThird).toBeGreaterThanOrEqual(1.4 * firstThird);

    // Positive linear slope across bins
    const n = bins.length;
    const mx = (n - 1) / 2;
    const my = bins.reduce((a, b) => a + b, 0) / n;
    let slopeNum = 0;
    for (let i = 0; i < n; i++) slopeNum += (i - mx) * (bins[i] - my);
    expect(slopeNum).toBeGreaterThan(0);
  });

  it('multi_peak: exhibits at least 3 local maxima in 20s bins', () => {
    const pcm = buildMultiPeakFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:mp-curve' });
    expect(res.arcType).toBe('multi_peak');

    const bins20 = binEvents(res.charts.EXT, 20000, 130000);
    let localMaxima = 0;
    for (let i = 0; i < bins20.length; i++) {
      const leftOk = i === 0 || bins20[i] >= bins20[i - 1];
      const rightOk = i === bins20.length - 1 || bins20[i] > bins20[i + 1];
      if (leftOk && rightOk && bins20[i] > 0) localMaxima++;
    }
    expect(localMaxima).toBeGreaterThanOrEqual(3);
  });

  it('gentle_flat: zero 4-panel quads and chord events <= 15% of EXT events', () => {
    const pcm = buildGentleFlatFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:gf-curve' });
    expect(res.arcType).toBe('gentle_flat');

    const evs = groupEventsByTime(res.charts.EXT);
    expect(evs.some((e) => e.panels.length >= 4)).toBe(false);
    const chordCount = evs.filter((e) => e.panels.length >= 2).length;
    expect(chordCount / Math.max(1, evs.length)).toBeLessThanOrEqual(0.15);
  });

  it('through_composed: chart event density correlates >= 0.5 with raw fixture onsets', () => {
    const pcm = buildThroughComposedFixture(sampleRate);
    const feat = extractStructureFeaturesFromPcm(pcm, sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, { fileHash: 'sha256:tc-curve' });
    expect(res.arcType).toBe('through_composed');

    const onsetBins = new Array<number>(12).fill(0);
    for (const o of feat.onsets) {
      const idx = Math.floor(o.timeMs / 10000);
      if (idx >= 0 && idx < 12) onsetBins[idx]++;
    }
    const chartBins = binEvents(res.charts.EXT, 10000, 120000);
    expect(pearson(onsetBins, chartBins)).toBeGreaterThanOrEqual(0.5);
  });
});

describe('v4 focus identity, difficulty ceilings, anti-loop & section recall (9.4)', () => {
  const sampleRate = 22050;

  it('produces statistically distinct key-in histograms across all 7 Focus Archetypes on identical audio', () => {
    const pcm = buildClassicWaveFixture(sampleRate);
    const hists = new Map(
      FOCUS_ORDER.map((focus) => {
        const res = generateChartsFromPcm(pcm, sampleRate, {
          focus,
          seed: 7777,
          chordBias: 1.15,
        });
        assertAllErgonomic(res.charts.EXT);
        return [focus, analyzeChartKeyIns(res.charts.EXT)] as const;
      }),
    );

    const share = (focus: (typeof FOCUS_ORDER)[number], num: number) =>
      num / Math.max(1, hists.get(focus)!.events);

    const chordAnthemHeavy = share(
      'chord_anthem',
      hists.get('chord_anthem')!.triple_2l1r +
        hists.get('chord_anthem')!.triple_1l2r +
        hists.get('chord_anthem')!.quad,
    );
    const vocalHeavy = share(
      'vocal_lyrical',
      hists.get('vocal_lyrical')!.triple_2l1r +
        hists.get('vocal_lyrical')!.triple_1l2r +
        hists.get('vocal_lyrical')!.quad,
    );
    expect(chordAnthemHeavy).toBeGreaterThanOrEqual(2 * vocalHeavy);

    const groove1H = share(
      'groove_mixphrase',
      hists.get('groove_mixphrase')!.lh2p + hists.get('groove_mixphrase')!.rh2p,
    );
    const vocal1H = share(
      'vocal_lyrical',
      hists.get('vocal_lyrical')!.lh2p + hists.get('vocal_lyrical')!.rh2p,
    );
    expect(groove1H).toBeGreaterThanOrEqual(2 * vocal1H);

    const vertShares = FOCUS_ORDER.map((f) => ({
      f,
      s: share(f, hists.get(f)!.vert2p),
    }));
    const topVert = [...vertShares].sort((a, b) => b.s - a.s)[0];
    expect(topVert.f).toBe('vertical_stomp');

    const slideShares = FOCUS_ORDER.map((f) => ({
      f,
      s: share(f, hists.get(f)!.single_slide),
    }));
    const topSlide = [...slideShares].sort((a, b) => b.s - a.s)[0];
    expect(topSlide.f).toBe('slide_bloom');
  });

  it('enforces BSC / ADV / EXT difficulty ceilings, single ratios, and full EXT variety', () => {
    const pcm = buildClassicWaveFixture(sampleRate);
    const res = generateChartsFromPcm(pcm, sampleRate, {
      focus: 'flower_symmetry',
      seed: 16301,
      chordBias: 1.15,
    });

    // BSC ceiling
    const bscEvs = groupEventsByTime(res.charts.BSC);
    for (const ev of bscEvs) {
      expect(ev.panels.length).toBeLessThanOrEqual(2);
      if (ev.panels.length === 2) expect(classifyEvent(ev.panels)).toBe('sym2p');
    }
    const bscHist = analyzeChartKeyIns(res.charts.BSC);
    expect(bscHist.single / bscHist.events).toBeGreaterThanOrEqual(0.85);

    // ADV ceiling
    const advHist = analyzeChartKeyIns(res.charts.ADV);
    expect(advHist.lh2p + advHist.rh2p).toBeGreaterThan(0);
    expect(advHist.quad).toBeLessThanOrEqual(3); // max 2 drops + finale
    expect(advHist.single / advHist.events).toBeGreaterThanOrEqual(0.5);
    expect(advHist.single / advHist.events).toBeLessThanOrEqual(0.85);

    // EXT full vocabulary & single share bounds
    const extHist = analyzeChartKeyIns(res.charts.EXT);
    expect(extHist.single / extHist.events).toBeGreaterThanOrEqual(0.35);
    expect(extHist.single / extHist.events).toBeLessThanOrEqual(0.7);

    // Check full EXT vocabulary on plateau (high intensity throughout)
    const plRes = generateChartsFromPcm(buildPlateauFixture(sampleRate), sampleRate, {
      focus: 'flower_symmetry',
      seed: 16301,
      chordBias: 1.2,
    });
    const plHist = analyzeChartKeyIns(plRes.charts.EXT);
    expect(plHist.lh2p).toBeGreaterThan(0);
    expect(plHist.rh2p).toBeGreaterThan(0);
    expect(plHist.xcross2p).toBeGreaterThan(0);
    expect(plHist.triple_2l1r).toBeGreaterThan(0);
    expect(plHist.triple_1l2r).toBeGreaterThan(0);
    const distinctQuads = new Set(
      groupEventsByTime(plRes.charts.EXT)
        .filter((e) => e.panels.length === 4)
        .map((e) => panelSignature(e.panels)),
    );
    expect(distinctQuads.size).toBeGreaterThanOrEqual(3);
  });

  it('打上花火 (96 BPM slide_bloom 180s) eliminates [5,6]<->[4,7] loops and spans all 4 quadrants', () => {
    const pcm = renderFixture(
      [
        { fromSec: 0, toSec: 20, bpm: 96, kickAmp: 0.25, snareAmp: 0, hatAmp: 0, padAmp: 0.06, subdivision: 1 },
        { fromSec: 20, toSec: 60, bpm: 96, kickAmp: 0.5, snareAmp: 0.35, hatAmp: 0.2, padAmp: 0.12, subdivision: 2 },
        { fromSec: 60, toSec: 120, bpm: 96, kickAmp: 1.0, snareAmp: 0.9, hatAmp: 0.55, padAmp: 0.3, subdivision: 2 },
        { fromSec: 120, toSec: 140, bpm: 96, kickAmp: 0.35, snareAmp: 0.1, hatAmp: 0.1, padAmp: 0.08, subdivision: 1 },
        { fromSec: 140, toSec: 170, bpm: 96, kickAmp: 1.0, snareAmp: 0.95, hatAmp: 0.6, padAmp: 0.32, subdivision: 2 },
        { fromSec: 170, toSec: 180, bpm: 96, kickAmp: 0.3, snareAmp: 0, hatAmp: 0, padAmp: 0.05, subdivision: 1 },
      ],
      sampleRate,
    );

    const res = generateChartsFromPcm(pcm, sampleRate, {
      overrideBpm: 96,
      focus: 'slide_bloom',
      seed: 9607,
      chordBias: 1.12,
    });

    const loop = measureLoopiness(res.charts.EXT);
    expect(loop.maxIdenticalRun).toBeLessThanOrEqual(2);
    expect(loop.maxChordIdenticalRun).toBeLessThanOrEqual(1);
    expect(loop.maxPingPongCycles).toBeLessThanOrEqual(1);

    // Verify all 4 quadrants are touched >= 3 times during the 60..120s chorus
    const qSets = [
      new Set([0, 1, 4, 5]),
      new Set([2, 3, 6, 7]),
      new Set([8, 9, 12, 13]),
      new Set([10, 11, 14, 15]),
    ];
    const qHits = [0, 0, 0, 0];
    const chorusSigs: string[] = [];

    for (const ev of groupEventsByTime(res.charts.EXT)) {
      if (ev.timeMs >= 60000 && ev.timeMs <= 120000) {
        chorusSigs.push(panelSignature(ev.panels));
        for (const p of ev.panels) {
          qSets.forEach((qs, qi) => {
            if (qs.has(p)) qHits[qi]++;
          });
        }
      }
    }
    for (const count of qHits) {
      expect(count).toBeGreaterThanOrEqual(3);
    }

    // Old [5,6],[4,7],[5,6],[4,7] trap must NEVER occur
    const joined = chorusSigs.join('|');
    expect(joined).not.toContain('5,6|4,7|5,6|4,7');
    expect(joined).not.toContain('4,7|5,6|4,7|5,6');
    assertAllErgonomic(res.charts.EXT);
  });

  it('section recall: identical recurring loud blocks share high family similarity (>= 0.85) without identical panels', () => {
    const pcm = renderFixture(
      [
        { fromSec: 0, toSec: 30, bpm: 128, kickAmp: 0.35, snareAmp: 0.25, hatAmp: 0.1, padAmp: 0.08, subdivision: 1 },
        { fromSec: 30, toSec: 50, bpm: 128, kickAmp: 1.0, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
        { fromSec: 50, toSec: 90, bpm: 128, kickAmp: 0.35, snareAmp: 0.2, hatAmp: 0.1, padAmp: 0.08, subdivision: 1 },
        { fromSec: 90, toSec: 110, bpm: 128, kickAmp: 1.0, snareAmp: 0.9, hatAmp: 0.6, padAmp: 0.3, subdivision: 2 },
        { fromSec: 110, toSec: 120, bpm: 128, kickAmp: 0.3, snareAmp: 0.1, hatAmp: 0, padAmp: 0.05, subdivision: 1 },
      ],
      sampleRate,
    );

    const feat = extractStructureFeaturesFromPcm(pcm, sampleRate);
    const struct = analyzeSongStructure(feat);

    const sec1 = struct.sections.find((s) => s.startMs <= 35000 && s.endMs >= 45000);
    const sec2 = struct.sections.find((s) => s.startMs <= 95000 && s.endMs >= 105000);
    expect(sec1).toBeDefined();
    expect(sec2).toBeDefined();
    expect(sec1!.clusterId).not.toBeNull();
    expect(sec2!.clusterId).toBe(sec1!.clusterId);
    expect(sec1!.occurrence).toBe(1);
    expect(sec2!.occurrence).toBe(2);

    const res = generateChartsFromPcm(pcm, sampleRate, {
      overrideBpm: 128,
      focus: 'chord_anthem',
      seed: 12809,
    });

    const sliceChart = (fromMs: number, toMs: number): Chart => ({
      difficulty: 'EXT',
      level: res.charts.EXT.level,
      notes: res.charts.EXT.notes.filter((n) => n.timeMs >= fromMs && n.timeMs < toMs),
    });

    const c1 = sliceChart(30000, 50000);
    const c2 = sliceChart(90000, 110000);
    const h1 = analyzeChartKeyIns(c1);
    const h2 = analyzeChartKeyIns(c2);

    const keys = [
      'single',
      'sym2p',
      'xcross2p',
      'vert2p',
      'split2p',
      'lh2p',
      'rh2p',
      'triple_2l1r',
      'triple_1l2r',
      'quad',
    ] as const;
    const v1 = keys.map((k) => h1[k]);
    const v2 = keys.map((k) => h2[k]);
    expect(cosineSim(v1, v2)).toBeGreaterThanOrEqual(0.85);

    const seq1 = groupEventsByTime(c1).map((e) => panelSignature(e.panels));
    const seq2 = groupEventsByTime(c2).map((e) => panelSignature(e.panels));
    expect(seq1).not.toEqual(seq2);
  });
});

describe('v4 built-in arrangements & defaultArrangement regression (9.5)', () => {
  it('defaultArrangement matches the legacy hardcoded bar flags 1:1 for every bar of every recipe', () => {
    for (const entry of BUILT_IN_SONGS) {
      const bars = entry.recipe.bars;
      const arr = defaultArrangement(bars);
      for (let bar = 0; bar < bars; bar++) {
        const sec = sectionAtBar(arr, bar);
        const legacyIntro = bar < 4;
        const legacyBreakdown = bar >= 20 && bar < 24;
        const legacyChorus = (bar >= 12 && bar < 20) || (bar >= 24 && bar < bars - 2);
        const legacyOutro = bar >= bars - 2;
        const legacyEnergy = legacyChorus
          ? 1.0
          : legacyBreakdown
            ? 0.65
            : legacyIntro
              ? 0.72
              : legacyOutro
                ? 0.6
                : 0.85;

        expect(sec.role === 'intro').toBe(legacyIntro);
        expect(sec.role === 'breakdown').toBe(legacyBreakdown);
        expect(sec.role === 'chorus' || sec.role === 'final').toBe(legacyChorus);
        expect(sec.role === 'outro').toBe(legacyOutro);
        expect(sec.energy).toBeCloseTo(legacyEnergy, 6);
      }
    }
  });

  it('built-in EXT charts follow each track’s distinct arrangement arc', () => {
    const eventsPerBar = (songId: string, fromBar: number, toBar: number): number => {
      const entry = BUILT_IN_SONGS.find((s) => s.meta.id === songId)!;
      const barMs = (60000 / entry.recipe.bpm) * 4;
      const fromMs = fromBar * barMs;
      const toMs = toBar * barMs;
      const evs = groupEventsByTime(entry.meta.charts.EXT).filter(
        (e) => e.timeMs >= fromMs && e.timeMs < toMs,
      );
      return evs.length / Math.max(1, toBar - fromBar);
    };

    // 1. morning-ripple (classic_wave): breakdown (20..24) <= 0.6x chorus (12..20)
    expect(eventsPerBar('morning-ripple', 20, 24)).toBeLessThanOrEqual(
      0.6 * eventsPerBar('morning-ripple', 12, 20),
    );

    // 2. pastel-skyway (hot_open): chord events appear inside first 8 bars
    const ps = BUILT_IN_SONGS.find((s) => s.meta.id === 'pastel-skyway')!;
    const psBarMs = (60000 / ps.recipe.bpm) * 4;
    const psEarlyChords = groupEventsByTime(ps.meta.charts.EXT).filter(
      (e) => e.timeMs < 8 * psBarMs && e.panels.length >= 2,
    );
    expect(psEarlyChords.length).toBeGreaterThan(0);

    // 3. knit-prism (slow_burn): final chorus >= 1.4x intro & no dip across bars 12..28
    expect(eventsPerBar('knit-prism', 28, 34)).toBeGreaterThanOrEqual(
      1.4 * eventsPerBar('knit-prism', 1, 4),
    );
    expect(eventsPerBar('knit-prism', 20, 28)).toBeGreaterThanOrEqual(
      eventsPerBar('knit-prism', 12, 20),
    );

    // 4. radiant-overdrive (plateau): section density CV <= 0.25 across active sections
    const roDensities = [
      eventsPerBar('radiant-overdrive', 0, 8),
      eventsPerBar('radiant-overdrive', 8, 20),
      eventsPerBar('radiant-overdrive', 20, 28),
      eventsPerBar('radiant-overdrive', 28, 38),
    ];
    const mean = roDensities.reduce((a, b) => a + b, 0) / roDensities.length;
    const std = Math.sqrt(roDensities.reduce((a, b) => a + (b - mean) ** 2, 0) / roDensities.length);
    expect(std / mean).toBeLessThanOrEqual(0.25);
  });
});
