import type { PlayResult, SongMeta } from '../types/game';
import { JUDGMENT_COLORS } from '../engine/markers';
import { renderSongJacket } from './jacketArt';
import { drawMusicBar } from './musicBar';

export interface ResultViewCallbacks {
  onRetry: () => void;
  onSongSelect: () => void;
  onApplyDeviceOffset?: (newOffsetMs: number) => void;
  onApplyTrackOffset?: (newTrackOffsetMs: number) => Promise<void>;
}

function formatResultScoreHtml(score: number): string {
  const padded = score.toString().padStart(7, '0');
  const firstNonZero = padded.search(/[1-9]/);
  if (firstNonZero <= 0) return `<span class="score-lit">${padded}</span>`;
  return `<span class="score-dim">${padded.slice(0, firstNonZero)}</span><span class="score-lit">${padded.slice(firstNonZero)}</span>`;
}

function fmtSignedMs(ms: number): string {
  return `${ms >= 0 ? '+' : ''}${ms}ms`;
}

export function renderResultView(
  container: HTMLElement,
  song: SongMeta,
  result: PlayResult,
  currentDeviceOffsetMs: number,
  callbacks: ResultViewCallbacks,
): void {
  const hitCount =
    result.counts.PERFECT + result.counts.GREAT + result.counts.GOOD + result.counts.POOR;

  const avgHint =
    hitCount > 0
      ? result.avgDeltaMs === 0
        ? 'AVG TIMING: 0MS (DEAD-ON)'
        : result.avgDeltaMs > 0
          ? `AVG TIMING: +${result.avgDeltaMs}MS SLOW`
          : `AVG TIMING: ${result.avgDeltaMs}MS FAST`
      : 'AVG TIMING: --';

  const canSuggestSync = hitCount >= 5 && Math.abs(result.avgDeltaMs) >= 15;
  const suggestedDeviceOffset = Math.max(
    -250,
    Math.min(250, Math.round((currentDeviceOffsetMs + result.avgDeltaMs) / 5) * 5),
  );
  const suggestedTrackOffset = Math.max(
    -250,
    Math.min(250, Math.round((song.offsetMs + result.avgDeltaMs) / 5) * 5),
  );

  container.innerHTML = `
    <div class="result-screen">
      <div class="result-card">
        <div class="result-banner">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;">
            <div class="hud-jacket" style="width:68px;height:68px;">
              ${renderSongJacket(song)}
            </div>
            <div style="min-width:0;">
              <span class="result-status ${result.cleared ? 'status-cleared' : 'status-failed'}">
                ${
                  result.failedEarly
                    ? 'TRACK FAILED // LIFE DEPLETED'
                    : result.excellent
                      ? 'EXCELLENT // ALL PERFECT'
                      : result.fullCombo
                        ? 'FULL COMBO // CLEAR'
                        : result.cleared
                          ? 'STAGE CLEARED'
                          : 'STAGE FAILED'
                }
              </span>
              <div class="hud-song-title" style="font-size:20px;">${escapeHtml(result.songTitle)}</div>
              <div class="hud-song-sub">
                <span class="diff-tag diff-tag-${result.difficulty}">${result.difficulty} LV.${result.level}</span>
                <span class="${result.playMode === 'try' ? 'try-mode-tag' : 'play-mode-tag'}">${result.playMode === 'try' ? 'TRY MODE' : 'PLAY MODE'}</span>
                <span class="bpm-label">${escapeHtml(result.songArtist)}</span>
              </div>
            </div>
          </div>

          <div class="result-grade-stamp grade-${result.grade}">${result.grade}</div>
        </div>

        <div class="result-score-hero">
          <div>
            <div class="mon-best-label">FINAL SCORE</div>
            <div class="result-score-big">
              ${formatResultScoreHtml(result.score)}
              ${result.isNewHighScore ? '<span class="new-record-pill">NEW RECORD</span>' : ''}
            </div>
          </div>
          <div class="result-sub-scores">
            <div>NOTES <strong>${result.noteScore.toLocaleString()}</strong></div>
            <div>SHUTTER <strong>+${result.shutterBonus.toLocaleString()}</strong> (${Math.round(result.shutterRatio * 100)}%)</div>
          </div>
        </div>

        <div class="judgment-grid">
          ${(['PERFECT', 'GREAT', 'GOOD', 'POOR', 'MISS'] as const)
            .map(
              (j) => `
                <div class="j-cell">
                  <div class="j-label" style="color:${JUDGMENT_COLORS[j].main};">${j}</div>
                  <div class="j-count">${result.counts[j]}</div>
                </div>
              `,
            )
            .join('')}
        </div>

        <div style="display:flex;flex-direction:column;gap:4px;">
          <div class="library-header">
            <span>MUSIC BAR TELEMETRY</span>
            <span>CLEAR LINE // 700,000</span>
          </div>
          <canvas class="music-bar-canvas" id="result-music-bar" style="height:26px;width:100%;"></canvas>
        </div>

        <div class="result-extras">
          <span>MAX COMBO <strong>${result.maxCombo} / ${result.totalNotes}</strong></span>
          <span>${avgHint}</span>
        </div>

        ${
          canSuggestSync && (callbacks.onApplyDeviceOffset || callbacks.onApplyTrackOffset)
            ? `<div class="sync-assist-bar" id="sync-assist-bar">
                 <div class="sync-assist-copy">
                   <strong>AUTO-SYNC SUGGESTION</strong> · Your taps averaged <strong>${fmtSignedMs(result.avgDeltaMs)}</strong> (${result.avgDeltaMs > 0 ? 'behind audio' : 'ahead of audio'}).
                 </div>
                 <div class="sync-assist-actions">
                   ${
                     callbacks.onApplyDeviceOffset && suggestedDeviceOffset !== currentDeviceOffsetMs
                       ? `<button type="button" class="btn sync-apply-btn" id="btn-apply-device-sync">
                            APPLY DEVICE SYNC (${fmtSignedMs(suggestedDeviceOffset)})
                          </button>`
                       : ''
                   }
                   ${
                     song.source === 'custom' &&
                     callbacks.onApplyTrackOffset &&
                     suggestedTrackOffset !== song.offsetMs
                       ? `<button type="button" class="btn" id="btn-apply-track-sync" style="font-size:11px;padding:6px 10px;">
                            SAVE TRACK OFFSET (${fmtSignedMs(suggestedTrackOffset)})
                          </button>`
                       : ''
                   }
                 </div>
               </div>`
            : ''
        }

        <div class="result-actions">
          <button class="btn" id="btn-back-select">MUSIC SELECT</button>
          <button class="btn btn-primary btn-lg" id="btn-play-again">PLAY AGAIN</button>
        </div>
      </div>
    </div>
  `;

  const barCanvas = container.querySelector<HTMLCanvasElement>('#result-music-bar')!;
  requestAnimationFrame(() => {
    drawMusicBar(barCanvas, result.musicBar, -1, false);
  });

  const deviceSyncBtn = container.querySelector<HTMLButtonElement>('#btn-apply-device-sync');
  if (deviceSyncBtn && callbacks.onApplyDeviceOffset) {
    deviceSyncBtn.addEventListener('click', () => {
      callbacks.onApplyDeviceOffset?.(suggestedDeviceOffset);
      deviceSyncBtn.disabled = true;
      deviceSyncBtn.textContent = `DEVICE SYNC APPLIED (${fmtSignedMs(suggestedDeviceOffset)})`;
    });
  }

  const trackSyncBtn = container.querySelector<HTMLButtonElement>('#btn-apply-track-sync');
  if (trackSyncBtn && callbacks.onApplyTrackOffset) {
    trackSyncBtn.addEventListener('click', async () => {
      trackSyncBtn.disabled = true;
      trackSyncBtn.textContent = 'SAVING TO VAULT...';
      await callbacks.onApplyTrackOffset?.(suggestedTrackOffset);
      trackSyncBtn.textContent = `TRACK SYNC SAVED (${fmtSignedMs(suggestedTrackOffset)})`;
    });
  }

  container.querySelector('#btn-back-select')?.addEventListener('click', callbacks.onSongSelect);
  container.querySelector('#btn-play-again')?.addEventListener('click', callbacks.onRetry);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
