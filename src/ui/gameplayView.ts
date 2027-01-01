import type { Chart, PlayResult, SongMeta, UserSettings } from '../types/game';
import { AudioEngine } from '../audio/audioEngine';
import { GameEngine } from '../engine/gameEngine';
import { renderSongJacket } from './jacketArt';
import { drawMusicBar } from './musicBar';

export interface GameplayViewCallbacks {
  onComplete: (result: PlayResult) => void;
  onQuit: () => void;
  onRetry: () => void;
  onOpenSettings: (onClosed: (updated: UserSettings) => void) => void;
}

export interface GameplayViewHandle {
  destroy: () => void;
}

function formatBemaniScoreHtml(score: number): string {
  const padded = score.toString().padStart(7, '0');
  if (score === 0) {
    return `<span class="score-dim">000000</span><span class="score-lit">0</span>`;
  }
  const firstNonZero = padded.search(/[1-9]/);
  const lead = firstNonZero > 0 ? padded.slice(0, firstNonZero) : '';
  const main = firstNonZero > 0 ? padded.slice(firstNonZero) : padded;
  return `${lead ? `<span class="score-dim">${lead}</span>` : ''}<span class="score-lit">${main}</span>`;
}

export function mountGameplayView(
  container: HTMLElement,
  audio: AudioEngine,
  audioBuffer: AudioBuffer,
  song: SongMeta,
  chart: Chart,
  settings: UserSettings,
  callbacks: GameplayViewCallbacks,
  mediaUrl?: string,
): GameplayViewHandle {
  container.innerHTML = `
    <div class="gameplay-screen">
      <aside class="bemani-top-bezel">
        <div class="bezel-accent-bar top-accents" aria-hidden="true">
          <span class="acc-cyan"></span>
          <span class="acc-magenta"></span>
        </div>

        <div class="bemani-glass-inner">
          <div class="hud-main-row">
            <div class="hud-track-block">
              <div class="hud-jacket">${renderSongJacket(song)}</div>
              <div class="hud-song-info">
                <div class="hud-song-title">${escapeHtml(song.title)}</div>
                <div class="hud-song-sub">
                  <span class="diff-tag diff-tag-${chart.difficulty}">${chart.difficulty} ${chart.level}</span>
                  <span class="bpm-label">${song.bpm} BPM</span>
                  ${
                    settings.playMode === 'play'
                      ? `<div class="hud-life-wrap" id="hud-life-wrap" title="Stage Life — Drops on Miss/Poor">
                           <span class="hud-life-lbl">LIFE</span>
                           <div class="hud-life-track"><div class="hud-life-fill" id="hud-life-fill" style="width:100%"></div></div>
                         </div>`
                      : `<span class="try-mode-tag">TRY // NO FAIL</span>`
                  }
                </div>
              </div>
            </div>

            <div class="hud-right-block">
              <div class="hud-score-num" id="hud-score">${formatBemaniScoreHtml(0)}</div>
              <button class="metal-pause-btn" id="btn-pause" aria-label="Pause" title="Pause (Esc)">II</button>
            </div>
          </div>

          <div class="hud-bottom-groove">
            <canvas class="music-bar-canvas" id="hud-music-bar"></canvas>
            <div class="cyber-eq-box" id="hud-eq" aria-hidden="true">
              ${Array.from({ length: 12 }, () => `<span class="eq-col"><i style="height:18%"></i></span>`).join('')}
            </div>
          </div>
        </div>

        <div class="bezel-accent-bar bottom-accents" aria-hidden="true">
          <span class="acc-magenta"></span>
          <span class="acc-cyan"></span>
        </div>
      </aside>

      <main class="playfield-stage" id="playfield-stage">
        <canvas class="playfield-canvas" id="playfield-canvas"></canvas>
        <button type="button" class="audio-resume-pill" id="btn-audio-resume" style="display:none;">
          TAP TO ENABLE AUDIO
        </button>
      </main>
    </div>

    <div class="modal-backdrop" id="pause-modal" style="display:none;">
      <div class="modal-sheet pause-sheet" role="dialog" aria-modal="true" aria-label="Stage Paused">
        <div class="pause-kicker">SYSTEM PAUSED</div>
        <h2 class="modal-title">${escapeHtml(song.title)}</h2>
        <div class="pause-actions">
          <button class="btn btn-primary btn-lg" id="btn-resume">RESUME</button>
          <button class="btn" id="btn-retry">RESTART TRACK</button>
          <button class="btn" id="btn-pause-settings">MARKER / EQ CALIBRATION</button>
          <button class="btn btn-danger" id="btn-quit">RETURN TO MUSIC SELECT</button>
        </div>
      </div>
    </div>
  `;

  const scoreEl = container.querySelector<HTMLElement>('#hud-score')!;
  const lifeFillEl = container.querySelector<HTMLElement>('#hud-life-fill');
  const lifeWrapEl = container.querySelector<HTMLElement>('#hud-life-wrap');
  const musicBarCanvas = container.querySelector<HTMLCanvasElement>('#hud-music-bar')!;
  const eqFills = Array.from(container.querySelectorAll<HTMLElement>('#hud-eq .eq-col i'));
  const stageEl = container.querySelector<HTMLElement>('#playfield-stage')!;
  const playfieldCanvas = container.querySelector<HTMLCanvasElement>('#playfield-canvas')!;
  const audioResumeBtn = container.querySelector<HTMLButtonElement>('#btn-audio-resume');
  const pauseModal = container.querySelector<HTMLElement>('#pause-modal')!;

  audioResumeBtn?.addEventListener('click', () => {
    audio.retryPlaybackFromGesture();
    audioResumeBtn.style.display = 'none';
  });

  let isPaused = false;
  let lastHudDrawPerf = 0;
  let lastRenderedScore = -1;

  const engine = new GameEngine(playfieldCanvas, audio, song, chart, settings, {
    onHudUpdate: (update) => {
      const nowPerf = performance.now();
      if (nowPerf - lastHudDrawPerf < 32) return;
      lastHudDrawPerf = nowPerf;

      if (update.snapshot.score !== lastRenderedScore) {
        lastRenderedScore = update.snapshot.score;
        scoreEl.innerHTML = formatBemaniScoreHtml(update.snapshot.score);
      }

      if (lifeFillEl && lifeWrapEl) {
        const lifePct = Math.round(update.snapshot.life);
        lifeFillEl.style.width = `${lifePct}%`;
        lifeWrapEl.classList.toggle('life-warn', lifePct <= 50 && lifePct > 25);
        lifeWrapEl.classList.toggle('life-danger', lifePct <= 25);
      }

      const progress = update.durationMs > 0 ? update.songTimeMs / update.durationMs : 0;
      drawMusicBar(musicBarCanvas, update.musicBar, progress, false);

      const levels = audio.getSpectrumLevels(eqFills.length);
      for (let i = 0; i < eqFills.length; i++) {
        eqFills[i].style.height = `${Math.round(levels[i] * 100)}%`;
      }

      if (audioResumeBtn) {
        audioResumeBtn.style.display = !isPaused && audio.isPlaybackStalled() ? 'inline-flex' : 'none';
      }
    },
    onComplete: (result) => {
      cleanup();
      callbacks.onComplete(result);
    },
  });

  const resizePlayfield = () => {
    const rect = stageEl.getBoundingClientRect();
    const maxW = Math.min(rect.width, document.documentElement.clientWidth - 16);
    const maxSquare = Math.floor(Math.min(maxW, rect.height));
    if (maxSquare > 120) {
      engine.resize(maxSquare);
    }
  };

  const resizeObserver = new ResizeObserver(resizePlayfield);
  resizeObserver.observe(stageEl);
  resizePlayfield();

  const openPause = () => {
    if (isPaused) return;
    isPaused = true;
    engine.pause();
    pauseModal.style.display = 'flex';
  };

  const closePause = () => {
    if (!isPaused) return;
    isPaused = false;
    pauseModal.style.display = 'none';
    engine.resume();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (isPaused) closePause();
      else openPause();
    }
  };

  window.addEventListener('keydown', onKeyDown);

  container.querySelector('#btn-pause')?.addEventListener('click', openPause);
  container.querySelector('#btn-resume')?.addEventListener('click', closePause);
  container.querySelector('#btn-retry')?.addEventListener('click', () => {
    cleanup();
    callbacks.onRetry();
  });
  container.querySelector('#btn-quit')?.addEventListener('click', () => {
    cleanup();
    callbacks.onQuit();
  });
  container.querySelector('#btn-pause-settings')?.addEventListener('click', () => {
    callbacks.onOpenSettings((updated) => {
      engine.updateSettings(updated);
    });
  });

  engine.start(audioBuffer, mediaUrl);

  let destroyed = false;
  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener('keydown', onKeyDown);
    resizeObserver.disconnect();
    engine.destroy();
  };

  return { destroy: cleanup };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
