import './styles/main.css';
import type { Difficulty, MarkerSkin, PlayMode, PlayResult, SongMeta, UserSettings } from './types/game';
import { AudioEngine } from './audio/audioEngine';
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
import { renderSongSelectView } from './ui/songSelectView';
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
let previewRequestId = 0;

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

async function playSongPreview(song: SongMeta): Promise<void> {
  const reqId = ++previewRequestId;
  audio.stopPreview();
  try {
    await audio.unlock();
    const { buffer, mediaUrl } = await resolveAudioAsset(song);
    if (reqId !== previewRequestId || activeGameplay) return;
    // Start built-in tracks right at the chorus (bar 12) or ~22% into custom songs for ~10s
    const startSec =
      song.source === 'builtin'
        ? Math.min(Math.max(0, buffer.duration - 10), (12 * 4 * 60) / song.bpm)
        : Math.min(Math.max(0, buffer.duration - 10), buffer.duration * 0.22);
    audio.playPreview(buffer, startSec, 10, mediaUrl);
  } catch {
    // Ignore preview decode/autoplay failures silently
  }
}

function showSongSelect(): void {
  if (activeGameplay) {
    activeGameplay.destroy();
    activeGameplay = null;
  }

  const songs = getAllSongs();
  if (!songs.some((s) => s.id === selectedSongId)) {
    selectedSongId = songs[0].id;
  }

  renderSongSelectView(appEl, songs, selectedSongId, selectedDifficulty, settings, audio, {
    onPlay: (song, difficulty, mode: PlayMode) => {
      previewRequestId++;
      audio.stopPreview();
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
        () => upgradeAllCustomSongs(true),
      );
    },
    onOpenImport: () => {
      previewRequestId++;
      audio.stopPreview();
      openImportModal(audio, customSongs, (importedItems) => {
        if (importedItems.length === 0) return;
        const replacedIds = new Set(
          importedItems.map((item) => item.replacedExistingId).filter((v): v is string => Boolean(v)),
        );
        const newMetas = importedItems.map((item) => item.meta);
        for (const item of importedItems) {
          customBufferCache.set(item.meta.id, item.buffer);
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
  });
}

async function startSong(song: SongMeta, difficulty: Difficulty): Promise<void> {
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
    activeGameplay = mountGameplayView(appEl, audio, buffer, song, chart, settings, {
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
    }, mediaUrl);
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

// Persistent iPadOS Safari audio unlock on touchstart/touchend/click (recovers from 'interrupted' state too!)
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

async function upgradeAllCustomSongs(forceAll = false): Promise<number> {
  const records = await listCustomSongs();
  const targets = records.filter(
    (r) => forceAll || (r.meta.chartVersion ?? 0) < CURRENT_CHART_VERSION,
  );
  if (targets.length === 0) return 0;

  const overlay = document.createElement('div');
  overlay.className = 'loading-overlay';
  const msgEl = document.createElement('div');
  msgEl.textContent = `Analyzing music patterns (0 / ${targets.length})...`;
  overlay.innerHTML = `<div class="spinner"></div>`;
  overlay.appendChild(msgEl);
  document.body.appendChild(overlay);

  let upgradedCount = 0;
  try {
    for (let i = 0; i < targets.length; i++) {
      const rec = targets[i];
      msgEl.textContent = `Analyzing "${rec.meta.title}" (${i + 1} / ${targets.length})...`;
      try {
        const decoded = await audio.decodeAudio(rec.audioData);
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
        upgradedCount++;
      } catch {
        // Keep existing record untouched if decoding fails
      }
    }
    const refreshed = await listCustomSongs();
    customSongs = refreshed.map((r) => r.meta);
  } finally {
    overlay.remove();
  }

  return upgradedCount;
}

async function bootstrap(): Promise<void> {
  try {
    const savedCustom = await listCustomSongs();
    customSongs = savedCustom.map((r) => r.meta);
  } catch {
    customSongs = [];
  }
  showSongSelect();

  // Automatically upgrade any older v1 imported songs in place with v2 musical patterns & SHA-256 vault hashes
  const needsUpgrade = customSongs.some((s) => (s.chartVersion ?? 0) < CURRENT_CHART_VERSION);
  if (needsUpgrade) {
    const count = await upgradeAllCustomSongs(false);
    if (count > 0 && !activeGameplay) {
      showSongSelect();
    }
  }
}

void bootstrap();
