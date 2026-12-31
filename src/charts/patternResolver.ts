import type { Chart, Difficulty, JacketPalette, SongMeta } from '../types/game';
import {
  CURRENT_CHART_VERSION,
  getBundledProfileById,
  matchBundledTrackProfile,
} from './bundledTrackCatalog';
import { generateChartsFromAudioBuffer } from './autoBeatmapGenerator';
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
  matchSource: 'vault' | 'bundled_profile' | 'v2_analysis';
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
 * Resolves the best jubeat chart pattern for an audio file:
 * 1. Exact SHA-256 content-hash lookup in Pattern Vault (restores exact same pattern when the same music file is re-imported!).
 * 2. Bundled Package Track Catalog match (applies verified exact BPM, clean title/artist & curated choreography style).
 * 3. v2 Multi-Band Musical Pattern Engine analysis, automatically cached by SHA-256 hash for instant future re-imports.
 */
export async function resolveOrGeneratePattern(
  input: ResolvePatternInput,
): Promise<ResolvedTrackPattern> {
  const fileHash = await computeAudioFileHash(input.rawAudioData);
  const hasManualCharts =
    Boolean(input.customChartsOverride) &&
    Object.keys(input.customChartsOverride ?? {}).length > 0;

  // 1. Reuse exact saved pattern from Pattern Vault when the same music file is re-imported
  if (!input.forceReanalyze && !hasManualCharts) {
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
      };
    }
  }

  // 2. Match against Bundled Package Track Catalog (handles macOS NFD Japanese filenames too!)
  const bundled =
    matchBundledTrackProfile(input.filename, input.fallbackTitle, input.fallbackArtist) ??
    getBundledProfileById(undefined);

  const effectiveBpm = input.overrideBpm ?? bundled?.bpm;
  const effectiveOffset = input.offsetMs ?? 0;

  const analyzed = generateChartsFromAudioBuffer(input.decodedBuffer, {
    overrideBpm: effectiveBpm,
    offsetMs: effectiveOffset,
    style: bundled?.style,
    densityBias: bundled?.densityBias,
    seed: bundled?.patternSeed,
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

  // 3. Persist in Pattern Vault keyed by SHA-256 audio file hash
  await saveVaultPattern({
    fileHash,
    chartVersion: CURRENT_CHART_VERSION,
    title,
    artist,
    bpm,
    offsetMs: hasManualCharts ? effectiveOffset : 0,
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
    offsetMs: hasManualCharts ? effectiveOffset : 0,
    profileId: bundled?.id,
    jacket: bundled?.jacket,
    charts,
    matchSource: bundled ? 'bundled_profile' : 'v2_analysis',
  };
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
