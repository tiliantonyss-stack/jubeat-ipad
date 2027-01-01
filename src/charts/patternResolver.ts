import type {
  ArcArchetype,
  Chart,
  ChartFocusType,
  Difficulty,
  JacketPalette,
  SongMeta,
  StructureSummary,
} from '../types/game';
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
  focusType: ChartFocusType;
  focusOverride?: ChartFocusType;
  arcType: ArcArchetype;
  arcConfidence: number;
  structure?: StructureSummary;
  jacket?: JacketPalette;
  charts: Record<Difficulty, Chart>;
  matchSource: 'vault' | 'bundled_profile' | 'v4_onset';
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
  /** User-selected Pattern Style override: null explicitly clears back to Auto; undefined leaves existing/default */
  focusOverride?: ChartFocusType | null;
  customChartsOverride?: Partial<Record<Difficulty, Chart>> | null;
  forceReanalyze?: boolean;
}

/**
 * Pure helper implementing focus resolution priority:
 * explicit focusOverride -> vault focusOverride (unless cleared by null) -> bundled focusType -> auto-detect (undefined).
 */
export function resolveEffectiveFocus(
  inputOverride: ChartFocusType | null | undefined,
  vaultOverride: ChartFocusType | undefined,
  bundledFocus: ChartFocusType | undefined,
): { effectiveFocus: ChartFocusType | undefined; persistedOverride: ChartFocusType | undefined } {
  if (inputOverride === null) {
    return { effectiveFocus: bundledFocus, persistedOverride: undefined };
  }
  if (inputOverride !== undefined) {
    return { effectiveFocus: inputOverride, persistedOverride: inputOverride };
  }
  if (vaultOverride !== undefined) {
    return { effectiveFocus: vaultOverride, persistedOverride: vaultOverride };
  }
  return { effectiveFocus: bundledFocus, persistedOverride: undefined };
}

/**
 * Resolves the tuned v4 jubeat chart pattern for any imported music file:
 * 1. Exact SHA-256 content-hash lookup in local Pattern Vault (restores exact v4 pattern, offset, & focus override).
 * 2. Bundled Package Track Catalog match (applies tuned BPM, focusType, soft arcPrior, & multi-button parameters).
 * 3. v4 Direct Waveform Onset Peak-Locking + Adaptive Song Structure + Acoustic Focus analysis.
 */
export async function resolveOrGeneratePattern(
  input: ResolvePatternInput,
): Promise<ResolvedTrackPattern> {
  const fileHash = await computeAudioFileHash(input.rawAudioData);
  const hasManualCharts =
    Boolean(input.customChartsOverride) &&
    Object.keys(input.customChartsOverride ?? {}).length > 0;
  const hasExplicitOffset = typeof input.offsetMs === 'number' && input.offsetMs !== 0;

  const priorVault = await getVaultPattern(fileHash);
  const overrideChanged =
    input.focusOverride !== undefined &&
    (input.focusOverride ?? undefined) !== priorVault?.focusOverride;

  // 1. Reuse exact saved v4 pattern from Pattern Vault when the same music file is re-imported
  if (
    !input.forceReanalyze &&
    !hasManualCharts &&
    !input.overrideBpm &&
    !hasExplicitOffset &&
    !overrideChanged &&
    priorVault &&
    priorVault.chartVersion >= CURRENT_CHART_VERSION &&
    priorVault.focusType &&
    priorVault.arcType
  ) {
    return {
      fileHash,
      title: priorVault.title,
      artist: priorVault.artist,
      bpm: priorVault.bpm,
      offsetMs: priorVault.offsetMs,
      profileId: priorVault.profileId,
      focusType: priorVault.focusType,
      focusOverride: priorVault.focusOverride,
      arcType: priorVault.arcType,
      arcConfidence: priorVault.arcConfidence ?? 0,
      structure: priorVault.structure,
      jacket: priorVault.jacket,
      charts: priorVault.charts,
      matchSource: 'vault',
      firstOnsetMs: priorVault.charts.ADV.notes[0]?.timeMs ?? 0,
      extChordBreakdown: summarizeChartChords(priorVault.charts.EXT),
    };
  }

  // 2. Match against Server/Package Bundled Track Catalog
  const bundled =
    matchBundledTrackProfile(input.filename, input.fallbackTitle, input.fallbackArtist) ??
    getBundledProfileById(priorVault?.profileId);

  const effectiveBpm = input.overrideBpm ?? bundled?.bpm;
  const effectiveOffset = hasExplicitOffset
    ? Math.round(input.offsetMs!)
    : priorVault?.offsetMs ?? 0;

  const { effectiveFocus, persistedOverride } = resolveEffectiveFocus(
    input.focusOverride,
    priorVault?.focusOverride,
    bundled?.focusType,
  );

  const analyzed = generateChartsFromAudioBuffer(input.decodedBuffer, {
    overrideBpm: effectiveBpm,
    offsetMs: 0,
    focus: effectiveFocus,
    arcPrior: bundled?.arcPrior,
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
    focusType: analyzed.focusType,
    focusOverride: persistedOverride,
    arcType: analyzed.arcType,
    arcConfidence: analyzed.arcConfidence,
    structure: analyzed.structure,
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
    focusType: analyzed.focusType,
    focusOverride: persistedOverride,
    arcType: analyzed.arcType,
    arcConfidence: analyzed.arcConfidence,
    structure: analyzed.structure,
    jacket: bundled?.jacket,
    charts,
    matchSource: bundled ? 'bundled_profile' : 'v4_onset',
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
    focusType: resolved.focusType,
    arcType: resolved.arcType,
    arcConfidence: resolved.arcConfidence,
    structure: resolved.structure,
    jacket: resolved.jacket ?? existing.jacket,
    charts: resolved.charts,
  };
}
