import type { JacketPalette, SongMeta } from '../types/game';

/**
 * Renders either the bundled high-res Cyber EDM album artwork image or
 * a clean procedural cyber SVG jacket for user-imported custom songs.
 */
export function renderSongJacket(song: Pick<SongMeta, 'title' | 'jacket' | 'jacketUrl'>): string {
  if (song.jacketUrl && /^\.\/assets\/[a-zA-Z0-9_./-]+$/.test(song.jacketUrl)) {
    const safeAlt = song.title
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    return `<img src="${song.jacketUrl}" alt="${safeAlt}" draggable="false" />`;
  }
  return renderJacketSvg(song.jacket, song.title);
}

export function renderJacketSvg(palette: JacketPalette, title: string): string {
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const monogram = safeTitle.slice(0, 2).toUpperCase();

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
      <defs>
        <linearGradient id="cg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${palette.bg}" />
          <stop offset="100%" stop-color="#070a14" />
        </linearGradient>
      </defs>
      <rect width="160" height="160" fill="url(#cg)"/>
      <g opacity="0.14" stroke="${palette.primary}" stroke-width="1">
        <line x1="0" y1="40" x2="160" y2="40"/><line x1="0" y1="80" x2="160" y2="80"/><line x1="0" y1="120" x2="160" y2="120"/>
        <line x1="40" y1="0" x2="40" y2="160"/><line x1="80" y1="0" x2="80" y2="160"/><line x1="120" y1="0" x2="120" y2="160"/>
      </g>
      <polygon points="80,22 134,53 134,107 80,138 26,107 26,53" fill="none" stroke="${palette.primary}" stroke-width="4" opacity="0.85"/>
      <polygon points="80,38 118,60 118,100 80,122 42,100 42,60" fill="${palette.secondary}" opacity="0.22" stroke="${palette.accent}" stroke-width="2.5"/>
      <text x="80" y="90" text-anchor="middle" font-size="32" font-weight="900" fill="#eef6ff" font-family="-apple-system,sans-serif">${monogram}</text>
    </svg>
  `;
}
