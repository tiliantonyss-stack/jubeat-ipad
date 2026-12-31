export interface ParsedFilename {
  baseName: string;
  title: string;
  artist: string;
}

export interface BatchPairItem<TFile extends { name: string } = File> {
  audioFile: TFile;
  chartFile: TFile | null;
  title: string;
  artist: string;
}

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|aac|flac|mp4|webm|opus)$/i;
const CHART_EXT_RE = /\.(json|txt|jubeat)$/i;

export function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').trim();
}

export function isAudioOrMediaFile(filename: string, mimeType = ''): boolean {
  if (AUDIO_EXT_RE.test(filename)) return true;
  if (mimeType.startsWith('audio/') || mimeType === 'video/mp4' || mimeType === 'video/webm') {
    return true;
  }
  return false;
}

export function isChartFile(filename: string): boolean {
  return CHART_EXT_RE.test(filename);
}

/**
 * Extracts clean title and artist from a filename like "YOASOBI - 怪物.mp3" or "APT.m4a".
 */
export function parseTrackFilename(filename: string, defaultArtist = 'Custom Import'): ParsedFilename {
  const baseName = stripExtension(filename) || 'Untitled Track';
  // Match common "Artist - Title" separator
  const dashIdx = baseName.indexOf(' - ');
  if (dashIdx > 0 && dashIdx < baseName.length - 3) {
    const artist = baseName.slice(0, dashIdx).trim();
    const title = baseName.slice(dashIdx + 3).trim();
    if (artist && title) {
      return { baseName, title, artist };
    }
  }
  return { baseName, title: baseName, artist: defaultArtist };
}

/**
 * Pairs selected audio/media files with any matching same-basename .json/.txt/.jubeat chart files.
 */
export function pairBatchFiles<TFile extends { name: string; type?: string }>(
  files: readonly TFile[],
  defaultArtist = 'Custom Import',
): { items: BatchPairItem<TFile>[]; ignoredCount: number } {
  const chartByBase = new Map<string, TFile>();
  const audioFiles: TFile[] = [];
  let ignoredCount = 0;

  for (const file of files) {
    if (isChartFile(file.name)) {
      chartByBase.set(stripExtension(file.name).toLowerCase(), file);
    } else if (isAudioOrMediaFile(file.name, file.type ?? '')) {
      audioFiles.push(file);
    } else {
      ignoredCount += 1;
    }
  }

  const items: BatchPairItem<TFile>[] = audioFiles.map((audioFile) => {
    const parsed = parseTrackFilename(audioFile.name, defaultArtist);
    const matchedChart = chartByBase.get(parsed.baseName.toLowerCase()) ?? null;
    return {
      audioFile,
      chartFile: matchedChart,
      title: parsed.title,
      artist: parsed.artist,
    };
  });

  return { items, ignoredCount };
}
