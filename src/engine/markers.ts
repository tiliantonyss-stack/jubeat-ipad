import type { JudgmentType, MarkerSkin } from '../types/game';

export const JUDGMENT_COLORS: Record<JudgmentType, { main: string; glow: string; label: string }> = {
  PERFECT: { main: '#ffd966', glow: 'rgba(255, 208, 72, 0.56)', label: 'PERFECT' },
  GREAT: { main: '#00f0ff', glow: 'rgba(0, 240, 255, 0.50)', label: 'GREAT' },
  GOOD: { main: '#2ef2a4', glow: 'rgba(46, 242, 164, 0.44)', label: 'GOOD' },
  POOR: { main: '#a87dff', glow: 'rgba(168, 125, 255, 0.42)', label: 'POOR' },
  MISS: { main: '#ff2a85', glow: 'rgba(255, 42, 133, 0.40)', label: 'MISS' },
};

export const MARKER_SKIN_INFO: { id: MarkerSkin; name: string; subtitle: string }[] = [
  { id: 'shutter', name: 'Shutter', subtitle: 'Cyber iris-blade mechanical lock' },
  { id: 'ripple', name: 'Ripple', subtitle: 'Holographic cyan radar HUD rings' },
  { id: 'flower', name: 'Flare', subtitle: '8-point neon cyber-star bloom' },
  { id: 'prism', name: 'Prism', subtitle: 'Converging violet-cyan wireframe' },
];

/**
 * Draws an active approaching cyber-electronic jubeat marker inside a smoked-acrylic pad.
 * progress: 0.0 (spawn, 620ms before hit) -> 1.0 (EXACT HIT) -> 1.32 (late decay)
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
  const clamped = Math.max(0, Math.min(1.32, progress));
  // Keep golden peak lock-in tightly focused inside the ±42ms PERFECT hit window!
  const peakProximity = Math.max(0, 1 - Math.abs(1 - clamped) * 9.5);
  const fadeAlpha =
    clamped < 0.1
      ? clamped / 0.1
      : clamped > 1.06
        ? Math.max(0, 1 - (clamped - 1.06) / 0.26)
        : 1;

  ctx.save();
  ctx.globalAlpha = fadeAlpha;

  const inset = size * 0.03;
  const r = size * 0.07;
  roundRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, r);
  ctx.clip();

  switch (skin) {
    case 'shutter':
      drawCyberIrisShutterMarker(ctx, x, y, cx, cy, size, clamped, peakProximity);
      break;
    case 'ripple':
      drawHolographicRippleMarker(ctx, cx, cy, size, clamped, peakProximity);
      break;
    case 'flower':
      drawCyberFlareMarker(ctx, cx, cy, size, clamped, peakProximity);
      break;
    case 'prism':
      drawCyberPrismMarker(ctx, cx, cy, size, clamped, peakProximity);
      break;
  }

  ctx.restore();
}

/**
 * Authentic cyber iris-blade shutter matching Concept Photo 1:
 * Violet/magenta swirling geometric iris blades converging into blazing golden-white lock-in at p=1.0.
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
): void {
  const approach = Math.min(1, p);
  // Linear predictable iris closing so eyes lock effortlessly onto the exact beat impact
  const close = approach;
  const isPeak = peak > 0.28;

  // Translucent neon backdrop tint inside keycap
  const bgGrad = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.56);
  if (isPeak) {
    bgGrad.addColorStop(0, `rgba(255, 236, 150, ${0.28 + peak * 0.34})`);
    bgGrad.addColorStop(0.65, `rgba(255, 196, 61, ${0.18 + peak * 0.2})`);
    bgGrad.addColorStop(1, 'rgba(255, 180, 40, 0.08)');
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
  ctx.shadowColor = isPeak ? '#ffd966' : '#e040fb';
  ctx.shadowBlur = size * (0.09 + peak * 0.08);
  ctx.strokeStyle = isPeak ? '#ffe999' : '#e27dff';
  ctx.lineWidth = Math.max(1.8, size * (0.022 + peak * 0.015));
  roundRectPath(ctx, x + pad, y + pad, size - pad * 2, size - pad * 2, size * 0.055);
  ctx.stroke();
  ctx.restore();

  // 6-blade geometric swirling iris aperture closing from perimeter to center
  const blades = 6;
  const spin = (1 - close) * 0.58;
  const apertureR = size * (0.37 - close * 0.21); // shrinks smoothly to crisp center iris
  const outerR = size * 0.54;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.shadowColor = isPeak ? '#ffcc33' : '#d946ef';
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
      bladeGrad.addColorStop(0, `rgba(255, 250, 220, ${0.46 + peak * 0.3})`);
      bladeGrad.addColorStop(1, `rgba(255, 198, 66, ${0.24 + peak * 0.24})`);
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

    ctx.strokeStyle = isPeak ? '#fff6cc' : '#f09cff';
    ctx.lineWidth = Math.max(1.5, size * 0.022);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Holographic cyan HUD radar rings matching the top-right tile in Concept Photo 1.
 */
function drawHolographicRippleMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  p: number,
  peak: number,
): void {
  const approach = Math.min(1, p);
  const ease = approach;
  const isPeak = peak > 0.28;
  const mainColor = isPeak ? '#ffe074' : '#00f0ff';
  const subColor = isPeak ? '#ffffff' : '#6cf7ff';

  const grad = ctx.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.5);
  grad.addColorStop(0, isPeak ? `rgba(255, 224, 116, ${0.32 + peak * 0.34})` : `rgba(0, 240, 255, ${0.22 + approach * 0.16})`);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);

  ctx.save();
  ctx.shadowColor = mainColor;
  ctx.shadowBlur = size * (0.09 + peak * 0.08);

  // Outer HUD ring with 4 segmented arcs converging to target radius
  const targetR = size * 0.38;
  const outerR = targetR + (1 - approach) * size * 0.12;
  ctx.strokeStyle = mainColor;
  ctx.lineWidth = Math.max(2, size * (0.028 + peak * 0.018));
  for (let i = 0; i < 4; i++) {
    const start = (i * Math.PI) / 2 + 0.18 + (1 - approach) * 0.3;
    const end = ((i + 1) * Math.PI) / 2 - 0.18 + (1 - approach) * 0.3;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, outerR), start, end);
    ctx.stroke();
  }

  // Mid expanding radar ring
  const midR = Math.max(3, size * (0.09 + ease * 0.21));
  ctx.beginPath();
  ctx.arc(cx, cy, midR, 0, Math.PI * 2);
  ctx.strokeStyle = subColor;
  ctx.lineWidth = Math.max(2, size * 0.032);
  ctx.stroke();

  // Inner concentric ring + cardinal HUD crosshair ticks
  const innerR = Math.max(2, size * (0.05 + ease * 0.09));
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.strokeStyle = mainColor;
  ctx.lineWidth = Math.max(1.6, size * 0.022);
  ctx.stroke();

  const t0 = midR + size * 0.025;
  const t1 = Math.min(size * 0.45, outerR + size * 0.04);
  ctx.strokeStyle = subColor;
  ctx.lineWidth = Math.max(1.5, size * 0.02);
  ctx.beginPath();
  ctx.moveTo(cx - t1, cy); ctx.lineTo(cx - t0, cy);
  ctx.moveTo(cx + t0, cy); ctx.lineTo(cx + t1, cy);
  ctx.moveTo(cx, cy - t1); ctx.lineTo(cx, cy - t0);
  ctx.moveTo(cx, cy + t0); ctx.lineTo(cx, cy + t1);
  ctx.stroke();

  // Center luminous core
  ctx.beginPath();
  ctx.arc(cx, cy, size * (0.045 + peak * 0.035), 0, Math.PI * 2);
  ctx.fillStyle = isPeak ? '#ffffff' : '#00f0ff';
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
): void {
  const approach = Math.min(1, p);
  const bloom = 1 - Math.pow(1 - approach, 2);
  const isPeak = peak > 0.35;

  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.46);
  grad.addColorStop(0, isPeak ? `rgba(255, 224, 116, ${0.35 + peak * 0.3})` : `rgba(255, 42, 157, ${0.26 + approach * 0.2})`);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);

  const spikes = 8;
  const dist = size * (0.08 + bloom * 0.2);
  const rx = size * (0.04 + bloom * 0.042);
  const ry = size * (0.1 + bloom * 0.12);
  const spin = (1 - approach) * 0.72;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.shadowColor = isPeak ? '#ffd966' : '#ff2a9d';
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
      : isAlt ? '#ff2a9d' : '#00f0ff';
    ctx.fill();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(0, 0, size * (0.08 + peak * 0.035), 0, Math.PI * 2);
  ctx.fillStyle = isPeak ? '#ffffff' : '#00f0ff';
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
): void {
  const approach = Math.min(1, p);
  const ease = 1 - Math.pow(1 - approach, 2);
  const isPeak = peak > 0.35;

  const outerSide = size * (0.78 - ease * 0.15);
  const rot = (1 - ease) * (Math.PI / 4);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = isPeak ? '#ffd966' : '#8b5cf6';
  ctx.shadowBlur = size * 0.12;

  ctx.rotate(rot);
  ctx.fillStyle = isPeak
    ? `rgba(255, 217, 102, ${0.22 + peak * 0.28})`
    : `rgba(139, 92, 246, ${0.14 + approach * 0.16})`;
  ctx.fillRect(-outerSide / 2, -outerSide / 2, outerSide, outerSide);
  ctx.strokeStyle = isPeak ? '#ffe999' : '#c084fc';
  ctx.lineWidth = Math.max(2.2, size * 0.04);
  ctx.strokeRect(-outerSide / 2, -outerSide / 2, outerSide, outerSide);

  ctx.rotate(-rot * 2 + Math.PI / 4);
  const innerSide = size * (0.14 + ease * 0.38);
  ctx.strokeStyle = isPeak ? '#ffffff' : '#00f0ff';
  ctx.lineWidth = Math.max(1.8, size * 0.032);
  ctx.strokeRect(-innerSide / 2, -innerSide / 2, innerSide, innerSide);

  ctx.fillStyle = isPeak ? '#ffffff' : '#00f0ff';
  const dot = size * (0.075 + peak * 0.04);
  ctx.fillRect(-dot / 2, -dot / 2, dot, dot);
  ctx.restore();
}

/**
 * Crystalline golden PERFECT shard burst & cyber-arcade judgment feedback.
 */
export function drawJudgmentBurst(
  ctx: CanvasRenderingContext2D,
  judgment: JudgmentType,
  x: number,
  y: number,
  size: number,
  ageProgress: number,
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

    // Bright backlit square frame border
    ctx.strokeStyle = style.main;
    ctx.lineWidth = Math.max(2, size * 0.032 * (1 - ageProgress * 0.4));
    roundRectPath(ctx, x + size * 0.04, y + size * 0.04, size * 0.92, size * 0.92, size * 0.05);
    ctx.stroke();

    if (judgment === 'PERFECT') {
      // Crystalline diamond shards bursting outward (matching Concept Photo 1!)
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
