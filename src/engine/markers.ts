import type { JudgmentType, MarkerSkin } from '../types/game';

export const JUDGMENT_COLORS: Record<JudgmentType, { main: string; glow: string; label: string }> = {
  PERFECT: { main: '#ffd966', glow: 'rgba(255, 208, 72, 0.56)', label: 'PERFECT' },
  GREAT: { main: '#00f0ff', glow: 'rgba(0, 240, 255, 0.50)', label: 'GREAT' },
  GOOD: { main: '#2ef2a4', glow: 'rgba(46, 242, 164, 0.44)', label: 'GOOD' },
  POOR: { main: '#a87dff', glow: 'rgba(168, 125, 255, 0.42)', label: 'POOR' },
  MISS: { main: '#ff2a85', glow: 'rgba(255, 42, 133, 0.40)', label: 'MISS' },
};

export const MARKER_SKIN_INFO: { id: MarkerSkin; name: string; subtitle: string }[] = [
  { id: 'shutter', name: 'Shutter', subtitle: 'Classic 25F iris-blade mechanical lock' },
  { id: 'ripple', name: 'Ripple', subtitle: 'Holographic cyan radar HUD rings' },
  { id: 'flower', name: 'Flare', subtitle: '8-point neon cyber-star bloom' },
  { id: 'prism', name: 'Prism', subtitle: 'Converging violet-cyan wireframe' },
];

interface GracePalette {
  main: string;
  soft: string;
  glow: string;
  rgbaInner: string;
  rgbaOuter: string;
}

/**
 * Returns the visual color cue for the post-sound grace window (progress > 1.0):
 * - +43..+83ms  (lateFrac 0.17..0.34): GREAT (Electric Cyan)
 * - +84..+167ms (lateFrac 0.34..0.67): GOOD  (Emerald Mint — still keeps combo!)
 * - +168..+250ms (lateFrac 0.67..1.00): POOR (Dimming Violet — final chance before MISS)
 */
function getGracePalette(lateFrac: number): GracePalette {
  if (lateFrac <= 0.34) {
    return {
      main: '#00f0ff',
      soft: '#aef9ff',
      glow: '#00f0ff',
      rgbaInner: 'rgba(0, 240, 255, 0.34)',
      rgbaOuter: 'rgba(0, 160, 210, 0.16)',
    };
  }
  if (lateFrac <= 0.68) {
    return {
      main: '#2ef2a4',
      soft: '#b9ffe0',
      glow: '#2ef2a4',
      rgbaInner: 'rgba(46, 242, 164, 0.30)',
      rgbaOuter: 'rgba(20, 170, 118, 0.14)',
    };
  }
  return {
    main: '#a87dff',
    soft: '#d9c6ff',
    glow: '#a87dff',
    rgbaInner: 'rgba(168, 125, 255, 0.24)',
    rgbaOuter: 'rgba(110, 68, 196, 0.12)',
  };
}

/**
 * Draws an active approaching Konami jubeat 25-frame @ 30fps marker inside a smoked-acrylic pad.
 *
 * Lifecycle (fixed duration, BPM-independent):
 * - progress 0.00 -> 1.00: Frames 1..16 (-533ms -> 0ms) predictable linear Predict / Approach
 * - progress 0.92 -> 1.08: Frame 16 (-42ms -> +42ms) PERFECT blazing golden-white lock-in
 * - progress 1.08 -> 1.47: Frames 17..25 (+43ms -> +250ms) visible Post-Sound Grace Re-Opening
 *   (Cyan GREAT -> Mint GOOD -> Violet POOR before MISS)
 */
export function drawMarker(
  ctx: CanvasRenderingContext2D,
  skin: MarkerSkin,
  x: number,
  y: number,
  size: number,
  progress: number,
): void {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const clamped = Math.max(0, Math.min(1.48, progress));

  // Peak golden flash strictly centered on the ±42ms PERFECT hit window (±0.08 progress)
  const peakProximity = Math.max(0, 1 - Math.abs(1 - clamped) / 0.085);
  // Post-sound grace progress: 0.0 at t=0ms -> 1.0 at t=+250ms
  const lateFrac = clamped > 1.0 ? Math.min(1, (clamped - 1.0) / 0.47) : 0;

  // Stay 100% readable across the entire GREAT/GOOD grace window; fade gently only during POOR
  const fadeAlpha =
    clamped < 0.08
      ? clamped / 0.08
      : clamped > 1.32
        ? Math.max(0.16, 1 - ((clamped - 1.32) / 0.16) * 0.84)
        : 1;

  ctx.save();
  ctx.globalAlpha = fadeAlpha;

  const inset = size * 0.03;
  const r = size * 0.07;
  roundRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, r);
  ctx.clip();

  switch (skin) {
    case 'shutter':
      drawCyberIrisShutterMarker(ctx, x, y, cx, cy, size, clamped, peakProximity, lateFrac);
      break;
    case 'ripple':
      drawHolographicRippleMarker(ctx, cx, cy, size, clamped, peakProximity, lateFrac);
      break;
    case 'flower':
      drawCyberFlareMarker(ctx, cx, cy, size, clamped, peakProximity, lateFrac);
      break;
    case 'prism':
      drawCyberPrismMarker(ctx, cx, cy, size, clamped, peakProximity, lateFrac);
      break;
  }

  ctx.restore();
}

/**
 * Authentic Konami jubeat 25-frame Shutter marker:
 * - Predict (-533ms -> 0ms): 6 violet-magenta iris blades close linearly toward center.
 * - Impact (±42ms PERFECT): Full shutter lock with blazing golden-white flash.
 * - Post-Sound Grace (+43ms -> +250ms): Blades smoothly re-open outward in Cyan -> Mint -> Violet.
 */
function drawCyberIrisShutterMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cx: number,
  cy: number,
  size: number,
  p: number,
  peak: number,
  lateFrac: number,
): void {
  const approach = Math.min(1, p);
  const isPeak = peak > 0.25;
  const isGrace = lateFrac > 0.16 && !isPeak;
  const grace = isGrace ? getGracePalette(lateFrac) : null;

  // Translucent neon backdrop tint inside keycap
  const bgGrad = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.56);
  if (isPeak) {
    bgGrad.addColorStop(0, `rgba(255, 240, 165, ${0.32 + peak * 0.36})`);
    bgGrad.addColorStop(0.65, `rgba(255, 196, 61, ${0.20 + peak * 0.22})`);
    bgGrad.addColorStop(1, 'rgba(255, 180, 40, 0.08)');
  } else if (grace) {
    bgGrad.addColorStop(0, grace.rgbaInner);
    bgGrad.addColorStop(0.7, grace.rgbaOuter);
    bgGrad.addColorStop(1, 'rgba(12, 10, 26, 0.04)');
  } else {
    bgGrad.addColorStop(0, `rgba(217, 70, 239, ${0.12 + approach * 0.14})`);
    bgGrad.addColorStop(0.7, `rgba(110, 59, 255, ${0.14 + approach * 0.1})`);
    bgGrad.addColorStop(1, 'rgba(12, 10, 26, 0.06)');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(x, y, size, size);

  // Outer illuminated square neon frame
  const pad = size * 0.055;
  ctx.save();
  ctx.shadowColor = isPeak ? '#ffd966' : grace ? grace.glow : '#e040fb';
  ctx.shadowBlur = size * (0.09 + peak * 0.08);
  ctx.strokeStyle = isPeak ? '#ffe999' : grace ? grace.main : '#e27dff';
  ctx.lineWidth = Math.max(1.8, size * (0.022 + peak * 0.015));
  roundRectPath(ctx, x + pad, y + pad, size - pad * 2, size - pad * 2, size * 0.055);
  ctx.stroke();
  ctx.restore();

  // 6-blade geometric iris: closes linearly on approach, locks at center at p=1.0,
  // then visibly re-opens outward during the post-sound grace period!
  const blades = 6;
  const openBack = lateFrac > 0 ? Math.min(1, lateFrac * 1.15) : 0;
  const spin = lateFrac > 0 ? -openBack * 0.48 : (1 - approach) * 0.58;
  const closedApertureR = size * 0.15;
  const apertureR =
    lateFrac > 0
      ? closedApertureR + openBack * size * 0.27
      : size * (0.37 - approach * 0.22);
  const outerR = size * 0.54;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.shadowColor = isPeak ? '#ffcc33' : grace ? grace.glow : '#d946ef';
  ctx.shadowBlur = size * 0.08;

  for (let i = 0; i < blades; i++) {
    const a0 = (i / blades) * Math.PI * 2;
    const a1 = ((i + 1) / blades) * Math.PI * 2;
    const aMid = a0 + 0.42;

    const ix0 = Math.cos(a0) * apertureR;
    const iy0 = Math.sin(a0) * apertureR;
    const ox0 = Math.cos(aMid) * outerR;
    const oy0 = Math.sin(aMid) * outerR;
    const ox1 = Math.cos(a1 + 0.22) * outerR;
    const oy1 = Math.sin(a1 + 0.22) * outerR;
    const ix1 = Math.cos(a1) * apertureR;
    const iy1 = Math.sin(a1) * apertureR;

    const bladeGrad = ctx.createLinearGradient(ix0, iy0, ox0, oy0);
    if (isPeak) {
      bladeGrad.addColorStop(0, `rgba(255, 250, 220, ${0.50 + peak * 0.32})`);
      bladeGrad.addColorStop(1, `rgba(255, 198, 66, ${0.26 + peak * 0.24})`);
    } else if (grace) {
      bladeGrad.addColorStop(0, grace.rgbaInner);
      bladeGrad.addColorStop(1, grace.rgbaOuter);
    } else {
      bladeGrad.addColorStop(0, `rgba(240, 140, 255, ${0.28 + approach * 0.2})`);
      bladeGrad.addColorStop(1, `rgba(130, 50, 220, ${0.14 + approach * 0.14})`);
    }

    ctx.beginPath();
    ctx.moveTo(ix0, iy0);
    ctx.lineTo(ox0, oy0);
    ctx.lineTo(ox1, oy1);
    ctx.lineTo(ix1, iy1);
    ctx.closePath();
    ctx.fillStyle = bladeGrad;
    ctx.fill();

    ctx.strokeStyle = isPeak ? '#fff6cc' : grace ? grace.soft : '#f09cff';
    ctx.lineWidth = Math.max(1.5, size * 0.022);
    ctx.stroke();
  }

  // Crisp center golden lock ring right on PERFECT impact
  if (isPeak) {
    ctx.beginPath();
    ctx.arc(0, 0, closedApertureR * 0.85, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 252, 225, ${0.55 + peak * 0.45})`;
    ctx.lineWidth = Math.max(2, size * 0.03);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Holographic cyan HUD radar rings with linear approach, golden lock, and expanding grace rings.
 */
function drawHolographicRippleMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  p: number,
  peak: number,
  lateFrac: number,
): void {
  const approach = Math.min(1, p);
  const isPeak = peak > 0.25;
  const isGrace = lateFrac > 0.16 && !isPeak;
  const grace = isGrace ? getGracePalette(lateFrac) : null;

  const mainColor = isPeak ? '#ffe074' : grace ? grace.main : '#00f0ff';
  const subColor = isPeak ? '#ffffff' : grace ? grace.soft : '#6cf7ff';

  const grad = ctx.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.5);
  grad.addColorStop(
    0,
    isPeak
      ? `rgba(255, 224, 116, ${0.34 + peak * 0.34})`
      : grace
        ? grace.rgbaInner
        : `rgba(0, 240, 255, ${0.22 + approach * 0.16})`,
  );
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);

  ctx.save();
  ctx.shadowColor = mainColor;
  ctx.shadowBlur = size * (0.09 + peak * 0.08);

  // Outer HUD ring converges linearly to targetR, then expands outward during late grace
  const targetR = size * 0.36;
  const outerR =
    lateFrac > 0
      ? targetR + lateFrac * size * 0.12
      : targetR + (1 - approach) * size * 0.14;
  ctx.strokeStyle = mainColor;
  ctx.lineWidth = Math.max(2, size * (0.028 + peak * 0.018));
  for (let i = 0; i < 4; i++) {
    const rot = lateFrac > 0 ? -lateFrac * 0.35 : (1 - approach) * 0.3;
    const start = (i * Math.PI) / 2 + 0.18 + rot;
    const end = ((i + 1) * Math.PI) / 2 - 0.18 + rot;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, outerR), start, end);
    ctx.stroke();
  }

  // Mid expanding radar ring meets target at p=1.0, then continues blooming gently
  const midR = Math.max(3, size * (0.09 + approach * 0.21 + lateFrac * 0.09));
  ctx.beginPath();
  ctx.arc(cx, cy, midR, 0, Math.PI * 2);
  ctx.strokeStyle = subColor;
  ctx.lineWidth = Math.max(2, size * 0.032);
  ctx.stroke();

  // Inner concentric ring + cardinal crosshair ticks
  const innerR = Math.max(2, size * (0.05 + approach * 0.09 + lateFrac * 0.06));
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.strokeStyle = mainColor;
  ctx.lineWidth = Math.max(1.6, size * 0.022);
  ctx.stroke();

  const t0 = midR + size * 0.025;
  const t1 = Math.min(size * 0.46, outerR + size * 0.04);
  ctx.strokeStyle = subColor;
  ctx.lineWidth = Math.max(1.5, size * 0.02);
  ctx.beginPath();
  ctx.moveTo(cx - t1, cy); ctx.lineTo(cx - t0, cy);
  ctx.moveTo(cx + t0, cy); ctx.lineTo(cx + t1, cy);
  ctx.moveTo(cx, cy - t1); ctx.lineTo(cx, cy - t0);
  ctx.moveTo(cx, cy + t0); ctx.lineTo(cx, cy + t1);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, size * (0.045 + peak * 0.035), 0, Math.PI * 2);
  ctx.fillStyle = isPeak ? '#ffffff' : mainColor;
  ctx.fill();
  ctx.restore();
}

function drawCyberFlareMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  p: number,
  peak: number,
  lateFrac: number,
): void {
  const approach = Math.min(1, p);
  const isPeak = peak > 0.25;
  const isGrace = lateFrac > 0.16 && !isPeak;
  const grace = isGrace ? getGracePalette(lateFrac) : null;

  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.46);
  grad.addColorStop(
    0,
    isPeak
      ? `rgba(255, 224, 116, ${0.35 + peak * 0.3})`
      : grace
        ? grace.rgbaInner
        : `rgba(255, 42, 157, ${0.26 + approach * 0.2})`,
  );
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);

  const spikes = 8;
  // Linear bloom to full star on exact beat, then petals drift outward in grace period
  const dist = size * (0.08 + approach * 0.20 + lateFrac * 0.12);
  const rx = size * (0.04 + approach * 0.042 * (1 - lateFrac * 0.35));
  const ry = size * (0.10 + approach * 0.11 * (1 - lateFrac * 0.25));
  const spin = lateFrac > 0 ? -lateFrac * 0.45 : (1 - approach) * 0.72;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.shadowColor = isPeak ? '#ffd966' : grace ? grace.glow : '#ff2a9d';
  ctx.shadowBlur = size * 0.1;

  for (let i = 0; i < spikes; i++) {
    const angle = (i / spikes) * Math.PI * 2;
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -dist - ry);
    ctx.lineTo(rx, -dist);
    ctx.lineTo(0, -dist + ry * 0.65);
    ctx.lineTo(-rx, -dist);
    ctx.closePath();

    const isAlt = i % 2 === 0;
    ctx.fillStyle = isPeak
      ? isAlt ? '#ffe074' : '#ffffff'
      : grace
        ? isAlt ? grace.main : grace.soft
        : isAlt ? '#ff2a9d' : '#00f0ff';
    ctx.fill();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(0, 0, size * (0.08 + peak * 0.035) * (1 - lateFrac * 0.4), 0, Math.PI * 2);
  ctx.fillStyle = isPeak ? '#ffffff' : grace ? grace.main : '#00f0ff';
  ctx.fill();
  ctx.restore();
}

function drawCyberPrismMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  p: number,
  peak: number,
  lateFrac: number,
): void {
  const approach = Math.min(1, p);
  const isPeak = peak > 0.25;
  const isGrace = lateFrac > 0.16 && !isPeak;
  const grace = isGrace ? getGracePalette(lateFrac) : null;

  const outerSide =
    lateFrac > 0
      ? size * (0.63 + lateFrac * 0.22)
      : size * (0.80 - approach * 0.17);
  const rot = lateFrac > 0 ? -lateFrac * (Math.PI / 6) : (1 - approach) * (Math.PI / 4);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = isPeak ? '#ffd966' : grace ? grace.glow : '#8b5cf6';
  ctx.shadowBlur = size * 0.12;

  ctx.rotate(rot);
  ctx.fillStyle = isPeak
    ? `rgba(255, 217, 102, ${0.24 + peak * 0.28})`
    : grace
      ? grace.rgbaOuter
      : `rgba(139, 92, 246, ${0.14 + approach * 0.16})`;
  ctx.fillRect(-outerSide / 2, -outerSide / 2, outerSide, outerSide);
  ctx.strokeStyle = isPeak ? '#ffe999' : grace ? grace.main : '#c084fc';
  ctx.lineWidth = Math.max(2.2, size * 0.04);
  ctx.strokeRect(-outerSide / 2, -outerSide / 2, outerSide, outerSide);

  ctx.rotate(-rot * 2 + Math.PI / 4);
  const innerSide = size * (0.14 + approach * 0.42 + lateFrac * 0.16);
  ctx.strokeStyle = isPeak ? '#ffffff' : grace ? grace.soft : '#00f0ff';
  ctx.lineWidth = Math.max(1.8, size * 0.032);
  ctx.strokeRect(-innerSide / 2, -innerSide / 2, innerSide, innerSide);

  ctx.fillStyle = isPeak ? '#ffffff' : grace ? grace.main : '#00f0ff';
  const dot = size * (0.075 + peak * 0.04) * (1 - lateFrac * 0.4);
  ctx.fillRect(-dot / 2, -dot / 2, dot, dot);
  ctx.restore();
}

/**
 * Crystalline golden PERFECT shard burst & cyber-arcade judgment feedback
 * with Konami jubeat-style FAST / SLOW micro-indicator on non-PERFECT hits.
 */
export function drawJudgmentBurst(
  ctx: CanvasRenderingContext2D,
  judgment: JudgmentType,
  x: number,
  y: number,
  size: number,
  ageProgress: number,
  deltaMs?: number,
): void {
  if (ageProgress < 0 || ageProgress >= 1) return;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const style = JUDGMENT_COLORS[judgment];
  const alpha = Math.max(0, 1 - Math.pow(ageProgress, 1.55));

  ctx.save();
  ctx.globalAlpha = alpha;

  const inset = size * 0.025;
  roundRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, size * 0.07);
  ctx.clip();

  // Illuminated pad flash wash + bright frame
  ctx.fillStyle = style.glow;
  ctx.globalAlpha = alpha * (judgment === 'MISS' ? 0.22 : 0.45);
  ctx.fillRect(x, y, size, size);

  ctx.globalAlpha = alpha;
  if (judgment !== 'MISS') {
    ctx.save();
    ctx.shadowColor = style.main;
    ctx.shadowBlur = size * 0.14;

    ctx.strokeStyle = style.main;
    ctx.lineWidth = Math.max(2, size * 0.032 * (1 - ageProgress * 0.4));
    roundRectPath(ctx, x + size * 0.04, y + size * 0.04, size * 0.92, size * 0.92, size * 0.05);
    ctx.stroke();

    if (judgment === 'PERFECT') {
      const shards = 10;
      for (let i = 0; i < shards; i++) {
        const angle = (i / shards) * Math.PI * 2 + 0.22;
        const dist = size * (0.14 + ageProgress * (0.28 + (i % 3) * 0.06));
        const sx = cx + Math.cos(angle) * dist;
        const sy = cy + Math.sin(angle) * dist;
        const len = size * (0.095 - ageProgress * 0.045);
        const wid = len * 0.42;

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(len, 0);
        ctx.lineTo(0, wid);
        ctx.lineTo(-len * 0.6, 0);
        ctx.lineTo(0, -wid);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? '#fff7d1' : '#ffd24d';
        ctx.fill();
        ctx.restore();
      }
    } else {
      const ringR = size * (0.2 + ageProgress * 0.36);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = style.main;
      ctx.lineWidth = Math.max(2, size * 0.04 * (1 - ageProgress * 0.55));
      ctx.stroke();
    }
    ctx.restore();
  } else {
    const d = size * 0.17;
    ctx.strokeStyle = style.main;
    ctx.lineWidth = Math.max(2.5, size * 0.042);
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d);
    ctx.lineTo(cx + d, cy + d);
    ctx.moveTo(cx + d, cy - d);
    ctx.lineTo(cx - d, cy + d);
    ctx.stroke();
  }

  // Crisp futuristic geometric arcade judgment label
  const liftY = cy - ageProgress * size * 0.05;
  const fontSize = Math.max(11, Math.round(size * 0.155));
  ctx.font = `900 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(3, fontSize * 0.22);
  ctx.strokeStyle = 'rgba(8, 10, 18, 0.92)';
  ctx.strokeText(style.label, cx, liftY);
  ctx.fillStyle = judgment === 'PERFECT' ? '#fff4c2' : style.main;
  ctx.fillText(style.label, cx, liftY);

  // Subtle Konami jubeat FAST / SLOW timing tag underneath non-PERFECT hits
  if (
    judgment !== 'PERFECT' &&
    judgment !== 'MISS' &&
    typeof deltaMs === 'number' &&
    Math.abs(deltaMs) > 42
  ) {
    const isSlow = deltaMs > 0;
    const subSize = Math.max(9, Math.round(size * 0.095));
    ctx.font = `900 ${subSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.lineWidth = Math.max(2.2, subSize * 0.24);
    ctx.strokeStyle = 'rgba(6, 8, 16, 0.92)';
    const subY = liftY + fontSize * 0.92;
    const subLabel = isSlow ? 'SLOW' : 'FAST';
    ctx.strokeText(subLabel, cx, subY);
    ctx.fillStyle = isSlow ? '#ffb84d' : '#64f0ff';
    ctx.fillText(subLabel, cx, subY);
  }

  ctx.restore();
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
