import type { Chart, Difficulty, JacketPalette, SongMeta } from '../types/game';
import {
  CURRENT_CHART_VERSION,
  getBundledProfileById,
  matchBundledTrackProfile,
} from './bundledTrackCatalog';
import {
  generateChartsFromAudioBuffer,
  summarizeChartChords,
  type ChordBreakdown,
} from './autoBeatmapGenerator';
import { computeAudioFileHash, getVaultPattern, saveVaultPattern } from '../storage/patternVault';

export interface ResolvedTrackPattern {
  fileHash: string;
  title: string;
  artist: string;
  bpm: number;
  offsetMs: number;
  profileId?: string;
  jacket?: JacketPalette;
  charts: Record<Difficulty, Chart>;
  matchSource: 'vault' | 'bundled_profile' | 'v3_onset';
  firstOnsetMs: number;
  extChordBreakdown: ChordBreakdown;
}

export interface ResolvePatternInput {
  rawAudioData: ArrayBuffer;
  decodedBuffer: AudioBuffer;
  filename?: string;
  fallbackTitle: string;
  fallbackArtist: string;
  overrideBpm?: number;
  offsetMs?: number;
  customChartsOverride?: Partial<Record<Difficulty, Chart>> | null;
  forceReanalyze?: boolean;
}

/**
 * Resolves the tuned jubeat chart pattern for any imported music file:
 * 1. Exact SHA-256 content-hash lookup in local Pattern Vault (when the exact same music file
 *    is re-imported, its exact v3 tuned pattern & offset are reused immediately!).
 * 2. Bundled Package Track Catalog match (shipped in the app package with ZERO copyrighted audio —
 *    deterministically reproduces the exact tuned BPM, onset sensitivity, & multi-button choreography
 *    on ANY device when the same song is imported!).
 * 3. v3 Direct Waveform Onset Peak-Locking analysis keyed by SHA-256 hash so even unlisted songs
 *    produce 100% deterministic, drift-free patterns across devices & re-imports.
 */
export async function resolveOrGeneratePattern(
  input: ResolvePatternInput,
): Promise<ResolvedTrackPattern> {
  const fileHash = await computeAudioFileHash(input.rawAudioData);
  const hasManualCharts =
    Boolean(input.customChartsOverride) &&
    Object.keys(input.customChartsOverride ?? {}).length > 0;
  const hasExplicitOffset = typeof input.offsetMs === 'number' && input.offsetMs !== 0;

  // 1. Reuse exact saved v3 pattern from Pattern Vault when the same music file is re-imported
  if (!input.forceReanalyze && !hasManualCharts && !input.overrideBpm && !hasExplicitOffset) {
    const cached = await getVaultPattern(fileHash);
    if (cached && cached.chartVersion >= CURRENT_CHART_VERSION) {
      return {
        fileHash,
        title: cached.title,
        artist: cached.artist,
        bpm: cached.bpm,
        offsetMs: cached.offsetMs,
        profileId: cached.profileId,
        jacket: cached.jacket,
        charts: cached.charts,
        matchSource: 'vault',
        firstOnsetMs: cached.charts.ADV.notes[0]?.timeMs ?? 0,
        extChordBreakdown: summarizeChartChords(cached.charts.EXT),
      };
    }
  }

  // 2. Match against Server/Package Bundled Track Catalog (handles macOS NFD Japanese filenames!)
  const bundled =
    matchBundledTrackProfile(input.filename, input.fallbackTitle, input.fallbackArtist) ??
    getBundledProfileById(undefined);

  const effectiveBpm = input.overrideBpm ?? bundled?.bpm;
  // Preserve any previously tuned per-track offset from Vault if the user did not supply a new one
  const priorVault = await getVaultPattern(fileHash);
  const effectiveOffset = hasExplicitOffset
    ? Math.round(input.offsetMs!)
    : priorVault?.offsetMs ?? 0;

  const analyzed = generateChartsFromAudioBuffer(input.decodedBuffer, {
    overrideBpm: effectiveBpm,
    // Keep chart note timestamps anchored at 0ms acoustic truth; apply track offsetMs cleanly in GameEngine!
    offsetMs: 0,
    style: bundled?.style,
    densityBias: bundled?.densityBias,
    chordBias: bundled?.chordBias,
    maxChordSize: bundled?.maxChordSize,
    preferredQuadFamily: bundled?.preferredQuadFamily,
    onsetSensitivity: bundled?.onsetSensitivity,
    seed: bundled?.patternSeed,
    fileHash,
  });

  const charts: Record<Difficulty, Chart> = hasManualCharts
    ? {
        BSC: input.customChartsOverride?.BSC ?? analyzed.charts.BSC,
        ADV: input.customChartsOverride?.ADV ?? analyzed.charts.ADV,
        EXT: input.customChartsOverride?.EXT ?? analyzed.charts.EXT,
      }
    : analyzed.charts;

  const title = bundled ? bundled.title : input.fallbackTitle;
  const artist = bundled ? bundled.artist : input.fallbackArtist;
  const bpm = effectiveBpm ?? analyzed.estimatedBpm;

  // 3. Persist in local Pattern Vault keyed by SHA-256 audio file hash
  await saveVaultPattern({
    fileHash,
    chartVersion: CURRENT_CHART_VERSION,
    title,
    artist,
    bpm,
    offsetMs: effectiveOffset,
    profileId: bundled?.id,
    jacket: bundled?.jacket,
    charts,
    updatedAt: Date.now(),
  });

  return {
    fileHash,
    title,
    artist,
    bpm,
    offsetMs: effectiveOffset,
    profileId: bundled?.id,
    jacket: bundled?.jacket,
    charts,
    matchSource: bundled ? 'bundled_profile' : 'v3_onset',
    firstOnsetMs: charts.ADV.notes[0]?.timeMs ?? analyzed.firstOnsetMs,
    extChordBreakdown: summarizeChartChords(charts.EXT),
  };
}

/**
 * Updates a song's saved per-track timing offset in Pattern Vault so re-importing the same file
 * automatically preserves the player's tuned beat sync!
 */
export async function updateVaultTrackOffset(fileHash: string, offsetMs: number): Promise<void> {
  const existing = await getVaultPattern(fileHash);
  if (!existing) return;
  await saveVaultPattern({
    ...existing,
    offsetMs: Math.round(offsetMs),
    updatedAt: Date.now(),
  });
}

export function applyResolvedPatternToMeta(
  existing: SongMeta,
  resolved: ResolvedTrackPattern,
  durationMs: number,
): SongMeta {
  return {
    ...existing,
    title: resolved.title,
    artist: resolved.artist,
    bpm: resolved.bpm,
    durationMs,
    offsetMs: resolved.offsetMs,
    fileHash: resolved.fileHash,
    chartVersion: CURRENT_CHART_VERSION,
    patternProfileId: resolved.profileId,
    jacket: resolved.jacket ?? existing.jacket,
    charts: resolved.charts,
  };
}
