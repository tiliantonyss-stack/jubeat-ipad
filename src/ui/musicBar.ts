import type { MusicBarSegment } from '../types/game';

/**
 * Renders the iconic Konami jubeat segmented Music Bar inside a recessed dark cyber trough.
 * Supports both live gameplay mode (progressRatio >= 0) and Song Select chart preview mode (progressRatio < 0).
 */
export function drawMusicBar(
  canvas: HTMLCanvasElement,
  segments: readonly MusicBarSegment[],
  progressRatio: number,
  previewMode = false,
): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(100, Math.floor(rect.width || 280));
  const cssH = Math.max(14, Math.floor(rect.height || 20));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  // Recessed deep cyber-obsidian bar trough
  ctx.fillStyle = '#090d17';
  ctx.fillRect(0, 0, cssW, cssH);

  const count = segments.length;
  if (count === 0) {
    ctx.restore();
    return;
  }

  // Group 120 raw buckets down to ~48 crisp arcade LED blocks for classic jubeat visual punch
  const visualBars = Math.min(54, Math.max(28, Math.floor(cssW / 6)));
  const padX = 4;
  const padY = 3;
  const usableW = cssW - padX * 2;
  const usableH = cssH - padY * 2;
  const slotW = usableW / visualBars;
  const barW = Math.max(1.5, slotW - 1.6);

  let maxNotes = 1;
  const grouped: { notes: number; status: MusicBarSegment['status'] }[] = [];
  for (let b = 0; b < visualBars; b++) {
    const start = Math.floor((b / visualBars) * count);
    const end = Math.max(start + 1, Math.floor(((b + 1) / visualBars) * count));
    let notes = 0;
    let hasMiss = false;
    let hasGreat = false;
    let hasPerfect = false;
    for (let i = start; i < end; i++) {
      const seg = segments[i];
      notes += seg.noteCount;
      if (seg.status === 'miss') hasMiss = true;
      else if (seg.status === 'great') hasGreat = true;
      else if (seg.status === 'perfect') hasPerfect = true;
    }
    if (notes > maxNotes) maxNotes = notes;
    const status: MusicBarSegment['status'] =
      notes === 0
        ? 'empty'
        : hasMiss
          ? 'miss'
          : hasGreat
            ? 'great'
            : hasPerfect
              ? 'perfect'
              : 'unplayed';
    grouped.push({ notes, status });
  }

  for (let b = 0; b < visualBars; b++) {
    const item = grouped[b];
    const x = padX + b * slotW;
    const ratio = item.notes > 0 ? Math.max(0.28, item.notes / maxNotes) : 0.14;
    const barH = previewMode ? Math.max(3, usableH * ratio) : usableH;
    const y = previewMode ? padY + (usableH - barH) / 2 : padY;

    if (previewMode) {
      // Glowing cyan -> gold -> magenta density waveform preview (matching Concept Photo 2)
      const pct = b / visualBars;
      ctx.fillStyle =
        item.notes === 0
          ? '#1b2438'
          : pct < 0.34
            ? '#00e5ff'
            : pct < 0.72
              ? '#ffd15c'
              : '#ff3b9a';
    } else {
      switch (item.status) {
        case 'perfect':
          ctx.fillStyle = '#ffd15c';
          break;
        case 'great':
          ctx.fillStyle = '#2de2ff';
          break;
        case 'miss':
          ctx.fillStyle = '#ff3685';
          break;
        case 'unplayed':
          ctx.fillStyle = '#242e44';
          break;
        default:
          ctx.fillStyle = '#141a28';
          break;
      }
    }

    ctx.fillRect(x, y, barW, barH);
  }

  // Crisp glowing ice-white playhead beam
  if (!previewMode && progressRatio >= 0 && progressRatio <= 1) {
    const px = padX + Math.max(0, Math.min(1, progressRatio)) * usableW;
    ctx.fillStyle = 'rgba(0, 240, 255, 0.35)';
    ctx.fillRect(px - 3, 0, 6, cssH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - 1, 0, 2, cssH);
  }

  ctx.restore();
}
