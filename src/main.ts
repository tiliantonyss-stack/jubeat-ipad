import './styles/main.css';
import type { Difficulty, MarkerSkin, PlayMode, PlayResult, SongMeta, UserSettings } from './types/game';
import { AudioEngine, type PreviewAudioState } from './audio/audioEngine';
import { renderAcousticTrack } from './audio/acousticTrackSynthesizer';
import { renderSynthTrack } from './audio/trackSynthesizer';
import { BUILT_IN_SONGS, getBuiltInAcousticSpec, getBuiltInRecipe } from './charts/builtInSongs';
import { CURRENT_CHART_VERSION } from './charts/bundledTrackCatalog';
import {
  applyResolvedPatternToMeta,
  resolveOrGeneratePattern,
  updateVaultTrackOffset,
} from './charts/patternResolver';
import { loadSettings, saveSettings } from './storage/settingsStore';
import {
  deleteCustomSong,
  getCustomSong,
  listCustomSongMetas,
  saveCustomSong,
} from './storage/customSongDb';
import { renderSongSelectView, type SongSelectHandle } from './ui/songSelectView';
import { mountGameplayView, type GameplayViewHandle } from './ui/gameplayView';
import { renderResultView } from './ui/resultView';
import { openSettingsModal } from './ui/settingsModal';
import { openImportModal } from './ui/importModal';

const appEl = document.querySelector<HTMLElement>('#app')!;
const audio = new AudioEngine();
let settings: UserSettings = loadSettings();
audio.setVolumes(settings.musicVolume, settings.sfxVolume);

let customSongs: SongMeta[] = [];

/**
 * Strict single-entry AudioBuffer cache (keeps ONLY the active/last-played custom song in RAM
 * so iPad Safari never accumulates ~700MB of decoded PCM across multi-song libraries).
 */
let cachedCustomBufferId: string | null = null;
let cachedCustomBuffer: AudioBuffer | null = null;

function getCachedCustomBuffer(songId: string): AudioBuffer | null {
  return cachedCustomBufferId === songId ? cachedCustomBuffer : null;
}

function setCachedCustomBuffer(songId: string, buffer: AudioBuffer): void {
  cachedCustomBufferId = songId;
  cachedCustomBuffer = buffer;
}

function clearCachedCustomBuffer(songId?: string): void {
  if (!songId || cachedCustomBufferId === songId) {
    cachedCustomBufferId = null;
    cachedCustomBuffer = null;
  }
}

/**
 * Small LRU media Blob URL cache (max 4 entries) for instant Song Select demo previews
 * without retaining every imported song's binary file in memory at startup.
 */
const MAX_MEDIA_URL_CACHE = 4;
const customMediaUrlCache = new Map<string, string>();
let activeMediaUrlSongId: string | null = null;

function setCachedMediaUrl(songId: string, url: string): void {
  if (customMediaUrlCache.has(songId)) {
    const prev = customMediaUrlCache.get(songId)!;
    if (prev !== url) URL.revokeObjectURL(prev);
    customMediaUrlCache.delete(songId);
  }
  customMediaUrlCache.set(songId, url);
  while (customMediaUrlCache.size > MAX_MEDIA_URL_CACHE) {
    const oldestKey = Array.from(customMediaUrlCache.keys()).find(
      (k) => k !== songId && k !== activeMediaUrlSongId,
    );
    if (!oldestKey) break;
    const oldUrl = customMediaUrlCache.get(oldestKey);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    customMediaUrlCache.delete(oldestKey);
  }
}

function clearCachedMediaUrl(songId: string): void {
  const oldUrl = customMediaUrlCache.get(songId);
  if (oldUrl) {
    URL.revokeObjectURL(oldUrl);
    customMediaUrlCache.delete(songId);
  }
}

let selectedSongId = BUILT_IN_SONGS[0].meta.id;
let selectedDifficulty: Difficulty = 'ADV';
let activeGameplay: GameplayViewHandle | null = null;
let gameplayStarting = false;
let activeSongSelect: SongSelectHandle | null = null;
let previewRequestId = 0;
let previewSongId: string | null = null;
let previewState: PreviewAudioState = 'idle';
let backgroundTaskLabel: string | null = null;
let backgroundUpgradeRunning = false;

function setDemoStatus(songId: string | null, state: PreviewAudioState): void {
  previewSongId = songId;
  previewState = state;
  activeSongSelect?.setPreviewStatus(songId, state);
}

function setBackgroundStatus(label: string | null): void {
  backgroundTaskLabel = label;
  activeSongSelect?.setBackgroundTaskLabel(label);
}

audio.onPreviewStateChange((state) => {
  if (state === 'idle') {
    setDemoStatus(null, 'idle');
  } else if (previewSongId) {
    setDemoStatus(previewSongId, state);
  }
});

function getAllSongs(): SongMeta[] {
  return [...BUILT_IN_SONGS.map((s) => s.meta), ...customSongs];
}

function showLoading(message: string): () => void {
  const el = document.createElement('div');
  el.className = 'loading-overlay';
  const spinner = document.createElement('div');
  spinner.className = 'spinner';
  const text = document.createElement('div');
  text.textContent = message;
  el.append(spinner, text);
  document.body.appendChild(el);
  return () => el.remove();
}

/**
 * Full decoded AudioBuffer asset (used for sample-exact gameplay playback).
 */
async function resolveAudioAsset(
  song: SongMeta,
): Promise<{ buffer: AudioBuffer; mediaUrl?: string }> {
  if (song.source === 'builtin') {
    const acousticSpec = getBuiltInAcousticSpec(song.id);
    if (acousticSpec) {
      const buffer = await renderAcousticTrack(acousticSpec, audio.getContext());
      return { buffer };
    }
    const recipe = getBuiltInRecipe(song.id);
    if (!recipe) throw new Error(`Built-in synth recipe not found for "${song.id}".`);
    const buffer = await renderSynthTrack(recipe, audio.getSampleRate());
    return { buffer };
  }

  const cachedBuf = getCachedCustomBuffer(song.id);
  const cachedUrl = customMediaUrlCache.get(song.id);
  if (cachedBuf && cachedUrl) {
    activeMediaUrlSongId = song.id;
    return { buffer: cachedBuf, mediaUrl: cachedUrl };
  }

  const record = await getCustomSong(song.id);
  if (!record) throw new Error(`Custom audio data not found for "${song.title}".`);

  let mediaUrl = cachedUrl;
  if (!mediaUrl) {
    mediaUrl = URL.createObjectURL(
      new Blob([record.audioData], { type: record.mimeType || 'audio/mpeg' }),
    );
    activeMediaUrlSongId = song.id;
    setCachedMediaUrl(song.id, mediaUrl);
  }

  const decoded = cachedBuf ?? (await audio.decodeAudio(record.audioData));
  setCachedCustomBuffer(song.id, decoded);
  return { buffer: decoded, mediaUrl };
}

/**
 * Fast non-blocking demo preview on Song Select:
 * - Custom songs stream from a lightweight Blob URL (or cached Web Audio buffer on Android/Desktop).
 * - Built-in tracks render their synth buffer cleanly while displaying a small loading spinner.
 */
async function playSongPreview(song: SongMeta): Promise<void> {
  const reqId = ++previewRequestId;
  audio.stopPreview();
  setDemoStatus(song.id, 'loading');
  audio.primeForPlayback();

  try {
    if (song.source === 'custom') {
      const cachedBuf = getCachedCustomBuffer(song.id);
      let mediaUrl = customMediaUrlCache.get(song.id);
      if (!mediaUrl) {
        const record = await getCustomSong(song.id);
        if (reqId !== previewRequestId || activeGameplay || gameplayStarting || !record) {
          if (reqId === previewRequestId) setDemoStatus(null, 'idle');
          return;
        }
        mediaUrl = URL.createObjectURL(
          new Blob([record.audioData], { type: record.mimeType || 'audio/mpeg' }),
        );
        activeMediaUrlSongId = song.id;
        setCachedMediaUrl(song.id, mediaUrl);
      }

      if (reqId !== previewRequestId || activeGameplay || gameplayStarting) return;
      const durationSec = Math.max(12, (song.durationMs || 180000) / 1000);
      const startSec = Math.min(Math.max(0, durationSec - 10), durationSec * 0.22);
      audio.playPreview(cachedBuf, startSec, 10, mediaUrl, durationSec);
      return;
    }

    // Built-in original track (acoustic or synth)
    await audio.unlock();
    const { buffer } = await resolveAudioAsset(song);
    if (reqId !== previewRequestId || activeGameplay || gameplayStarting) {
      if (reqId === previewRequestId) setDemoStatus(null, 'idle');
      return;
    }
    const previewBar = song.id === 'cradle-starlight' ? 16 : 12;
    const startSec = Math.min(Math.max(0, buffer.duration - 10), (previewBar * 4 * 60) / song.bpm);
    audio.playPreview(buffer, startSec, 10, undefined, buffer.duration);
  } catch {
    if (reqId === previewRequestId) {
      setDemoStatus(null, 'idle');
    }
  }
}

function showSongSelect(): void {
  gameplayStarting = false;
  activeMediaUrlSongId = null;
  if (activeGameplay) {
    activeGameplay.destroy();
    activeGameplay = null;
  }
  if (activeSongSelect) {
    activeSongSelect.destroy();
    activeSongSelect = null;
  }

  const songs = getAllSongs();
  if (!songs.some((s) => s.id === selectedSongId)) {
    selectedSongId = songs[0].id;
  }

  activeSongSelect = renderSongSelectView(
    appEl,
    songs,
    selectedSongId,
    selectedDifficulty,
    settings,
    audio,
    {
      onPlay: (song, difficulty, mode: PlayMode) => {
        // Prime audio synchronously inside the START button gesture stack!
        audio.primeForPlayback();
        previewRequestId++;
        audio.stopPreview();
        setDemoStatus(null, 'idle');
        selectedSongId = song.id;
        selectedDifficulty = difficulty;
        if (settings.playMode !== mode) {
          settings = { ...settings, playMode: mode };
          saveSettings(settings);
        }
        const latestSong = getAllSongs().find((s) => s.id === song.id) ?? song;
        void startSong(latestSong, difficulty);
      },
      onSelectSong: (song) => {
        selectedSongId = song.id;
        void playSongPreview(song);
      },
      onChangeMode: (mode: PlayMode) => {
        settings = { ...settings, playMode: mode };
        saveSettings(settings);
      },
      onOpenSettings: () => {
        previewRequestId++;
        audio.stopPreview();
        setDemoStatus(null, 'idle');
        openSettingsModal(
          settings,
          audio,
          (updated) => {
            settings = updated;
            saveSettings(updated);
          },
          () => {
            showSongSelect();
          },
          () => upgradeAllCustomSongs(true, true),
        );
      },
      onOpenImport: () => {
        previewRequestId++;
        audio.stopPreview();
        setDemoStatus(null, 'idle');
        openImportModal(audio, customSongs, (importedItems) => {
          if (importedItems.length === 0) return;
          const replacedIds = new Set(
            importedItems
              .map((item) => item.replacedExistingId)
              .filter((v): v is string => Boolean(v)),
          );
          const newMetas = importedItems.map((item) => item.meta);
          for (const item of importedItems) {
            clearCachedMediaUrl(item.meta.id);
          }
          // Keep ONLY the first imported song's buffer warm in single-entry cache
          setCachedCustomBuffer(importedItems[0].meta.id, importedItems[0].buffer);
          customSongs = [...newMetas, ...customSongs.filter((s) => !replacedIds.has(s.id))];
          selectedSongId = newMetas[0].id;
          showSongSelect();
        });
      },
      onChangeSkin: (skin: MarkerSkin) => {
        settings = { ...settings, markerSkin: skin };
        saveSettings(settings);
      },
      onDeleteCustomSong: async (songId: string) => {
        previewRequestId++;
        audio.stopPreview();
        setDemoStatus(null, 'idle');
        await deleteCustomSong(songId);
        customSongs = customSongs.filter((s) => s.id !== songId);
        clearCachedCustomBuffer(songId);
        clearCachedMediaUrl(songId);
        showSongSelect();
      },
    },
    { songId: previewSongId, state: previewState },
    backgroundTaskLabel,
  );

  // Resume background v4 upgrades cleanly whenever returning to Song Select if any remain
  scheduleBackgroundUpgradeIfNeeded();
}

async function startSong(song: SongMeta, difficulty: Difficulty): Promise<void> {
  gameplayStarting = true;
  audio.primeForPlayback();

  if (activeSongSelect) {
    activeSongSelect.destroy();
    activeSongSelect = null;
  }
  if (activeGameplay) {
    activeGameplay.destroy();
    activeGameplay = null;
  }

  await audio.unlock();
  const hideLoading = showLoading(`Preparing "${song.title}"...`);
  try {
    const latestSong = getAllSongs().find((s) => s.id === song.id) ?? song;
    const { buffer, mediaUrl } = await resolveAudioAsset(latestSong);
    hideLoading();

    const chart = latestSong.charts[difficulty];
    gameplayStarting = false;
    activeGameplay = mountGameplayView(
      appEl,
      audio,
      buffer,
      latestSong,
      chart,
      settings,
      {
        onComplete: (result: PlayResult) => {
          activeGameplay = null;
          showResult(latestSong, difficulty, result);
        },
        onQuit: () => {
          activeGameplay = null;
          showSongSelect();
        },
        onRetry: () => {
          activeGameplay = null;
          void startSong(latestSong, difficulty);
        },
        onOpenSettings: (onClosed) => {
          openSettingsModal(
            settings,
            audio,
            (updated) => {
              settings = updated;
              saveSettings(updated);
            },
            (finalSettings) => {
              settings = finalSettings;
              onClosed(finalSettings);
            },
          );
        },
      },
      mediaUrl,
    );
  } catch (err) {
    gameplayStarting = false;
    hideLoading();
    alert(`Failed to start track: ${(err as Error).message}`);
    showSongSelect();
  }
}

function showResult(song: SongMeta, difficulty: Difficulty, result: PlayResult): void {
  renderResultView(appEl, song, result, settings.audioOffsetMs, {
    onRetry: () => {
      audio.primeForPlayback();
      const latestSong = getAllSongs().find((s) => s.id === song.id) ?? song;
      void startSong(latestSong, difficulty);
    },
    onSongSelect: () => showSongSelect(),
    onApplyDeviceOffset: (newOffsetMs) => {
      settings = { ...settings, audioOffsetMs: newOffsetMs };
      saveSettings(settings);
    },
    onApplyTrackOffset:
      song.source === 'custom'
        ? async (newTrackOffsetMs) => {
            const rec = await getCustomSong(song.id);
            if (rec) {
              const updatedMeta: SongMeta = { ...rec.meta, offsetMs: newTrackOffsetMs };
              await saveCustomSong({ ...rec, meta: updatedMeta });
              customSongs = customSongs.map((s) => (s.id === song.id ? updatedMeta : s));
              if (updatedMeta.fileHash) {
                await updateVaultTrackOffset(updatedMeta.fileHash, newTrackOffsetMs);
              }
            }
          }
        : undefined,
  });
}

// Prevent iPad Safari double-tap zoom & pinch gesture interference
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// Persistent cross-platform audio unlock on first user interaction (serialized inside AudioEngine)
const ensureAudioUnlocked = () => {
  if (!audio.isUnlocked()) {
    void audio.unlock();
  }
};
window.addEventListener('pointerdown', ensureAudioUnlocked, { passive: true, capture: true });
window.addEventListener('touchstart', ensureAudioUnlocked, { passive: true, capture: true });
window.addEventListener('click', ensureAudioUnlocked, { capture: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void audio.unlock();
  }
});

// Register offline PWA Service Worker
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

/**
 * Memory-safe v4 background/manual track upgrader:
 * - Reads only lightweight metadata up front (via IndexedDB cursor), then fetches, decodes,
 *   analyzes, saves, and IMMEDIATELY releases ONE track at a time (never pinning decoded PCM
 *   in RAM — cuts peak iPad Safari memory by ~10x during multi-song upgrades!).
 */
async function upgradeAllCustomSongs(forceAll = false, blockingOverlay = false): Promise<number> {
  if (backgroundUpgradeRunning && !blockingOverlay) return 0;

  const metas = await listCustomSongMetas();
  const targetMetas = metas.filter(
    (m) => forceAll || (m.chartVersion ?? 0) < CURRENT_CHART_VERSION,
  );
  if (targetMetas.length === 0) return 0;

  backgroundUpgradeRunning = true;
  let overlay: HTMLDivElement | null = null;
  let msgEl: HTMLDivElement | null = null;

  if (blockingOverlay) {
    overlay = document.createElement('div');
    overlay.className = 'loading-overlay';
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    msgEl = document.createElement('div');
    msgEl.textContent = `Analyzing music patterns (0 / ${targetMetas.length})...`;
    overlay.append(spinner, msgEl);
    document.body.appendChild(overlay);
  }

  let upgradedCount = 0;
  try {
    for (let i = 0; i < targetMetas.length; i++) {
      // Pause background auto-upgrade immediately if the user launches gameplay
      if (!blockingOverlay && (activeGameplay || gameplayStarting)) break;

      const meta = targetMetas[i];
      if (msgEl) {
        msgEl.textContent = `Analyzing "${meta.title}" (${i + 1} / ${targetMetas.length})...`;
      } else {
        setBackgroundStatus(`TUNING ${i + 1}/${targetMetas.length}`);
      }

      // Yield cleanly between tracks so Song Select stays responsive and GC reclaims previous AudioBuffer
      await new Promise((resolve) => window.setTimeout(resolve, blockingOverlay ? 25 : 120));
      if (!blockingOverlay && (activeGameplay || gameplayStarting)) break;

      try {
        const rec = await getCustomSong(meta.id);
        if (!rec) continue;
        if (!blockingOverlay && (activeGameplay || gameplayStarting)) break;

        // Decode into local scope ONLY — do NOT pin in customBufferCache!
        const decoded = await audio.decodeAudio(rec.audioData);
        if (!blockingOverlay && (activeGameplay || gameplayStarting)) break;

        const resolved = await resolveOrGeneratePattern({
          rawAudioData: rec.audioData,
          decodedBuffer: decoded,
          filename: `${rec.meta.artist} - ${rec.meta.title}`,
          fallbackTitle: rec.meta.title,
          fallbackArtist: rec.meta.artist,
          offsetMs: rec.meta.offsetMs || undefined,
          forceReanalyze: forceAll,
        });

        const updatedMeta = applyResolvedPatternToMeta(
          rec.meta,
          resolved,
          Math.round(decoded.duration * 1000),
        );

        await saveCustomSong({
          ...rec,
          meta: updatedMeta,
        });
        customSongs = customSongs.map((s) => (s.id === updatedMeta.id ? updatedMeta : s));
        upgradedCount++;
      } catch {
        // Keep existing record untouched if decoding fails
      }
    }
  } finally {
    backgroundUpgradeRunning = false;
    overlay?.remove();
    setBackgroundStatus(null);
  }

  return upgradedCount;
}

function scheduleBackgroundUpgradeIfNeeded(): void {
  if (backgroundUpgradeRunning || activeGameplay || gameplayStarting) return;
  const needsUpgrade = customSongs.some((s) => (s.chartVersion ?? 0) < CURRENT_CHART_VERSION);
  if (!needsUpgrade) return;

  window.setTimeout(() => {
    if (backgroundUpgradeRunning || activeGameplay || gameplayStarting) return;
    void upgradeAllCustomSongs(false, false).then((count) => {
      if (count > 0 && !activeGameplay && !gameplayStarting) {
        showSongSelect();
      }
    });
  }, 500);
}

async function bootstrap(): Promise<void> {
  try {
    // Load metadata ONLY at startup (< 1MB RAM even with dozens of imported songs!)
    customSongs = await listCustomSongMetas();
  } catch {
    customSongs = [];
  }
  showSongSelect();

  // Gently warm up the first built-in track so its demo & start are instant
  window.setTimeout(() => {
    const firstId = BUILT_IN_SONGS[0].meta.id;
    const firstAcoustic = getBuiltInAcousticSpec(firstId);
    if (firstAcoustic) {
      void renderAcousticTrack(firstAcoustic, audio.getContext()).catch(() => undefined);
      return;
    }
    const firstRecipe = getBuiltInRecipe(firstId);
    if (firstRecipe) {
      void renderSynthTrack(firstRecipe, audio.getSampleRate()).catch(() => undefined);
    }
  }, 220);
}

void bootstrap();
