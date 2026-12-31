import type { Difficulty, HighScoreRecord, MarkerSkin, UserSettings } from '../types/game';

const SETTINGS_KEY = 'jubeat_ipad_settings_v1';
const SCORES_KEY = 'jubeat_ipad_scores_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  audioOffsetMs: 0,
  markerSkin: 'shutter',
  musicVolume: 0.85,
  sfxVolume: 0.75,
  tapSfxEnabled: true,
  clapAssistEnabled: false,
  showKeyHints: false,
  playMode: 'play',
};

const VALID_SKINS: ReadonlySet<MarkerSkin> = new Set(['shutter', 'ripple', 'flower', 'prism']);

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      audioOffsetMs: clampNumber(parsed.audioOffsetMs, -250, 250, DEFAULT_SETTINGS.audioOffsetMs),
      markerSkin:
        parsed.markerSkin && VALID_SKINS.has(parsed.markerSkin)
          ? parsed.markerSkin
          : DEFAULT_SETTINGS.markerSkin,
      musicVolume: clampNumber(parsed.musicVolume, 0, 1, DEFAULT_SETTINGS.musicVolume),
      sfxVolume: clampNumber(parsed.sfxVolume, 0, 1, DEFAULT_SETTINGS.sfxVolume),
      tapSfxEnabled:
        typeof parsed.tapSfxEnabled === 'boolean'
          ? parsed.tapSfxEnabled
          : DEFAULT_SETTINGS.tapSfxEnabled,
      clapAssistEnabled:
        typeof parsed.clapAssistEnabled === 'boolean'
          ? parsed.clapAssistEnabled
          : DEFAULT_SETTINGS.clapAssistEnabled,
      showKeyHints:
        typeof parsed.showKeyHints === 'boolean'
          ? parsed.showKeyHints
          : DEFAULT_SETTINGS.showKeyHints,
      playMode: parsed.playMode === 'try' || parsed.playMode === 'play' ? parsed.playMode : 'play',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function scoreKey(songId: string, difficulty: Difficulty): string {
  return `${songId}:${difficulty}`;
}

export function loadAllHighScores(): Record<string, HighScoreRecord> {
  try {
    const raw = localStorage.getItem(SCORES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, HighScoreRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getHighScore(songId: string, difficulty: Difficulty): HighScoreRecord | null {
  const all = loadAllHighScores();
  return all[scoreKey(songId, difficulty)] ?? null;
}

export function saveHighScoreIfBetter(
  songId: string,
  difficulty: Difficulty,
  candidate: Omit<HighScoreRecord, 'updatedAt'>,
): { isNewHighScore: boolean; previousBest: number | null; record: HighScoreRecord } {
  const all = loadAllHighScores();
  const key = scoreKey(songId, difficulty);
  const prev = all[key] ?? null;

  const isBetter = !prev || candidate.score > prev.score;
  const merged: HighScoreRecord = isBetter
    ? {
        ...candidate,
        fullCombo: candidate.fullCombo || Boolean(prev?.fullCombo),
        excellent: candidate.excellent || Boolean(prev?.excellent),
        cleared: candidate.cleared || Boolean(prev?.cleared),
        maxCombo: Math.max(candidate.maxCombo, prev?.maxCombo ?? 0),
        updatedAt: Date.now(),
      }
    : {
        ...prev,
        fullCombo: prev.fullCombo || candidate.fullCombo,
        excellent: prev.excellent || candidate.excellent,
        cleared: prev.cleared || candidate.cleared,
        maxCombo: Math.max(prev.maxCombo, candidate.maxCombo),
      };

  all[key] = merged;
  try {
    localStorage.setItem(SCORES_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage write errors
  }

  return {
    isNewHighScore: isBetter,
    previousBest: prev ? prev.score : null,
    record: merged,
  };
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}
