import './styles/main.css';
import type { Difficulty, MarkerSkin, PlayMode, PlayResult, SongMeta, UserSettings } from './types/game';
import { AudioEngine, type PreviewAudioState } from './audio/audioEngine';
import { renderSynthTrack } from './audio/trackSynthesizer';
import { BUILT_IN_SONGS, getBuiltInRecipe } from './charts/builtInSongs';
import { CURRENT_CHART_VERSION } from './charts/bundledTrackCatalog';
import {
  applyResolvedPatternToMeta,
  resolveOrGeneratePattern,
  updateVaultTrackOffset,
} from './charts/patternResolver';
import { loadSettings, saveSettings } from './storage/settingsStore';
import { deleteCustomSong, getCustomSong, listCustomSongs, saveCustomSong } from './storage/customSongDb';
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
const customBufferCache = new Map<string, AudioBuffer>();
const customMediaUrlCache = new Map<string, string>();

let selectedSongId = BUILT_IN_SONGS[0].meta.id;
let selectedDifficulty: Difficulty = 'ADV';
let activeGameplay: GameplayViewHandle | null = null;
let activeSongSelect: SongSelectHandle | null = null;
let previewRequestId = 0;
let previewSongId: string | null = null;
let previewState: PreviewAudioState = 'idle';
let backgroundTaskLabel: string | null = null;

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
 * Full decoded AudioBuffer asset (used for sample-exact gameplay WAV rendering).
 */
async function resolveAudioAsset(
  song: SongMeta,
): Promise<{ buffer: AudioBuffer; mediaUrl?: string }> {
  if (song.source === 'builtin') {
    const recipe = getBuiltInRecipe(song.id);
    if (!recipe) throw new Error(`Built-in synth recipe not found for "${song.id}".`);
    const buffer = await renderSynthTrack(recipe, audio.getSampleRate());
    return { buffer };
  }
  const cachedBuf = customBufferCache.get(song.id);
  const cachedUrl = customMediaUrlCache.get(song.id);
  if (cachedBuf && cachedUrl) {
    return { buffer: cachedBuf, mediaUrl: cachedUrl };
  }

  const record = await getCustomSong(song.id);
  if (!record) throw new Error(`Custom audio data not found for "${song.title}".`);
  const mediaUrl =
    cachedUrl ?? URL.createObjectURL(new Blob([record.audioData], { type: record.mimeType || 'audio/mpeg' }));
  customMediaUrlCache.set(song.id, mediaUrl);
  const decoded = cachedBuf ?? (await audio.decodeAudio(record.audioData));
  customBufferCache.set(song.id, decoded);
  return { buffer: decoded, mediaUrl };
}

/**
 * Fast non-blocking demo preview on Song Select:
 * - Custom songs start IMMEDIATELY from cached media Blob URL (0ms decode wait!).
 * - Built-in tracks render their synth buffer cleanly while displaying a small loading icon
 *   on Song Select until audio physically starts playing!
 */
async function playSongPreview(song: SongMeta): Promise<void> {
  const reqId = ++previewRequestId;
  audio.stopPreview();
  setDemoStatus(song.id, 'loading');

  try {
    if (song.source === 'custom') {
      // Fast path: if Blob URL is already cached, play IMMEDIATELY inside user tap stack!
      let mediaUrl = customMediaUrlCache.get(song.id);
      if (!mediaUrl) {
        const record = await getCustomSong(song.id);
        if (reqId !== previewRequestId || activeGameplay || !record) {
          if (reqId === previewRequestId) setDemoStatus(null, 'idle');
          return;
        }
        mediaUrl = URL.createObjectURL(
          new Blob([record.audioData], { type: record.mimeType || 'audio/mpeg' }),
        );
        customMediaUrlCache.set(song.id, mediaUrl);
      }

      if (reqId !== previewRequestId || activeGameplay) return;
      const durationSec = Math.max(12, (song.durationMs || 180000) / 1000);
      const startSec = Math.min(Math.max(0, durationSec - 10), durationSec * 0.22);
      const cachedBuf = customBufferCache.get(song.id) ?? null;
      audio.playPreview(cachedBuf, startSec, 10, mediaUrl, durationSec);
      return;
    }

    // Built-in synthesized track
    await audio.unlock();
    const { buffer } = await resolveAudioAsset(song);
    if (reqId !== previewRequestId || activeGameplay) {
      if (reqId === previewRequestId) setDemoStatus(null, 'idle');
      return;
    }
    const startSec = Math.min(Math.max(0, buffer.duration - 10), (12 * 4 * 60) / song.bpm);
    audio.playPreview(buffer, startSec, 10, undefined, buffer.duration);
  } catch {
    if (reqId === previewRequestId) {
      setDemoStatus(null, 'idle');
    }
  }
}

function showSongSelect(): void {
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
        previewRequestId++;
        audio.stopPreview();
        setDemoStatus(null, 'idle');
        selectedSongId = song.id;
        selectedDifficulty = difficulty;
        if (settings.playMode !== mode) {
          settings = { ...settings, playMode: mode };
          saveSettings(settings);
        }
        void startSong(song, difficulty);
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
            importedItems.map((item) => item.replacedExistingId).filter((v): v is string => Boolean(v)),
          );
          const newMetas = importedItems.map((item) => item.meta);
          for (const item of importedItems) {
            customBufferCache.set(item.meta.id, item.buffer);
            // Clear stale mediaUrl if replaced
            const staleUrl = customMediaUrlCache.get(item.meta.id);
            if (staleUrl) {
              URL.revokeObjectURL(staleUrl);
              customMediaUrlCache.delete(item.meta.id);
            }
          }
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
        customBufferCache.delete(songId);
        const oldUrl = customMediaUrlCache.get(songId);
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
          customMediaUrlCache.delete(songId);
        }
        showSongSelect();
      },
    },
    { songId: previewSongId, state: previewState },
    backgroundTaskLabel,
  );
}

async function startSong(song: SongMeta, difficulty: Difficulty): Promise<void> {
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
    const { buffer, mediaUrl } = await resolveAudioAsset(song);
    hideLoading();

    const chart = song.charts[difficulty];
    activeGameplay = mountGameplayView(
      appEl,
      audio,
      buffer,
      song,
      chart,
      settings,
      {
        onComplete: (result: PlayResult) => {
          activeGameplay = null;
          showResult(song, difficulty, result);
        },
        onQuit: () => {
          activeGameplay = null;
          showSongSelect();
        },
        onRetry: () => {
          activeGameplay = null;
          void startSong(song, difficulty);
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
    hideLoading();
    alert(`Failed to start track: ${(err as Error).message}`);
    showSongSelect();
  }
}

function showResult(song: SongMeta, difficulty: Difficulty, result: PlayResult): void {
  renderResultView(appEl, song, result, settings.audioOffsetMs, {
    onRetry: () => {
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

// Persistent iPadOS Safari audio unlock on touchstart/touchend/click
const ensureAudioUnlocked = () => {
  if (!audio.isUnlocked()) {
    void audio.unlock();
  }
};
window.addEventListener('touchstart', ensureAudioUnlocked, { passive: true, capture: true });
window.addEventListener('touchend', ensureAudioUnlocked, { passive: true, capture: true });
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
 * Upgrades older imported songs to v3 onset-locked multi-button patterns.
 * - On app startup (blockingOverlay = false): runs gently in the background without locking Song Select!
 * - On manual "RE-ANALYZE" click (blockingOverlay = true): shows explicit modal progress overlay.
 */
async function upgradeAllCustomSongs(forceAll = false, blockingOverlay = false): Promise<number> {
  const records = await listCustomSongs();
  const targets = records.filter(
    (r) => forceAll || (r.meta.chartVersion ?? 0) < CURRENT_CHART_VERSION,
  );
  if (targets.length === 0) return 0;

  let overlay: HTMLDivElement | null = null;
  let msgEl: HTMLDivElement | null = null;

  if (blockingOverlay) {
    overlay = document.createElement('div');
    overlay.className = 'loading-overlay';
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    msgEl = document.createElement('div');
    msgEl.textContent = `Analyzing music patterns (0 / ${targets.length})...`;
    overlay.append(spinner, msgEl);
    document.body.appendChild(overlay);
  }

  let upgradedCount = 0;
  try {
    for (let i = 0; i < targets.length; i++) {
      // Pause background auto-upgrade politely if the user starts playing a song
      if (!blockingOverlay && activeGameplay) break;

      const rec = targets[i];
      if (msgEl) {
        msgEl.textContent = `Analyzing "${rec.meta.title}" (${i + 1} / ${targets.length})...`;
      } else {
        setBackgroundStatus(`TUNING ${i + 1}/${targets.length}`);
      }

      // Yield briefly to keep Song Select taps & scrolling silky smooth
      await new Promise((resolve) => window.setTimeout(resolve, 25));

      try {
        const decoded = customBufferCache.get(rec.id) ?? (await audio.decodeAudio(rec.audioData));
        customBufferCache.set(rec.id, decoded);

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
    overlay?.remove();
    setBackgroundStatus(null);
  }

  return upgradedCount;
}

async function bootstrap(): Promise<void> {
  try {
    const savedCustom = await listCustomSongs();
    customSongs = savedCustom.map((r) => r.meta);
    // Pre-register zero-decode media Blob URLs right away so tapping ANY imported song starts demo INSTANTLY!
    for (const r of savedCustom) {
      if (!customMediaUrlCache.has(r.id)) {
        customMediaUrlCache.set(
          r.id,
          URL.createObjectURL(new Blob([r.audioData], { type: r.mimeType || 'audio/mpeg' })),
        );
      }
    }
  } catch {
    customSongs = [];
  }
  showSongSelect();

  // Gently warm up the first built-in synth track so its demo & start are instant too
  window.setTimeout(() => {
    const firstRecipe = getBuiltInRecipe(BUILT_IN_SONGS[0].meta.id);
    if (firstRecipe) {
      void renderSynthTrack(firstRecipe, audio.getSampleRate()).catch(() => undefined);
    }
  }, 220);

  // Non-blocking background v3 upgrade for any older local imported tracks (never blocks Song Select!)
  const needsUpgrade = customSongs.some((s) => (s.chartVersion ?? 0) < CURRENT_CHART_VERSION);
  if (needsUpgrade) {
    window.setTimeout(() => {
      void upgradeAllCustomSongs(false, false).then((count) => {
        if (count > 0 && !activeGameplay) {
          showSongSelect();
        }
      });
    }, 500);
  }
}

void bootstrap();
