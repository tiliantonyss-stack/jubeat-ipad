import { describe, expect, it } from 'vitest';
import { BUILT_IN_SONGS } from '../builtInSongs';
import { parseChartAuto, parseJsonChart, parseMemoChart } from '../chartParsers';
import { generateChartsFromPcm, summarizeChartChords } from '../autoBeatmapGenerator';
import { matchBundledTrackProfile } from '../bundledTrackCatalog';
import { resolveEffectiveFocus } from '../patternResolver';
import { computeAudioFileHash } from '../../storage/patternVault';
import { pairBatchFiles, parseTrackFilename } from '../../ui/batchImportUtils';
import { isSongTuned } from '../../ui/songSelectView';

function assertErgonomicChords(notes: { timeMs: number; panel: number }[]): void {
  const byTime = new Map<number, number[]>();
  for (const n of notes) {
    const arr = byTime.get(n.timeMs) ?? [];
    arr.push(n.panel);
    byTime.set(n.timeMs, arr);
  }
  for (const panels of byTime.values()) {
    // No duplicate panel at the same timestamp
    expect(new Set(panels).size).toBe(panels.length);
    if (panels.length >= 3) {
      // Ergonomic Two-Hand iPad Rule: max 2 panels on left hand (cols 0..1), max 2 on right (cols 2..3)
      const leftCount = panels.filter((p) => p % 4 <= 1).length;
      const rightCount = panels.filter((p) => p % 4 >= 2).length;
      expect(leftCount).toBeLessThanOrEqual(2);
      expect(rightCount).toBeLessThanOrEqual(2);
    }
  }
}

describe('JSON chart parser', () => {
  it('parses single-chart JSON and sorts notes chronologically', () => {
    const raw = JSON.stringify({
      title: 'Test Song',
      artist: 'Tester',
      bpm: 140,
      difficulty: 'ADV',
      level: 6,
      notes: [
        { timeMs: 1200, panel: 15 },
        { timeMs: 500, panel: 0 },
        { timeMs: 500, panel: 3 },
      ],
    });

    const parsed = parseJsonChart(raw);
    expect(parsed.title).toBe('Test Song');
    expect(parsed.bpm).toBe(140);
    expect(parsed.charts.ADV?.level).toBe(6);
    expect(parsed.charts.ADV?.notes.map((n) => [n.timeMs, n.panel])).toEqual([
      [500, 0],
      [500, 3],
      [1200, 15],
    ]);
  });

  it('rejects out-of-range panel indices', () => {
    const bad = JSON.stringify({
      notes: [{ timeMs: 500, panel: 16 }],
    });
    expect(() => parseJsonChart(bad)).toThrow(/invalid panel/i);
  });
});

describe('jubeat Memo chart parser', () => {
  it('parses circled-number 4x4 grids, chords, and rhythm bars', () => {
    const memo = `
t=120
o=0
diff=EXT
level=8

①□□① |①-②-|
□②□□ |----|
□□③□ |③---|
□□□□ |----|
`;
    const parsed = parseMemoChart(memo);
    expect(parsed.bpm).toBe(120);
    const notes = parsed.charts.EXT?.notes ?? [];
    expect(notes.map((n) => [n.timeMs, n.panel])).toEqual([
      [0, 0],
      [0, 3],
      [250, 5],
      [1000, 10],
    ]);
  });

  it('auto-detects JSON vs Memo format', () => {
    const memo = `t=150\n1... |1---|\n.... |----|\n.... |----|\n.... |----|`;
    const parsed = parseChartAuto(memo);
    expect(parsed.bpm).toBe(150);
    expect(parsed.charts.EXT?.notes).toHaveLength(1);
    expect(parsed.charts.EXT?.notes[0].panel).toBe(0);
  });
});

describe('built-in songs integrity & authentic multi-button patterns', () => {
  it('ships 5 built-in songs with sorted valid BSC/ADV/EXT charts and ergonomic 2/3/4-button chords', () => {
    expect(BUILT_IN_SONGS).toHaveLength(5);
    for (const entry of BUILT_IN_SONGS) {
      for (const diff of ['BSC', 'ADV', 'EXT'] as const) {
        const chart = entry.meta.charts[diff];
        expect(chart.notes.length).toBeGreaterThan(20);
        let prevTime = -1;
        for (const n of chart.notes) {
          expect(n.panel).toBeGreaterThanOrEqual(0);
          expect(n.panel).toBeLessThanOrEqual(15);
          expect(n.timeMs).toBeGreaterThanOrEqual(prevTime);
          prevTime = n.timeMs;
        }
        assertErgonomicChords(chart.notes);
      }

      // Note density scales up cleanly from BSC -> ADV -> EXT
      expect(entry.meta.charts.ADV.notes.length).toBeGreaterThan(
        entry.meta.charts.BSC.notes.length,
      );
      expect(entry.meta.charts.EXT.notes.length).toBeGreaterThan(
        entry.meta.charts.ADV.notes.length,
      );

      const extChords = summarizeChartChords(entry.meta.charts.EXT);
      const advChords = summarizeChartChords(entry.meta.charts.ADV);

      if (entry.meta.focusType === 'vocal_lyrical') {
        // Lyrical ballads emphasize expressive singles & clean 2P accents
        expect(extChords.double).toBeGreaterThan(5);
        expect(advChords.double).toBeGreaterThan(2);
      } else {
        // Authentic simultaneous press variety in EXT (2P, 3P, and 4P!)
        expect(extChords.double).toBeGreaterThan(10);
        expect(extChords.triple).toBeGreaterThan(2);
        expect(extChords.quad).toBeGreaterThan(2);

        // ADV also includes 2P pairs and 3P chorus drops
        expect(advChords.double).toBeGreaterThan(5);
        expect(advChords.triple).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe('v3/v4 direct onset-locked auto-beatmap generator', () => {
  it('locks notes directly onto real audio transients within ±12ms despite silent intro & tempo change', () => {
    const sampleRate = 22050;
    const durationSec = 44;
    const samples = new Float32Array(sampleRate * durationSec);

    // 1.5s YouTube-style silent intro, then 120 BPM (500ms) for 10s, then tempo jump to 150 BPM (400ms) for 30s!
    const truePulseTimesMs: number[] = [];
    for (let t = 1500; t < 11500; t += 500) truePulseTimesMs.push(t);
    for (let t = 12000; t < 42400; t += 400) truePulseTimesMs.push(t);

    // Add a steady 440Hz chorus synth pad in the loud half (12.0s..42.0s) with smooth fade-out
    const padStart = Math.floor(12 * sampleRate);
    const padEnd = Math.floor(42 * sampleRate);
    for (let i = padStart; i < padEnd; i++) {
      const t = i / sampleRate;
      const fadeOut = i > padEnd - 2205 ? (padEnd - i) / 2205 : 1;
      samples[i] += Math.sin(2 * Math.PI * 440 * t) * 0.25 * fadeOut;
    }

    for (let idx = 0; idx < truePulseTimesMs.length; idx++) {
      const tMs = truePulseTimesMs[idx];
      const startSample = Math.floor((tMs / 1000) * sampleRate);
      // Higher energy & full-band punch in loud half so TierController legitimately ramps to T4!
      const isLoud = tMs >= 12000;
      const amp = isLoud ? 0.95 : 0.4;
      const burstLen = isLoud ? 1600 : 650;
      const decay = isLoud ? 340 : 170;
      for (let i = 0; i < burstLen && startSample + i < samples.length; i++) {
        const env = Math.exp(-i / decay) * amp;
        const body = isLoud
          ? 0.45 * Math.sin(i * 0.04) + 0.35 * Math.sin(i * 0.14) + 0.35 * Math.sin(i * 0.95)
          : Math.sin(i * 0.12);
        samples[startSample + i] = Math.max(-1, Math.min(1, samples[startSample + i] + body * env));
      }
    }

    const result = generateChartsFromPcm(samples, sampleRate, {
      fileHash: 'sha256:test-tempo-drift-song',
      chordBias: 1.2,
    });

    expect(result.charts.BSC.notes.length).toBeGreaterThan(10);
    expect(result.charts.ADV.notes.length).toBeGreaterThanOrEqual(result.charts.BSC.notes.length);
    expect(result.charts.EXT.notes.length).toBeGreaterThanOrEqual(result.charts.ADV.notes.length);

    // EVERY placed note across BSC/ADV/EXT must land within ±12ms of an actual sound pulse (zero drift!)
    for (const diff of ['BSC', 'ADV', 'EXT'] as const) {
      assertErgonomicChords(result.charts[diff].notes);
      for (const n of result.charts[diff].notes) {
        expect(n.panel).toBeGreaterThanOrEqual(0);
        expect(n.panel).toBeLessThanOrEqual(15);
        const nearestErr = Math.min(...truePulseTimesMs.map((pt) => Math.abs(n.timeMs - pt)));
        expect(nearestErr).toBeLessThanOrEqual(12);
      }
    }

    // Verify authentic 2-, 3-, and 4-button chords appear in v3 EXT analysis
    expect(result.extChordBreakdown.double).toBeGreaterThan(0);
    expect(result.extChordBreakdown.triple).toBeGreaterThan(0);
    expect(result.extChordBreakdown.quad).toBeGreaterThan(0);
  });
});

describe('batch import filename parsing and pairing', () => {
  it('splits Artist - Title filenames and handles plain titles', () => {
    expect(parseTrackFilename('YOASOBI - 怪物.mp3')).toEqual({
      baseName: 'YOASOBI - 怪物',
      artist: 'YOASOBI',
      title: '怪物',
    });
    expect(parseTrackFilename('打上花火.mp4', 'My Library')).toEqual({
      baseName: '打上花火',
      artist: 'My Library',
      title: '打上花火',
    });
  });

  it('pairs audio/mp4 files with matching chart files and ignores unsupported files', () => {
    const mockFiles = [
      { name: 'YOASOBI - 怪物.mp3', type: 'audio/mpeg' },
      { name: 'YOASOBI - 怪物.txt', type: 'text/plain' },
      { name: 'APT.mp4', type: 'video/mp4' },
      { name: 'cover.png', type: 'image/png' },
    ];
    const { items, ignoredCount } = pairBatchFiles(mockFiles);
    expect(ignoredCount).toBe(1);
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe('怪物');
    expect(items[0].artist).toBe('YOASOBI');
    expect(items[0].chartFile?.name).toBe('YOASOBI - 怪物.txt');
    expect(items[1].title).toBe('APT');
    expect(items[1].chartFile).toBeNull();
  });
});

describe('bundled track catalog & deterministic SHA-256 pattern matching', () => {
  it('matches all 9 curated tracks including macOS NFD decomposed Japanese filenames', () => {
    expect(matchBundledTrackProfile('菅田將暉 - まちか\u3099いさか\u3099し(Lyrics).mp4')?.id).toBe('machigaisagashi');
    expect(matchBundledTrackProfile('あなたた\u3099け見つめてる (2019 Remastered) - Maki Ohguro.mp4')?.bpm).toBe(148);
    expect(matchBundledTrackProfile('ROSE\u0301 & Bruno Mars - APT. (Official Music Video).mp4')?.bpm).toBe(149);
    expect(matchBundledTrackProfile('KING RECORDS - 「残酷な天使のテーセ\u3099」.mp4')?.bpm).toBe(128);
    expect(matchBundledTrackProfile('凛として咲く花の如く.mp3')?.bpm).toBe(163);
    expect(matchBundledTrackProfile('怪物 (Monster) - YOASOBI.mp4')?.bpm).toBe(170);
    expect(matchBundledTrackProfile('DAOKO × 米津玄師『打上花火』.mp4')?.bpm).toBe(96);
    expect(matchBundledTrackProfile('突撃ラフ\u3099ハート FIRE BOMBER.mp4')?.bpm).toBe(170);
    expect(matchBundledTrackProfile('檄!帝国華撃団.mp4')?.bpm).toBe(142);
  });

  it('produces deterministic SHA-256 file hashes and identical v3 charts for the same audio across devices', async () => {
    const raw = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).buffer;
    const h1 = await computeAudioFileHash(raw);
    const h2 = await computeAudioFileHash(raw.slice(0));
    expect(h1).toBe(h2);
    expect(h1.length).toBeGreaterThan(20);

    const sampleRate = 22050;
    const samples = new Float32Array(sampleRate * 14);
    for (let b = 1; b < 28; b++) {
      const idx = Math.floor(b * 0.45 * sampleRate);
      for (let i = 0; i < 400 && idx + i < samples.length; i++) {
        samples[idx + i] = Math.sin(i * 0.1) * Math.exp(-i / 140) * (b > 14 ? 0.9 : 0.5);
      }
    }
    const run1 = generateChartsFromPcm(samples, sampleRate, {
      overrideBpm: 149,
      style: 'groove_clap',
      seed: 14906,
      fileHash: h1,
    });
    const run2 = generateChartsFromPcm(samples, sampleRate, {
      overrideBpm: 149,
      style: 'groove_clap',
      seed: 14906,
      fileHash: h2,
    });
    expect(run1.charts.BSC.notes).toEqual(run2.charts.BSC.notes);
    expect(run1.charts.ADV.notes).toEqual(run2.charts.ADV.notes);
    expect(run1.charts.EXT.notes).toEqual(run2.charts.EXT.notes);
    // Even without a bundled seed, identical fileHash yields identical charts!
    const unseeded1 = generateChartsFromPcm(samples, sampleRate, { fileHash: h1 });
    const unseeded2 = generateChartsFromPcm(samples, sampleRate, { fileHash: h2 });
    expect(unseeded1.charts.EXT.notes).toEqual(unseeded2.charts.EXT.notes);
  });

  it('marks built-in, server-packaged, and user-offset-tuned tracks as Tuned, while leaving unlisted untuned tracks unmarked', () => {
    const sampleCharts = BUILT_IN_SONGS[0].meta.charts;
    const baseJacket = BUILT_IN_SONGS[0].meta.jacket;

    // 1. Built-in tracks are tuned
    expect(isSongTuned(BUILT_IN_SONGS[0].meta)).toBe(true);

    // 2. Server-packaged custom track is tuned
    expect(
      isSongTuned({
        id: 'custom-apt',
        title: 'APT.',
        artist: 'ROSÉ & Bruno Mars',
        bpm: 149,
        durationMs: 170000,
        offsetMs: 0,
        source: 'custom',
        patternProfileId: 'apt',
        jacket: baseJacket,
        charts: sampleCharts,
      }),
    ).toBe(true);

    // 3. Unlisted custom track with user-saved sync offset is tuned
    expect(
      isSongTuned({
        id: 'custom-user-tuned',
        title: 'My Random Song',
        artist: 'Indie Band',
        bpm: 128,
        durationMs: 180000,
        offsetMs: 25,
        source: 'custom',
        jacket: baseJacket,
        charts: sampleCharts,
      }),
    ).toBe(true);

    // 4. Unlisted untuned custom track is NOT marked Tuned
    expect(
      isSongTuned({
        id: 'custom-random',
        title: 'My Random Song',
        artist: 'Indie Band',
        bpm: 128,
        durationMs: 180000,
        offsetMs: 0,
        source: 'custom',
        jacket: baseJacket,
        charts: sampleCharts,
      }),
    ).toBe(false);
  });

  it('resolves Pattern Style override priority: explicit override > vault override > bundled > auto, and null clears override (T8)', () => {
    // Explicit override beats vault and bundled
    expect(resolveEffectiveFocus('vertical_stomp', 'groove_mixphrase', 'slide_bloom')).toEqual({
      effectiveFocus: 'vertical_stomp',
      persistedOverride: 'vertical_stomp',
    });
    // Clearing with null drops vault override and falls back to bundled (or auto undefined)
    expect(resolveEffectiveFocus(null, 'groove_mixphrase', 'slide_bloom')).toEqual({
      effectiveFocus: 'slide_bloom',
      persistedOverride: undefined,
    });
    expect(resolveEffectiveFocus(null, 'groove_mixphrase', undefined)).toEqual({
      effectiveFocus: undefined,
      persistedOverride: undefined,
    });
    // Unspecified preserves vault override
    expect(resolveEffectiveFocus(undefined, 'chord_anthem', 'slide_bloom')).toEqual({
      effectiveFocus: 'chord_anthem',
      persistedOverride: 'chord_anthem',
    });
    // No override uses bundled
    expect(resolveEffectiveFocus(undefined, undefined, 'flower_symmetry')).toEqual({
      effectiveFocus: 'flower_symmetry',
      persistedOverride: undefined,
    });
  });
});
