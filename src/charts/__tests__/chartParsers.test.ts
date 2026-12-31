import { describe, expect, it } from 'vitest';
import { BUILT_IN_SONGS } from '../builtInSongs';
import { parseChartAuto, parseJsonChart, parseMemoChart } from '../chartParsers';
import { generateChartsFromPcm } from '../autoBeatmapGenerator';
import { matchBundledTrackProfile } from '../bundledTrackCatalog';
import { computeAudioFileHash } from '../../storage/patternVault';
import { pairBatchFiles, parseTrackFilename } from '../../ui/batchImportUtils';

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
    // At 120 BPM, 1 beat = 500ms, 4 slots per beat = 125ms per slot:
    // ① at beat 0 slot 0 (0ms) -> panels 0 and 3 (chord!)
    // ② at beat 0 slot 2 (250ms) -> panel 5
    // ③ at beat 2 slot 0 (1000ms) -> panel 10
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

describe('built-in songs integrity', () => {
  it('ships 4 built-in songs with sorted valid BSC/ADV/EXT charts', () => {
    expect(BUILT_IN_SONGS).toHaveLength(4);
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
      }
      // Note density should scale up from BSC -> ADV -> EXT
      expect(entry.meta.charts.ADV.notes.length).toBeGreaterThan(
        entry.meta.charts.BSC.notes.length,
      );
      expect(entry.meta.charts.EXT.notes.length).toBeGreaterThan(
        entry.meta.charts.ADV.notes.length,
      );
    }
  });
});

describe('auto-beatmap generator', () => {
  it('detects beats from a synthetic 120 BPM pulse waveform and generates BSC/ADV/EXT charts', () => {
    const sampleRate = 22050;
    const durationSec = 12;
    const samples = new Float32Array(sampleRate * durationSec);

    // Inject crisp 120 BPM (0.5s) pulses with short decaying bursts
    for (let beat = 1; beat < 22; beat++) {
      const startSample = Math.floor(beat * 0.5 * sampleRate);
      for (let i = 0; i < 600 && startSample + i < samples.length; i++) {
        samples[startSample + i] = Math.sin(i * 0.12) * Math.exp(-i / 180) * 0.9;
      }
    }

    const result = generateChartsFromPcm(samples, sampleRate);
    expect(result.estimatedBpm).toBeGreaterThanOrEqual(116);
    expect(result.estimatedBpm).toBeLessThanOrEqual(124);
    expect(result.charts.BSC.notes.length).toBeGreaterThan(5);
    expect(result.charts.ADV.notes.length).toBeGreaterThanOrEqual(result.charts.BSC.notes.length);
    expect(result.charts.EXT.notes.length).toBeGreaterThanOrEqual(result.charts.ADV.notes.length);

    for (const diff of ['BSC', 'ADV', 'EXT'] as const) {
      for (const n of result.charts[diff].notes) {
        expect(n.panel).toBeGreaterThanOrEqual(0);
        expect(n.panel).toBeLessThanOrEqual(15);
      }
    }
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
    // NFD decomposed forms matching real macOS filenames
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

  it('produces deterministic SHA-256 file hashes and identical v2 charts for the same audio', async () => {
    const raw = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).buffer;
    const h1 = await computeAudioFileHash(raw);
    const h2 = await computeAudioFileHash(raw.slice(0));
    expect(h1).toBe(h2);
    expect(h1.length).toBeGreaterThan(20);

    const sampleRate = 22050;
    const samples = new Float32Array(sampleRate * 10);
    for (let b = 1; b < 20; b++) {
      const idx = Math.floor(b * 0.45 * sampleRate);
      for (let i = 0; i < 400 && idx + i < samples.length; i++) {
        samples[idx + i] = Math.sin(i * 0.1) * Math.exp(-i / 140);
      }
    }
    const run1 = generateChartsFromPcm(samples, sampleRate, { overrideBpm: 149, style: 'groove_clap', seed: 14906 });
    const run2 = generateChartsFromPcm(samples, sampleRate, { overrideBpm: 149, style: 'groove_clap', seed: 14906 });
    expect(run1.charts.EXT.notes).toEqual(run2.charts.EXT.notes);
    // Verify realistic arcade note density cap (not 4000+ spam!)
    expect(run1.charts.EXT.notes.length).toBeLessThan(80);
  });
});
