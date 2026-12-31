import type { JudgmentType, MarkerSkin, Note } from '../types/game';
import { PANEL_KEY_LABELS, type PanelPressState } from './inputManager';
import { drawJudgmentBurst, drawMarker, roundRectPath } from './markers';

// Original Konami jubeat 25-frame @ 30fps timing (BPM-independent fixed speed):
// Frames 1..16 = 533ms linear approach; Frames 17..24 = 250ms active post-sound grace window
export const MARKER_APPROACH_MS = 533;
export const MARKER_LATE_MS = 250;
export const BURST_DURATION_MS = 340;

export interface ActiveBurst {
  panel: number;
  judgment: JudgmentType;
  createdPerfMs: number;
  deltaMs?: number;
}

export interface RenderFrameState {
  songTimeMs: number;
  notes: readonly Note[];
  judgedNoteIds: ReadonlySet<number>;
  bursts: readonly ActiveBurst[];
  panelStates: readonly PanelPressState[];
  markerSkin: MarkerSkin;
  showKeyHints: boolean;
  isPaused: boolean;
  leadInCountdownText: string | null;
  combo: number;
  shutterRatio: number;
  lastHitPerfMs: number;
}

let cachedStageBg: HTMLImageElement | null = null;
let stageBgReady = false;

function ensureStageImage(): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  if (!cachedStageBg) {
    cachedStageBg = new Image();
    cachedStageBg.onload = () => {
      stageBgReady = true;
    };
    cachedStageBg.src = './assets/cyber_stage_bg.jpg';
  }
  return stageBgReady ? cachedStageBg : null;
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssSize = 400;
  private dpr = 1;
  private gridPadding = 10;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context.');
    }
    this.ctx = ctx;
    ensureStageImage();
    this.resize(400);
  }

  getGridPadding(): number {
    return this.gridPadding;
  }

  resize(squareCssPx: number): void {
    const size = Math.max(220, Math.floor(squareCssPx));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.cssSize = size;
    this.gridPadding = Math.max(7, Math.round(size * 0.02));

    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.canvas.width = Math.round(size * this.dpr);
    this.canvas.height = Math.round(size * this.dpr);
  }

  render(state: RenderFrameState): void {
    const ctx = this.ctx;
    const size = this.cssSize;
    const nowPerf = performance.now();

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, size, size);

    const outerRadius = Math.max(8, Math.round(size * 0.02));
    const pad = this.gridPadding;
    const gap = Math.max(6, Math.round(size * 0.017));
    const cellSize = (size - pad * 2 - gap * 3) / 4;
    const cellRadius = Math.max(5, Math.round(cellSize * 0.065));

    // 1. Matte-black physical cabinet backing
    roundRectPath(ctx, 0, 0, size, size, outerRadius);
    ctx.fillStyle = '#090b10';
    ctx.fill();

    // Clip inner playfield region for the continuous Cyber EDM Stage + Shutter + Combo Watermark
    ctx.save();
    roundRectPath(ctx, pad - 2, pad - 2, size - (pad - 2) * 2, size - (pad - 2) * 2, outerRadius * 0.7);
    ctx.clip();

    // LAYER 1: Continuous Cyber EDM Laser Stage Backdrop behind all 16 translucent panels
    const stageImg = ensureStageImage();
    if (stageImg) {
      ctx.drawImage(stageImg, 0, 0, size, size);
      // Slight atmospheric dark glaze so markers pop with arcade precision
      ctx.fillStyle = 'rgba(6, 10, 20, 0.24)';
      ctx.fillRect(0, 0, size, size);
    } else {
      const fallback = ctx.createRadialGradient(size * 0.5, size * 0.3, size * 0.05, size * 0.5, size * 0.5, size * 0.72);
      fallback.addColorStop(0, '#132744');
      fallback.addColorStop(0.55, '#121229');
      fallback.addColorStop(1, '#070912');
      ctx.fillStyle = fallback;
      ctx.fillRect(0, 0, size, size);
    }

    // LAYER 2: Dynamic Anodized-Titanium Cyber Stage Shutter doors (retract outward as shutterRatio 0 -> 1)
    this.drawCyberStageShutter(ctx, size, state.shutterRatio);

    // LAYER 3: Translucent Center COMBO Watermark behind center 4 panels (5, 6, 9, 10)
    if (state.combo >= 2) {
      const hitAge = Math.max(0, Math.min(1, (nowPerf - state.lastHitPerfMs) / 140));
      const pulseScale = 1 + (1 - hitAge) * 0.08;
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.scale(pulseScale, pulseScale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const numSize = Math.round(size * 0.145);
      ctx.font = `900 ${numSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif`;
      ctx.shadowColor = 'rgba(0, 240, 255, 0.35)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = 'rgba(235, 246, 255, 0.62)';
      ctx.fillText(String(state.combo), 0, -size * 0.015);

      const lblSize = Math.round(size * 0.036);
      ctx.font = `800 ${lblSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
      ctx.shadowBlur = 10;
      ctx.fillStyle = 'rgba(186, 224, 246, 0.58)';
      ctx.fillText('COMBO', 0, size * 0.068);
      ctx.restore();
    }

    ctx.restore(); // end stage backdrop clip

    // Precompute cell rectangles
    const cellRects: { x: number; y: number }[] = [];
    for (let i = 0; i < 16; i++) {
      const row = Math.floor(i / 4);
      const col = i % 4;
      cellRects.push({
        x: pad + col * (cellSize + gap),
        y: pad + row * (cellSize + gap),
      });
    }

    // Draw matte-black physical mullion channels separating the 16 square windows
    ctx.fillStyle = '#0c0e14';
    for (let i = 1; i < 4; i++) {
      const mx = pad + i * cellSize + (i - 1) * gap;
      const my = pad + i * cellSize + (i - 1) * gap;
      ctx.fillRect(mx, 0, gap, size);
      ctx.fillRect(0, my, size, gap);
    }
    // Outer frame rim
    ctx.strokeStyle = '#252a38';
    ctx.lineWidth = 2;
    roundRectPath(ctx, 1, 1, size - 2, size - 2, outerRadius);
    ctx.stroke();

    // LAYER 4: 16 Translucent Smoked-Acrylic Physical Arcade Keycaps + Corner L-Brackets
    for (let i = 0; i < 16; i++) {
      const { x, y } = cellRects[i];
      const press = state.panelStates[i];
      const sincePress = nowPerf - press.lastPressPerfMs;
      const flashAlpha = press.active
        ? 1.0
        : sincePress < 160
          ? (1 - sincePress / 160) * 0.78
          : 0;

      // Subtle translucent smoked-glass tint
      roundRectPath(ctx, x, y, cellSize, cellSize, cellRadius);
      ctx.fillStyle = 'rgba(8, 12, 22, 0.34)';
      ctx.fill();

      // Diagonal smoked-acrylic glass light reflection sheen
      ctx.save();
      roundRectPath(ctx, x + 1, y + 1, cellSize - 2, cellSize - 2, cellRadius);
      ctx.clip();
      const glare = ctx.createLinearGradient(x, y, x + cellSize * 0.85, y + cellSize * 0.85);
      glare.addColorStop(0, 'rgba(255, 255, 255, 0.085)');
      glare.addColorStop(0.42, 'rgba(255, 255, 255, 0.02)');
      glare.addColorStop(0.44, 'rgba(0, 0, 0, 0)');
      glare.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
      ctx.fillStyle = glare;
      ctx.fillRect(x, y, cellSize, cellSize);
      ctx.restore();

      // Crisp electric-cyan backlit touch illumination
      if (flashAlpha > 0.01) {
        ctx.save();
        roundRectPath(ctx, x, y, cellSize, cellSize, cellRadius);
        const glow = ctx.createRadialGradient(
          x + cellSize / 2,
          y + cellSize / 2,
          cellSize * 0.05,
          x + cellSize / 2,
          y + cellSize / 2,
          cellSize * 0.72,
        );
        glow.addColorStop(0, `rgba(0, 240, 255, ${0.38 * flashAlpha})`);
        glow.addColorStop(0.7, `rgba(110, 59, 255, ${0.18 * flashAlpha})`);
        glow.addColorStop(1, `rgba(0, 240, 255, ${0.06 * flashAlpha})`);
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.restore();
      }

      // Recessed smoked-glass bevel edge
      ctx.save();
      roundRectPath(ctx, x + 0.75, y + 0.75, cellSize - 1.5, cellSize - 1.5, cellRadius);
      if (flashAlpha > 0.12) {
        ctx.shadowColor = '#00f0ff';
        ctx.shadowBlur = 12 * flashAlpha;
        ctx.strokeStyle = `rgba(0, 240, 255, ${0.58 + flashAlpha * 0.42})`;
        ctx.lineWidth = 2.0;
      } else {
        ctx.strokeStyle = 'rgba(138, 156, 186, 0.34)';
        ctx.lineWidth = 1.3;
      }
      ctx.stroke();
      ctx.restore();

      // Precision Konami jubeat inner corner L-brackets (┌ ┐ └ ┘)
      const bOff = Math.max(6, Math.round(cellSize * 0.085));
      const bLen = Math.max(7, Math.round(cellSize * 0.11));
      ctx.strokeStyle =
        flashAlpha > 0.15
          ? `rgba(180, 248, 255, ${0.65 + flashAlpha * 0.35})`
          : 'rgba(180, 198, 224, 0.36)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(x + bOff, y + bOff + bLen); ctx.lineTo(x + bOff, y + bOff); ctx.lineTo(x + bOff + bLen, y + bOff);
      // Top-right
      ctx.moveTo(x + cellSize - bOff - bLen, y + bOff); ctx.lineTo(x + cellSize - bOff, y + bOff); ctx.lineTo(x + cellSize - bOff, y + bOff + bLen);
      // Bottom-left
      ctx.moveTo(x + bOff, y + cellSize - bOff - bLen); ctx.lineTo(x + bOff, y + cellSize - bOff); ctx.lineTo(x + bOff + bLen, y + cellSize - bOff);
      // Bottom-right
      ctx.moveTo(x + cellSize - bOff - bLen, y + cellSize - bOff); ctx.lineTo(x + cellSize - bOff, y + cellSize - bOff); ctx.lineTo(x + cellSize - bOff, y + cellSize - bOff - bLen);
      ctx.stroke();

      // Optional subtle desktop 4x4 keyboard hint
      if (state.showKeyHints) {
        const labelSize = Math.max(10, Math.round(cellSize * 0.125));
        ctx.font = `700 ${labelSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = 'rgba(205, 224, 248, 0.34)';
        ctx.fillText(PANEL_KEY_LABELS[i], x + cellSize - bOff, y + cellSize - bOff + 1);
      }
    }

    // LAYER 5: Active Approaching Cyber Markers
    const nowSongMs = state.songTimeMs;
    for (let i = 0; i < state.notes.length; i++) {
      const note = state.notes[i];
      if (state.judgedNoteIds.has(note.id)) continue;

      const deltaFromHit = nowSongMs - note.timeMs;
      if (deltaFromHit < -MARKER_APPROACH_MS) break;
      if (deltaFromHit > MARKER_LATE_MS) continue;

      const progress = (deltaFromHit + MARKER_APPROACH_MS) / MARKER_APPROACH_MS;
      const { x, y } = cellRects[note.panel];
      drawMarker(ctx, state.markerSkin, x, y, cellSize, progress);
    }

    // Post-hit crystalline judgment bursts (with FAST / SLOW cue)
    for (let i = 0; i < state.bursts.length; i++) {
      const burst = state.bursts[i];
      const age = (nowPerf - burst.createdPerfMs) / BURST_DURATION_MS;
      if (age >= 0 && age < 1) {
        const { x, y } = cellRects[burst.panel];
        drawJudgmentBurst(ctx, burst.judgment, x, y, cellSize, age, burst.deltaMs);
      }
    }

    // Lead-in READY / 3 / 2 / 1 sleek cyber-titanium overlay
    if (state.leadInCountdownText && !state.isPaused) {
      ctx.save();
      const pillW = Math.min(size * 0.52, 230);
      const pillH = Math.max(44, size * 0.115);
      const px = (size - pillW) / 2;
      const py = (size - pillH) / 2;
      const cut = 11;

      ctx.beginPath();
      ctx.moveTo(px + cut, py);
      ctx.lineTo(px + pillW - cut, py);
      ctx.lineTo(px + pillW, py + cut);
      ctx.lineTo(px + pillW, py + pillH - cut);
      ctx.lineTo(px + pillW - cut, py + pillH);
      ctx.lineTo(px + cut, py + pillH);
      ctx.lineTo(px, py + pillH - cut);
      ctx.lineTo(px, py + cut);
      ctx.closePath();

      ctx.fillStyle = 'rgba(11, 15, 25, 0.92)';
      ctx.shadowColor = 'rgba(0, 240, 255, 0.45)';
      ctx.shadowBlur = 22;
      ctx.fill();
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.shadowColor = 'rgba(255, 255, 255, 0.5)';
      ctx.shadowBlur = 10;
      const fSize = Math.round(pillH * 0.52);
      ctx.font = `900 ${fSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(state.leadInCountdownText, size / 2, size / 2 + 1);
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Draws sleek dark anodized-titanium mechanical Stage Shutter doors around the perimeter.
   * At shutterRatio = 0.0 -> doors cover outer 28% on each edge.
   * At shutterRatio = 1.0 -> doors fully retract to a sleek 4% hardware trim, exposing the full cyber stage!
   */
  private drawCyberStageShutter(
    ctx: CanvasRenderingContext2D,
    size: number,
    shutterRatio: number,
  ): void {
    const clamped = Math.max(0, Math.min(1, shutterRatio));
    const reach = size * (0.26 - clamped * 0.215); // shrinks cleanly from 26% -> 4.5%
    const chamfer = size * 0.06;

    const metalGrad = ctx.createLinearGradient(0, 0, size, size);
    metalGrad.addColorStop(0, 'rgba(34, 40, 54, 0.88)');
    metalGrad.addColorStop(0.5, 'rgba(20, 24, 34, 0.92)');
    metalGrad.addColorStop(1, 'rgba(13, 16, 24, 0.94)');

    const drawSideDoor = (isRight: boolean) => {
      ctx.save();
      ctx.beginPath();
      if (!isRight) {
        ctx.moveTo(0, size * 0.06);
        ctx.lineTo(reach, size * 0.06 + chamfer);
        ctx.lineTo(reach, size * 0.94 - chamfer);
        ctx.lineTo(0, size * 0.94);
      } else {
        ctx.moveTo(size, size * 0.06);
        ctx.lineTo(size - reach, size * 0.06 + chamfer);
        ctx.lineTo(size - reach, size * 0.94 - chamfer);
        ctx.lineTo(size, size * 0.94);
      }
      ctx.closePath();
      ctx.fillStyle = metalGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(135, 162, 198, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    };

    const drawBottomDoor = () => {
      const bReach = reach * 0.72;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(size * 0.14, size);
      ctx.lineTo(size * 0.14 + chamfer, size - bReach);
      ctx.lineTo(size * 0.86 - chamfer, size - bReach);
      ctx.lineTo(size * 0.86, size);
      ctx.closePath();
      ctx.fillStyle = metalGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.25)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    };

    drawSideDoor(false);
    drawSideDoor(true);
    drawBottomDoor();
  }
}
