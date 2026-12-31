import type { Chart, Difficulty, Note } from '../types/game';

export interface ParsedChartBundle {
  title?: string;
  artist?: string;
  bpm?: number;
  offsetMs?: number;
  charts: Partial<Record<Difficulty, Chart>>;
}

const VALID_DIFFS: ReadonlySet<string> = new Set(['BSC', 'ADV', 'EXT']);

const CIRCLED_NUMS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
const EMPTY_SYMBOLS = new Set(['□', '口', '・', '.', '-', '_', '×', 'x', 'X']);

function isPanelSymbol(ch: string): boolean {
  if (EMPTY_SYMBOLS.has(ch)) return false;
  if (CIRCLED_NUMS.includes(ch)) return true;
  if (/^[0-9A-Za-z]$/.test(ch)) return true;
  return false;
}

/**
 * Parses a JSON beatmap string.
 * Supports either single-chart format:
 *   { title?, artist?, bpm?, offsetMs?, difficulty?, level?, notes: [{ timeMs, panel }] }
 * or multi-chart format:
 *   { title?, artist?, bpm?, offsetMs?, charts: { BSC?: {...}, ADV?: {...}, EXT?: {...} } }
 */
export function parseJsonChart(raw: string): ParsedChartBundle {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Invalid JSON chart: ${(err as Error).message}`);
  }

  if (!data || typeof data !== 'object') {
    throw new Error('JSON chart must be an object.');
  }

  const bundle: ParsedChartBundle = {
    title: typeof data.title === 'string' ? data.title.trim() : undefined,
    artist: typeof data.artist === 'string' ? data.artist.trim() : undefined,
    bpm: typeof data.bpm === 'number' && data.bpm > 0 ? data.bpm : undefined,
    offsetMs: typeof data.offsetMs === 'number' ? data.offsetMs : undefined,
    charts: {},
  };

  const normalizeNotes = (rawNotes: unknown): Note[] => {
    if (!Array.isArray(rawNotes)) {
      throw new Error('Chart "notes" must be an array.');
    }
    const notes: Note[] = [];
    rawNotes.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const obj = item as Record<string, unknown>;
      const timeMs = Number(obj.timeMs ?? obj.time);
      const panel = Number(obj.panel);
      if (!Number.isFinite(timeMs) || timeMs < 0) {
        throw new Error(`Note #${idx + 1} has invalid timeMs.`);
      }
      if (!Number.isInteger(panel) || panel < 0 || panel > 15) {
        throw new Error(`Note #${idx + 1} has invalid panel "${panel}" (must be 0..15).`);
      }
      notes.push({ id: idx + 1, timeMs: Math.round(timeMs), panel });
    });
    notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);
    return notes;
  };

  if (data.charts && typeof data.charts === 'object') {
    const chartMap = data.charts as Record<string, unknown>;
    for (const key of Object.keys(chartMap)) {
      const diff = key.toUpperCase();
      if (!VALID_DIFFS.has(diff)) continue;
      const entry = chartMap[key] as Record<string, unknown>;
      if (!entry || typeof entry !== 'object') continue;
      const notes = normalizeNotes(entry.notes);
      const level = clampLevel(Number(entry.level ?? 5));
      bundle.charts[diff as Difficulty] = {
        difficulty: diff as Difficulty,
        level,
        notes,
      };
    }
  } else if (Array.isArray(data.notes)) {
    const diffRaw = typeof data.difficulty === 'string' ? data.difficulty.toUpperCase() : 'EXT';
    const diff = (VALID_DIFFS.has(diffRaw) ? diffRaw : 'EXT') as Difficulty;
    const level = clampLevel(Number(data.level ?? 6));
    bundle.charts[diff] = {
      difficulty: diff,
      level,
      notes: normalizeNotes(data.notes),
    };
  } else {
    throw new Error('JSON chart must contain either "notes" or "charts".');
  }

  if (Object.keys(bundle.charts).length === 0) {
    throw new Error('No valid BSC/ADV/EXT charts found in JSON file.');
  }

  return bundle;
}

/**
 * Parses classic jubeat Memo (.txt / .jubeat) format!
 *
 * Example Memo block (4 rows = 1 measure = 4 beats):
 *   t=140
 *   o=0
 *   ①□□② |①-②-|
 *   □③④□ |③-④-|
 *   □□□□ |----|
 *   □□□□ |----|
 *
 * Also supports multi-beat chords (same symbol on multiple panels) and compact 4-beat rhythm bars.
 */
export function parseMemoChart(raw: string, fallbackBpm = 130): ParsedChartBundle {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  let title: string | undefined;
  let artist: string | undefined;
  let bpm = fallbackBpm;
  let offsetMs = 0;
  let difficulty: Difficulty = 'EXT';
  let level = 7;

  // Each measure has 4 grid lines (4 chars each) + up to 4 rhythm bars (between |...|)
  const notes: Note[] = [];
  let nextId = 1;
  let currentTimeMs = 0;

  interface MeasureRow {
    grid: string[]; // 4 chars
    rhythm: string | null; // content inside |...|
  }
  let pendingRows: MeasureRow[] = [];

  const flushMeasure = () => {
    if (pendingRows.length === 0) return;
    // Pad to 4 rows if truncated
    while (pendingRows.length < 4) {
      pendingRows.push({ grid: ['-', '-', '-', '-'], rhythm: null });
    }
    const beatMs = 60000 / bpm;

    // Map each symbol in the 4x4 grid to the list of panels (0..15) where it appears
    const symbolToPanels = new Map<string, number[]>();
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const ch = pendingRows[r].grid[c];
        if (isPanelSymbol(ch)) {
          const list = symbolToPanels.get(ch) ?? [];
          list.push(r * 4 + c);
          symbolToPanels.set(ch, list);
        }
      }
    }

    // Parse rhythm bars: each of the 4 rows typically represents 1 beat (4 beats per measure)
    const rhythmBars = pendingRows
      .map((row) => row.rhythm)
      .filter((r): r is string => r !== null);

    if (rhythmBars.length > 0) {
      const beatsPerBar = 4 / rhythmBars.length;
      rhythmBars.forEach((bar, barIdx) => {
        const chars = Array.from(bar).filter((c) => c !== ' ');
        const subdiv = Math.max(1, chars.length);
        const barStartMs = currentTimeMs + barIdx * beatsPerBar * beatMs;
        const slotMs = (beatsPerBar * beatMs) / subdiv;

        chars.forEach((ch, slotIdx) => {
          if (!isPanelSymbol(ch)) return;
          const panels = symbolToPanels.get(ch);
          if (!panels || panels.length === 0) return;
          const t = Math.round(barStartMs + slotIdx * slotMs + offsetMs);
          for (const panel of panels) {
            notes.push({ id: nextId++, timeMs: Math.max(0, t), panel });
          }
        });
      });
    } else if (symbolToPanels.size > 0) {
      // Fallback if no |...| rhythm bars: distribute unique symbols evenly across the 4-beat measure
      const symbols = Array.from(symbolToPanels.keys());
      const slotMs = (4 * beatMs) / Math.max(4, symbols.length);
      symbols.forEach((sym, idx) => {
        const t = Math.round(currentTimeMs + idx * slotMs + offsetMs);
        for (const panel of symbolToPanels.get(sym)!) {
          notes.push({ id: nextId++, timeMs: Math.max(0, t), panel });
        }
      });
    }

    currentTimeMs += 4 * beatMs;
    pendingRows = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) {
      if (pendingRows.length >= 4) flushMeasure();
      continue;
    }

    // Header directives: t=150, bpm=150, o=200, offset=200, title=..., artist=..., diff=..., level=...
    const headerMatch = line.match(/^([a-zA-Z_]+)\s*[:=]\s*(.+)$/);
    if (headerMatch && !line.includes('|')) {
      const key = headerMatch[1].toLowerCase();
      const val = headerMatch[2].trim();
      if (key === 't' || key === 'bpm') {
        const parsed = parseFloat(val);
        if (Number.isFinite(parsed) && parsed > 20 && parsed < 400) {
          flushMeasure();
          bpm = parsed;
        }
      } else if (key === 'o' || key === 'offset') {
        const parsed = parseFloat(val);
        if (Number.isFinite(parsed)) {
          // Memo offsets are sometimes seconds (e.g. 0.5) or ms (500)
          offsetMs = Math.abs(parsed) < 20 ? parsed * 1000 : parsed;
        }
      } else if (key === 'title') {
        title = val;
      } else if (key === 'artist') {
        artist = val;
      } else if (key === 'level' || key === 'lv') {
        level = clampLevel(parseInt(val, 10));
      } else if (key === 'diff' || key === 'difficulty') {
        const up = val.toUpperCase();
        if (up.startsWith('B')) difficulty = 'BSC';
        else if (up.startsWith('A')) difficulty = 'ADV';
        else if (up.startsWith('E')) difficulty = 'EXT';
      }
      continue;
    }

    // Measure row with optional rhythm bar: e.g. "①□□② |①-②-|" or "1..2 |1-2-|"
    const pipeMatch = line.match(/^(.+?)\s*\|([^|]*)\|/);
    const gridPart = (pipeMatch ? pipeMatch[1] : line).replace(/\s+/g, '');
    const gridChars = Array.from(gridPart);

    if (gridChars.length === 4) {
      pendingRows.push({
        grid: gridChars,
        rhythm: pipeMatch ? pipeMatch[2] : null,
      });
      if (pendingRows.length === 4) {
        flushMeasure();
      }
    }
  }

  flushMeasure();

  if (notes.length === 0) {
    throw new Error('Could not find any notes in the Memo chart text.');
  }

  notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);

  return {
    title,
    artist,
    bpm,
    offsetMs,
    charts: {
      [difficulty]: {
        difficulty,
        level,
        notes,
      },
    },
  };
}

/** Auto-detects JSON vs jubeat Memo format from raw chart text. */
export function parseChartAuto(raw: string, fallbackBpm = 130): ParsedChartBundle {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonChart(trimmed);
  }
  return parseMemoChart(trimmed, fallbackBpm);
}

function clampLevel(lvl: number): number {
  if (!Number.isFinite(lvl)) return 5;
  return Math.max(1, Math.min(10, Math.round(lvl)));
}
