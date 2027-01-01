import type { Difficulty, MarkerSkin, PlayMode, SongMeta, UserSettings } from '../types/game';
import { AudioEngine, type PreviewAudioState } from '../audio/audioEngine';
import { matchBundledTrackProfile } from '../charts/bundledTrackCatalog';
import { ARC_LABELS, CHART_FOCUS_LABELS } from '../charts/chartLabels';
import { buildInitialMusicBar } from '../engine/scoring';
import { getHighScore } from '../storage/settingsStore';
import { renderSongJacket } from './jacketArt';
import { drawMusicBar } from './musicBar';

export interface SongSelectCallbacks {
  onPlay: (song: SongMeta, difficulty: Difficulty, mode: PlayMode) => void;
  onSelectSong: (song: SongMeta) => void;
  onChangeMode: (mode: PlayMode) => void;
  onOpenSettings: () => void;
  onOpenImport: () => void;
  onChangeSkin: (skin: MarkerSkin) => void;
  onDeleteCustomSong: (songId: string) => void;
}

export interface SongSelectHandle {
  setPreviewStatus: (songId: string | null, state: PreviewAudioState) => void;
  setBackgroundTaskLabel: (label: string | null) => void;
  destroy: () => void;
}

const DIFF_ORDER: Difficulty[] = ['BSC', 'ADV', 'EXT'];
const DIFF_FULL_NAME: Record<Difficulty, string> = {
  BSC: 'BASIC',
  ADV: 'ADVANCED',
  EXT: 'EXTREME',
};

let idleEqTimer: number | null = null;

/**
 * Returns true if this track has a tuned beatmap/sync profile:
 * - One of the 4 hand-tuned built-in tracks,
 * - Matched against one of the 9 server-packaged tuned track profiles, or
 * - Explicitly sync-tuned by the user (non-zero track offsetMs).
 */
export function isSongTuned(song: SongMeta): boolean {
  if (song.source === 'builtin') return true;
  if (song.patternProfileId) return true;
  if (song.offsetMs !== 0) return true;
  return matchBundledTrackProfile(song.title, song.artist) !== null;
}

function formatBestScoreHtml(score: number | null): string {
  if (score === null) {
    return `<span class="score-dim">-------</span>`;
  }
  const padded = score.toString().padStart(7, '0');
  const firstNonZero = padded.search(/[1-9]/);
  if (firstNonZero <= 0) return `<span class="score-lit">${padded}</span>`;
  return `<span class="score-dim">${padded.slice(0, firstNonZero)}</span><span class="score-lit">${padded.slice(firstNonZero)}</span>`;
}

const TUNED_ICON_SVG = `<svg viewBox="0 0 16 16" class="tuned-icon-svg" aria-hidden="true"><path d="M2.5 9.5v-3M5.5 12V4M8.5 13.5v-11M11.5 11V5M14 9.5v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

export function renderSongSelectView(
  container: HTMLElement,
  songs: SongMeta[],
  selectedSongId: string,
  selectedDiff: Difficulty,
  settings: UserSettings,
  audio: AudioEngine,
  callbacks: SongSelectCallbacks,
  initialPreviewStatus?: { songId: string | null; state: PreviewAudioState },
  initialBackgroundLabel?: string | null,
): SongSelectHandle {
  let activeSong = songs.find((s) => s.id === selectedSongId) ?? songs[0];
  let activeDiff = selectedDiff;
  let activeMode: PlayMode = settings.playMode;
  let pageIndex = 0;

  let previewSongId: string | null = initialPreviewStatus?.songId ?? null;
  let previewState: PreviewAudioState = initialPreviewStatus?.state ?? 'idle';
  let backgroundLabel: string | null = initialBackgroundLabel ?? null;
  let destroyed = false;

  const stopIdleEq = () => {
    if (idleEqTimer !== null) {
      window.clearInterval(idleEqTimer);
      idleEqTimer = null;
    }
  };

  const syncStatusIndicators = () => {
    if (destroyed) return;

    // Update Upper Monitor demo status badge (small loading spinner when demo isn't ready yet!)
    const demoBadge = container.querySelector<HTMLElement>('#select-demo-status');
    if (demoBadge) {
      const isForActive = previewSongId === activeSong.id;
      if (isForActive && previewState === 'loading') {
        demoBadge.className = 'demo-status-pill is-loading';
        demoBadge.innerHTML = `<span class="mini-spinner" aria-hidden="true"></span><span>LOADING DEMO</span>`;
      } else if (isForActive && previewState === 'playing') {
        demoBadge.className = 'demo-status-pill is-playing';
        demoBadge.innerHTML = `<span class="demo-live-dot" aria-hidden="true"></span><span>DEMO</span>`;
      } else if (backgroundLabel) {
        demoBadge.className = 'demo-status-pill is-loading';
        demoBadge.innerHTML = `<span class="mini-spinner" aria-hidden="true"></span><span>${escapeHtml(backgroundLabel)}</span>`;
      } else {
        demoBadge.className = 'demo-status-pill is-hidden';
        demoBadge.innerHTML = '';
      }
    }

    // Update small loading spinner icon directly on the active song tile when demo is loading
    container.querySelectorAll<HTMLElement>('[data-song-id]').forEach((tile) => {
      const id = tile.dataset.songId!;
      const isLoadingThis = id === previewSongId && previewState === 'loading';
      const isPlayingThis = id === previewSongId && previewState === 'playing';
      tile.classList.toggle('is-demo-loading', isLoadingThis);
      tile.classList.toggle('is-demo-playing', isPlayingThis);
    });
  };

  const rerender = () => {
    if (destroyed) return;
    stopIdleEq();
    activeSong = songs.find((s) => s.id === activeSong.id) ?? songs[0];
    const chart = activeSong.charts[activeDiff] ?? activeSong.charts.EXT;
    const best = getHighScore(activeSong.id, activeDiff);
    const activeTuned = isSongTuned(activeSong);

    // Pagination when > 12 songs: 11 song slots + 1 NEXT PAGE tile on slot 11
    const needsPaging = songs.length > 12;
    const perPage = needsPaging ? 11 : 12;
    const totalPages = Math.max(1, Math.ceil(songs.length / perPage));
    if (pageIndex >= totalPages) pageIndex = 0;
    const visibleSongs = songs.slice(pageIndex * perPage, pageIndex * perPage + perPage);

    const tileMarkup: string[] = [];
    for (let slot = 0; slot < 12; slot++) {
      if (needsPaging && slot === 11) {
        tileMarkup.push(`
          <button type="button" class="jubeat-pad cmd-pad cmd-page" id="pad-next-page">
            <span class="cmd-title">NEXT PAGE</span>
            <span class="cmd-sub">${pageIndex + 1} / ${totalPages}</span>
          </button>
        `);
        continue;
      }

      const song = visibleSongs[slot];
      if (song) {
        const isSel = song.id === activeSong.id;
        const tuned = isSongTuned(song);
        tileMarkup.push(`
          <div class="jubeat-pad song-pad ${isSel ? 'is-selected' : ''}" data-song-id="${song.id}" role="button" tabindex="0">
            <div class="song-pad-art">${renderSongJacket(song)}</div>
            <div class="song-pad-glass"></div>
            ${
              tuned
                ? `<span class="pad-tuned-badge" title="Tuned beat sync & patterns">${TUNED_ICON_SVG}<span>TUNED</span></span>`
                : ''
            }
            <span class="pad-demo-loader" aria-label="Loading demo audio" title="Loading demo audio">
              <span class="mini-spinner"></span>
            </span>
            <div class="song-pad-caption">
              <div class="song-pad-name">${escapeHtml(song.title)}</div>
              <div class="song-pad-pips">
                <span class="pip pip-bsc ${activeDiff === 'BSC' ? 'lit' : ''}"></span>
                <span class="pip pip-adv ${activeDiff === 'ADV' ? 'lit' : ''}"></span>
                <span class="pip pip-ext ${activeDiff === 'EXT' ? 'lit' : ''}"></span>
              </div>
            </div>
            ${song.source === 'custom' ? `<button type="button" class="pad-delete-btn" data-delete-id="${song.id}" title="Remove custom track" aria-label="Remove custom track">×</button>` : ''}
          </div>
        `);
      } else {
        tileMarkup.push(`
          <div class="jubeat-pad standby-pad" aria-hidden="true">
            <svg viewBox="0 0 60 60" class="standby-emblem">
              <polygon points="30,10 50,30 30,50 10,30" fill="none" stroke="currentColor" stroke-width="2.5"/>
              <polygon points="30,19 41,30 30,41 19,30" fill="none" stroke="currentColor" stroke-width="2"/>
              <rect x="27" y="27" width="6" height="6" fill="currentColor" transform="rotate(45 30 30)"/>
            </svg>
          </div>
        `);
      }
    }

    // Bottom Row (Panels 12..15): Authentic Tactile Hardware Command Pads
    const activeLvStr = chart.level.toString().padStart(2, '0');
    const bottomCommands = `
      <button type="button" class="jubeat-pad cmd-pad cmd-diff cmd-diff-${activeDiff}" id="pad-diff">
        <span class="cmd-diff-label">${DIFF_FULL_NAME[activeDiff]}</span>
        <span class="cmd-diff-lv">LV.${activeLvStr}</span>
        <span class="cmd-diff-leds">
          <i class="led-bsc ${activeDiff === 'BSC' ? 'on' : ''}"></i>
          <i class="led-adv ${activeDiff === 'ADV' ? 'on' : ''}"></i>
          <i class="led-ext ${activeDiff === 'EXT' ? 'on' : ''}"></i>
        </span>
      </button>

      <button type="button" class="jubeat-pad cmd-pad cmd-marker" id="pad-settings">
        <svg viewBox="0 0 48 48" class="cmd-svg" aria-hidden="true">
          <circle cx="24" cy="24" r="16" fill="none" stroke="currentColor" stroke-width="2.6"/>
          <path d="M24 8 L30 20 M40 24 L28 30 M24 40 L18 28 M8 24 L20 18 M12.7 12.7 L25 18 M35.3 35.3 L23 30" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="24" cy="24" r="5" fill="none" stroke="currentColor" stroke-width="2.2"/>
        </svg>
        <span class="cmd-label">MARKER / EQ</span>
      </button>

      <button type="button" class="jubeat-pad cmd-pad cmd-import" id="pad-import">
        <svg viewBox="0 0 48 48" class="cmd-svg" aria-hidden="true">
          <path d="M6 24 L12 24 L15 15 L19 34 L24 10 L29 36 L33 17 L36 24 L42 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span class="cmd-label">IMPORT</span>
      </button>

      <button type="button" class="jubeat-pad cmd-pad cmd-start ${activeMode === 'try' ? 'cmd-start-try' : ''}" id="pad-start">
        <span class="cmd-start-main">
          <span class="cmd-start-text">START</span>
          <span class="cmd-start-arrows">&raquo;</span>
        </span>
        <span class="cmd-start-mode">${activeMode === 'play' ? 'PLAY MODE' : 'TRY MODE'}</span>
      </button>
    `;

    container.innerHTML = `
      <div class="cabinet-select-screen">
        <!-- Upper Recessed Cyber-Glass Monitor -->
        <section class="select-upper-bezel">
          <div class="bezel-accent-bar top-accents" aria-hidden="true">
            <span class="acc-cyan"></span>
            <span class="acc-magenta"></span>
          </div>

          <div class="select-monitor-glass">
            <div class="mon-jacket">${renderSongJacket(activeSong)}</div>

            <div class="mon-center">
              <div class="mon-title-row">
                <div class="mon-title">${escapeHtml(activeSong.title)}</div>
                ${
                  activeTuned
                    ? `<span class="mon-tuned-pill" title="Tuned beat sync & patterns">${TUNED_ICON_SVG}<span>TUNED</span></span>`
                    : ''
                }
                <span class="demo-status-pill is-hidden" id="select-demo-status" aria-live="polite"></span>
              </div>
              <div class="mon-artist">${escapeHtml(activeSong.artist)}</div>
              <div class="mon-meta-row">
                <span class="mon-bpm">BPM <strong>${activeSong.bpm}</strong></span>
                <span class="mon-notes">${chart.notes.length} NOTES</span>
                ${
                  activeSong.focusType
                    ? `<span class="focus-tag" id="mon-focus-tag"></span>`
                    : ''
                }
                ${
                  activeSong.arcType
                    ? `<span class="arc-tag" id="mon-arc-tag"></span>`
                    : ''
                }
                <div class="mode-switch" role="group" aria-label="Play Mode">
                  <button type="button" class="mode-pill ${activeMode === 'play' ? 'active-play' : ''}" data-mode-pick="play" title="Play Mode — Stage fails if Life drops to 0%">PLAY</button>
                  <button type="button" class="mode-pill ${activeMode === 'try' ? 'active-try' : ''}" data-mode-pick="try" title="Try Mode — Practice without failing">TRY</button>
                </div>
              </div>
              <canvas class="mon-music-bar" id="select-music-bar"></canvas>
              <div class="mon-eq-strip" id="select-eq" aria-hidden="true">
                ${Array.from({ length: 14 }, (_, i) => `<span class="eq-col"><i style="height:${24 + ((i * 21) % 68)}%"></i></span>`).join('')}
              </div>
            </div>

            <div class="mon-right">
              <div class="mon-best-label">BEST SCORE</div>
              <div class="mon-best-num">${formatBestScoreHtml(best ? best.score : null)}</div>
              <div class="mon-rank-crest grade-${best ? best.grade : 'NONE'}">${best ? best.grade : '--'}</div>
              <span class="diff-tag diff-tag-${activeDiff}">${activeDiff} LV.${activeLvStr}</span>
            </div>
          </div>

          <div class="bezel-accent-bar bottom-accents" aria-hidden="true">
            <span class="acc-magenta"></span>
            <span class="acc-cyan"></span>
          </div>
        </section>

        <!-- Physical 4x4 Smoked-Acrylic Square Button Matrix -->
        <main class="select-matrix-stage" id="select-matrix-stage">
          <div class="select-matrix-grid" id="select-matrix-grid">
            ${tileMarkup.join('')}
            ${bottomCommands}
          </div>
        </main>
      </div>
    `;

    syncStatusIndicators();

    // Populate Focus & Arc tags safely via textContent
    const focusTagEl = container.querySelector<HTMLElement>('#mon-focus-tag');
    if (focusTagEl && activeSong.focusType) {
      focusTagEl.textContent = CHART_FOCUS_LABELS[activeSong.focusType];
    }
    const arcTagEl = container.querySelector<HTMLElement>('#mon-arc-tag');
    if (arcTagEl && activeSong.arcType) {
      arcTagEl.textContent = ARC_LABELS[activeSong.arcType];
    }

    // Render chart density Music Bar preview inside Upper Monitor
    const barCanvas = container.querySelector<HTMLCanvasElement>('#select-music-bar');
    if (barCanvas) {
      const segments = buildInitialMusicBar(chart.notes, activeSong.durationMs);
      requestAnimationFrame(() => drawMusicBar(barCanvas, segments, -1, true));
    }

    // Size the 4x4 Song Select matrix cleanly to largest square fitting available stage
    const stageEl = container.querySelector<HTMLElement>('#select-matrix-stage');
    const gridEl = container.querySelector<HTMLElement>('#select-matrix-grid');
    if (stageEl && gridEl) {
      const fitMatrix = () => {
        const rect = stageEl.getBoundingClientRect();
        const maxW = Math.min(rect.width, document.documentElement.clientWidth - 16);
        const sq = Math.floor(Math.min(maxW, rect.height));
        if (sq > 200) {
          gridEl.style.width = `${sq}px`;
          gridEl.style.height = `${sq}px`;
        }
      };
      fitMatrix();
      const ro = new ResizeObserver(fitMatrix);
      ro.observe(stageEl);
    }

    // Animate Cyber EDM EQ bars in Upper Monitor: live audio spectrum during preview, subtle idle otherwise
    const eqFills = Array.from(container.querySelectorAll<HTMLElement>('#select-eq .eq-col i'));
    if (eqFills.length > 0) {
      idleEqTimer = window.setInterval(() => {
        if (destroyed || !document.body.contains(eqFills[0])) {
          stopIdleEq();
          return;
        }
        if (audio.isPreviewPlaying()) {
          const levels = audio.getSpectrumLevels(eqFills.length);
          eqFills.forEach((el, idx) => {
            el.style.height = `${Math.round(levels[idx] * 100)}%`;
          });
        } else {
          const t = performance.now() / (60000 / activeSong.bpm / 2);
          eqFills.forEach((el, idx) => {
            const val = 14 + Math.round((Math.sin(t + idx * 0.72) * 0.5 + 0.5) * 42);
            el.style.height = `${val}%`;
          });
        }
      }, 65);
    }

    // Mode toggle (PLAY vs TRY)
    container.querySelectorAll<HTMLButtonElement>('[data-mode-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.modePick as PlayMode;
        if (nextMode !== activeMode) {
          activeMode = nextMode;
          callbacks.onChangeMode(nextMode);
          rerender();
        }
      });
    });

    // Wire 4x4 song tiles (tap once to select + play chorus preview, tap selected tile again to launch!)
    container.querySelectorAll<HTMLElement>('[data-song-id]').forEach((tile) => {
      tile.addEventListener('click', (e) => {
        const del = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-delete-id]');
        if (del) {
          e.stopPropagation();
          stopIdleEq();
          callbacks.onDeleteCustomSong(del.dataset.deleteId!);
          return;
        }
        const id = tile.dataset.songId!;
        if (id === activeSong.id) {
          stopIdleEq();
          callbacks.onPlay(activeSong, activeDiff, activeMode);
        } else {
          const found = songs.find((s) => s.id === id);
          if (found) {
            activeSong = found;
            callbacks.onSelectSong(found);
            rerender();
          }
        }
      });
    });

    container.querySelector('#pad-next-page')?.addEventListener('click', () => {
      pageIndex = (pageIndex + 1) % totalPages;
      rerender();
    });

    container.querySelector('#pad-diff')?.addEventListener('click', () => {
      const idx = DIFF_ORDER.indexOf(activeDiff);
      activeDiff = DIFF_ORDER[(idx + 1) % DIFF_ORDER.length];
      rerender();
    });

    container.querySelector('#pad-settings')?.addEventListener('click', () => {
      stopIdleEq();
      callbacks.onOpenSettings();
    });

    container.querySelector('#pad-import')?.addEventListener('click', () => {
      stopIdleEq();
      callbacks.onOpenImport();
    });

    container.querySelector('#pad-start')?.addEventListener('click', () => {
      stopIdleEq();
      callbacks.onPlay(activeSong, activeDiff, activeMode);
    });
  };

  rerender();

  return {
    setPreviewStatus(songId, state) {
      previewSongId = songId;
      previewState = state;
      syncStatusIndicators();

    // Populate Focus & Arc tags safely via textContent
    const focusTagEl = container.querySelector<HTMLElement>('#mon-focus-tag');
    if (focusTagEl && activeSong.focusType) {
      focusTagEl.textContent = CHART_FOCUS_LABELS[activeSong.focusType];
    }
    const arcTagEl = container.querySelector<HTMLElement>('#mon-arc-tag');
    if (arcTagEl && activeSong.arcType) {
      arcTagEl.textContent = ARC_LABELS[activeSong.arcType];
    }
    },
    setBackgroundTaskLabel(label) {
      backgroundLabel = label;
      syncStatusIndicators();

    // Populate Focus & Arc tags safely via textContent
    const focusTagEl = container.querySelector<HTMLElement>('#mon-focus-tag');
    if (focusTagEl && activeSong.focusType) {
      focusTagEl.textContent = CHART_FOCUS_LABELS[activeSong.focusType];
    }
    const arcTagEl = container.querySelector<HTMLElement>('#mon-arc-tag');
    if (arcTagEl && activeSong.arcType) {
      arcTagEl.textContent = ARC_LABELS[activeSong.arcType];
    }
    },
    destroy() {
      destroyed = true;
      stopIdleEq();
    },
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
