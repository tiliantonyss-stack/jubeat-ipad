import type {
  Chart,
  PlayResult,
  SongMeta,
  UserSettings,
} from '../types/game';
import { AudioEngine } from '../audio/audioEngine';
import { saveHighScoreIfBetter } from '../storage/settingsStore';
import {
  applyJudgment,
  computeScoreSnapshot,
  createScoringState,
  judgeDelta,
  TIMING_WINDOWS,
  type ScoreSnapshot,
  type ScoringState,
} from './scoring';
import { InputManager } from './inputManager';
import { BURST_DURATION_MS, CanvasRenderer, type ActiveBurst } from './canvasRenderer';

export interface HudUpdate {
  snapshot: ScoreSnapshot;
  songTimeMs: number;
  durationMs: number;
  musicBar: ScoringState['musicBar'];
}

export interface GameSessionCallbacks {
  onHudUpdate: (update: HudUpdate) => void;
  onComplete: (result: PlayResult) => void;
}

const LEAD_IN_MS = 1800;
const CLAP_LOOKAHEAD_MS = 140;

export class GameEngine {
  private audio: AudioEngine;
  private song: SongMeta;
  private chart: Chart;
  private settings: UserSettings;
  private renderer: CanvasRenderer;
  private input: InputManager;
  private callbacks: GameSessionCallbacks;

  private scoring: ScoringState;
  private judgedNoteIds = new Set<number>();
  private clappedNoteIds = new Set<number>();
  private bursts: ActiveBurst[] = [];
  private lastHitPerfMs = -10000;

  private rafId: number | null = null;
  private running = false;
  private paused = false;
  private completed = false;
  private endSongTimeMs: number;

  constructor(
    canvas: HTMLCanvasElement,
    audio: AudioEngine,
    song: SongMeta,
    chart: Chart,
    settings: UserSettings,
    callbacks: GameSessionCallbacks,
  ) {
    this.audio = audio;
    this.song = song;
    this.chart = chart;
    this.settings = settings;
    this.callbacks = callbacks;

    this.scoring = createScoringState(chart.notes, song.durationMs, settings.playMode);
    this.renderer = new CanvasRenderer(canvas);
    this.input = new InputManager(canvas, (panel) => this.handlePanelTap(panel));
    this.input.setGridPadding(this.renderer.getGridPadding());

    const lastNoteMs =
      chart.notes.length > 0 ? chart.notes[chart.notes.length - 1].timeMs : 0;
    this.endSongTimeMs = Math.max(song.durationMs, lastNoteMs + 1100);
  }

  resize(squareCssPx: number): void {
    this.renderer.resize(squareCssPx);
    this.input.setGridPadding(this.renderer.getGridPadding());
  }

  updateSettings(settings: UserSettings): void {
    this.settings = settings;
    this.audio.setVolumes(settings.musicVolume, settings.sfxVolume);
  }

  start(audioBuffer: AudioBuffer): void {
    this.stop();
    this.scoring = createScoringState(
      this.chart.notes,
      Math.max(this.song.durationMs, Math.round(audioBuffer.duration * 1000)),
      this.settings.playMode,
    );
    this.judgedNoteIds.clear();
    this.clappedNoteIds.clear();
    this.bursts = [];
    this.completed = false;
    this.paused = false;
    this.running = true;

    const lastNoteMs =
      this.chart.notes.length > 0
        ? this.chart.notes[this.chart.notes.length - 1].timeMs
        : 0;
    this.endSongTimeMs = Math.max(
      Math.round(audioBuffer.duration * 1000) + 250,
      lastNoteMs + 1000,
    );

    this.audio.setVolumes(this.settings.musicVolume, this.settings.sfxVolume);
    this.audio.startSong(audioBuffer, LEAD_IN_MS);
    this.input.setEnabled(true);

    this.emitHud(-LEAD_IN_MS);
    this.loop();
  }

  pause(): void {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.audio.pause();
    this.input.setEnabled(false);
  }

  resume(): void {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.audio.resume();
    this.input.setEnabled(true);
  }

  stop(): void {
    this.running = false;
    this.paused = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audio.stop();
    this.input.setEnabled(false);
  }

  destroy(): void {
    this.stop();
    this.input.destroy();
  }

  private getEffectiveSongTimeMs(): number {
    return this.audio.getSongTimeMs(this.settings.audioOffsetMs + this.song.offsetMs);
  }

  private handlePanelTap(panel: number): void {
    if (!this.running || this.paused || this.completed) return;

    if (this.settings.tapSfxEnabled) {
      this.audio.playTapSfx(panel);
    }

    const nowMs = this.getEffectiveSongTimeMs();
    let bestNote = null;
    let bestAbsDelta = Infinity;
    let bestDelta = 0;

    for (let i = 0; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (this.judgedNoteIds.has(note.id)) continue;
      const delta = nowMs - note.timeMs;

      // Notes are sorted chronologically: once delta < -POOR, no later notes can be hittable
      if (delta < -TIMING_WINDOWS.POOR) break;
      if (delta > TIMING_WINDOWS.POOR) continue;
      if (note.panel !== panel) continue;

      const abs = Math.abs(delta);
      if (abs < bestAbsDelta) {
        bestAbsDelta = abs;
        bestDelta = delta;
        bestNote = note;
      }
    }

    if (!bestNote) return;

    const judgment = judgeDelta(bestDelta);
    if (!judgment) return;

    this.judgedNoteIds.add(bestNote.id);
    applyJudgment(this.scoring, bestNote, judgment, bestDelta);
    if (judgment !== 'MISS' && judgment !== 'POOR') {
      this.lastHitPerfMs = performance.now();
    }
    this.bursts.push({
      panel: bestNote.panel,
      judgment,
      createdPerfMs: performance.now(),
    });
    this.emitHud(nowMs);

    if (this.scoring.failedEarly) {
      this.finishSong(true);
    }
  }

  private sweepMisses(nowMs: number): void {
    let anyMissed = false;
    for (let i = 0; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (this.judgedNoteIds.has(note.id)) continue;
      if (nowMs - note.timeMs > TIMING_WINDOWS.POOR) {
        this.judgedNoteIds.add(note.id);
        applyJudgment(this.scoring, note, 'MISS', TIMING_WINDOWS.POOR + 1);
        this.bursts.push({
          panel: note.panel,
          judgment: 'MISS',
          createdPerfMs: performance.now(),
        });
        anyMissed = true;
        if (this.scoring.failedEarly) {
          break;
        }
      } else {
        // Chronologically sorted: remaining notes are not late yet
        break;
      }
    }
    if (anyMissed) {
      this.emitHud(nowMs);
    }
    if (this.scoring.failedEarly) {
      this.finishSong(true);
    }
  }

  private scheduleClapAssist(nowMs: number): void {
    if (!this.settings.clapAssistEnabled || this.paused) return;
    const totalOffset = this.settings.audioOffsetMs + this.song.offsetMs;
    for (let i = 0; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (this.clappedNoteIds.has(note.id)) continue;
      const untilMs = note.timeMs - nowMs;
      if (untilMs > CLAP_LOOKAHEAD_MS) break;
      if (untilMs >= -25) {
        this.clappedNoteIds.add(note.id);
        const ctxTime = this.audio.songTimeMsToCtxTime(note.timeMs, totalOffset);
        this.audio.playClapSfx(ctxTime);
      } else {
        this.clappedNoteIds.add(note.id);
      }
    }
  }

  private emitHud(nowMs: number): void {
    this.callbacks.onHudUpdate({
      snapshot: computeScoreSnapshot(this.scoring),
      songTimeMs: Math.max(0, nowMs),
      durationMs: this.scoring.durationMs,
      musicBar: this.scoring.musicBar,
    });
  }

  private finishSong(earlyFail = false): void {
    if (this.completed) return;
    this.completed = true;
    this.running = false;
    this.input.setEnabled(false);

    if (!earlyFail) {
      // Ensure any straggling unjudged notes are accounted for on normal completion
      for (const note of this.chart.notes) {
        if (!this.judgedNoteIds.has(note.id)) {
          this.judgedNoteIds.add(note.id);
          applyJudgment(this.scoring, note, 'MISS', TIMING_WINDOWS.POOR + 1);
        }
      }
    }

    const snap = computeScoreSnapshot(this.scoring);
    // Only record high scores in PLAY MODE (or if cleared/attempted cleanly); Try Mode still saves or tags cleanly
    const saved =
      this.scoring.playMode === 'play'
        ? saveHighScoreIfBetter(this.song.id, this.chart.difficulty, {
            score: snap.score,
            grade: snap.grade,
            cleared: snap.cleared,
            fullCombo: snap.fullCombo,
            excellent: snap.excellent,
            maxCombo: snap.maxCombo,
          })
        : { isNewHighScore: false, previousBest: null };

    this.audio.stop();
    if (earlyFail) {
      this.audio.playStageFailSfx();
    } else {
      this.audio.playResultFanfare(snap.cleared);
    }

    const result: PlayResult = {
      songId: this.song.id,
      songTitle: this.song.title,
      songArtist: this.song.artist,
      difficulty: this.chart.difficulty,
      level: this.chart.level,
      score: snap.score,
      noteScore: snap.noteScore,
      shutterBonus: snap.shutterBonus,
      shutterRatio: snap.shutterRatio,
      grade: snap.grade,
      cleared: snap.cleared,
      failedEarly: snap.failedEarly,
      playMode: snap.playMode,
      fullCombo: snap.fullCombo,
      excellent: snap.excellent,
      maxCombo: snap.maxCombo,
      totalNotes: this.scoring.totalNotes,
      counts: snap.counts,
      isNewHighScore: saved.isNewHighScore,
      previousBest: saved.previousBest,
      musicBar: this.scoring.musicBar.map((s) => ({ ...s })),
      avgDeltaMs: snap.avgDeltaMs,
    };

    this.callbacks.onComplete(result);
  }

  private loop = (): void => {
    if (!this.running) return;

    const nowMs = this.getEffectiveSongTimeMs();
    if (!this.paused) {
      this.sweepMisses(nowMs);
      this.scheduleClapAssist(nowMs);

      // Prune expired burst animations
      const nowPerf = performance.now();
      if (this.bursts.length > 0) {
        this.bursts = this.bursts.filter((b) => nowPerf - b.createdPerfMs < BURST_DURATION_MS);
      }
    }

    let countdown: string | null = null;
    if (nowMs < -1200) countdown = 'READY';
    else if (nowMs < -800) countdown = '3';
    else if (nowMs < -400) countdown = '2';
    else if (nowMs < 0) countdown = '1';

    this.renderer.render({
      songTimeMs: nowMs,
      notes: this.chart.notes,
      judgedNoteIds: this.judgedNoteIds,
      bursts: this.bursts,
      panelStates: this.input.getPanelStates(),
      markerSkin: this.settings.markerSkin,
      showKeyHints: this.settings.showKeyHints,
      isPaused: this.paused,
      leadInCountdownText: countdown,
      combo: this.scoring.combo,
      shutterRatio: this.scoring.shutterRatio,
      lastHitPerfMs: this.lastHitPerfMs,
    });

    this.emitHud(nowMs);

    const allJudged =
      this.chart.notes.length > 0 && this.judgedNoteIds.size >= this.chart.notes.length;
    const pastLastNote =
      this.chart.notes.length > 0 &&
      nowMs > this.chart.notes[this.chart.notes.length - 1].timeMs + 1150;

    if (!this.paused && (nowMs >= this.endSongTimeMs || (allJudged && pastLastNote))) {
      this.finishSong();
      return;
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
