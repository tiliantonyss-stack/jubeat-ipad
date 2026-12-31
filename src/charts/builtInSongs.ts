import type { Chart, Difficulty, Note, SongMeta } from '../types/game';
import type { SynthTrackRecipe } from '../audio/trackSynthesizer';

export interface BuiltInSongEntry {
  meta: SongMeta;
  recipe: SynthTrackRecipe;
}

/**
 * Generates authentic jubeat 4x4 geometric patterns locked 1:1 to each track's
 * ACTUAL synth drums (kick/snare), melody notes (melodyA/melodyB), bassline, and swing timing.
 * Zero phantom notes on silent rests!
 */
function buildRecipeSyncedCharts(
  recipe: SynthTrackRecipe,
  levels: Record<Difficulty, number>,
  seed: number,
): Record<Difficulty, Chart> {
  const beatMs = 60000 / recipe.bpm;
  const stepMs = beatMs / 4;

  // Recognizable ergonomic 4x4 jubeat shapes
  const phrases: number[][] = [
    [5, 6, 10, 9], // center box
    [1, 2, 6, 5], // upper box
    [9, 10, 14, 13], // lower box
    [0, 1, 2, 3], // top sweep
    [12, 13, 14, 15], // bottom sweep
    [4, 5, 6, 7], // mid-top sweep
    [8, 9, 10, 11], // mid-bot sweep
    [0, 5, 10, 15], // main diagonal
    [3, 6, 9, 12], // counter diagonal
    [1, 4, 9, 14], // knight cascade
    [2, 7, 10, 13], // mirror cascade
    [0, 4, 8, 12], // left rail
    [3, 7, 11, 15], // right rail
  ];

  const isKickStep = (step: number, isChorus: boolean, isBreakdown: boolean): boolean => {
    if (recipe.drumStyle === 'trance') return !isBreakdown && step % 4 === 0;
    if (recipe.drumStyle === 'euro') return step % 4 === 0;
    if (recipe.drumStyle === 'electro') {
      return step === 0 || step === 4 || step === 8 || step === 12 || (isChorus && step === 14);
    }
    // pop
    return step === 0 || step === 6 || step === 8 || (isChorus && step === 12);
  };

  const isSnareStep = (step: number, isIntro: boolean): boolean => {
    if (isIntro) return false;
    return step === 4 || step === 12;
  };

  const makeChart = (difficulty: Difficulty): Chart => {
    const notes: Note[] = [];
    let nextId = 1;
    let s = seed * 31 + (difficulty === 'BSC' ? 7 : difficulty === 'ADV' ? 19 : 53);
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };

    // Start at bar 1 beat 0 so player gets a crisp 4-beat intro groove
    const startBar = 1;
    const endBar = recipe.bars - 2; // Outro bars have no drums/bass

    for (let bar = startBar; bar < endBar; bar++) {
      const barStartMs = bar * 4 * beatMs;
      const isIntro = bar < 4;
      const isBreakdown = bar >= 20 && bar < 24;
      const isChorus = (bar >= 12 && bar < 20) || (bar >= 24 && bar < endBar);
      const activeMelody = isChorus || bar % 4 === 3 ? recipe.melodyB : recipe.melodyA;

      const phraseA = phrases[Math.floor(rand() * phrases.length)];
      const phraseB = phrases[Math.floor(rand() * phrases.length)];
      let hitIdx = 0;

      for (let step = 0; step < 16; step++) {
        const hasMelody = activeMelody[step] !== null && (!isIntro || bar >= 2);
        const hasKick = isKickStep(step, isChorus, isBreakdown);
        const hasSnare = isSnareStep(step, isIntro) && !(recipe.drumStyle === 'trance' && isBreakdown);
        const hasBass = !isIntro && recipe.bassPattern[step] > 0;

        let placeNote = false;
        let addChord = false;

        if (difficulty === 'BSC') {
          // Basic: locked strictly to real downbeat kicks/snares & strong melody beats
          if (step === 0 || step === 8) {
            placeNote = hasKick || hasMelody;
          } else if (step === 4 || step === 12) {
            placeNote = !isBreakdown && (hasSnare || hasKick || hasMelody);
          }
        } else if (difficulty === 'ADV') {
          // Advanced: follows real melody notes on 8ths + every real kick & snare
          if (step % 2 === 0) {
            placeNote = hasMelody || hasKick || hasSnare;
          } else {
            // Allow odd 16th-step hits ONLY when the synth lead actually plays a note there in chorus!
            placeNote = isChorus && hasMelody;
          }
          addChord = isChorus && step === 0 && (hasKick || hasMelody);
        } else {
          // Extreme: 100% locked to real melody notes + every real kick/snare + chorus bass accents
          placeNote = hasMelody || hasKick || hasSnare || (isChorus && hasBass && step % 2 === 0);
          addChord =
            (isChorus && (step === 0 || step === 4 || step === 8 || step === 12) && (hasKick || hasSnare)) ||
            (!isIntro && !isBreakdown && step === 0 && hasKick && hasMelody);
        }

        if (!placeNote) continue;

        // Exact swing offset matching trackSynthesizer.ts!
        const swingOffsetMs = step % 2 === 1 ? recipe.swing * stepMs : 0;
        const timeMs = Math.round(barStartMs + step * stepMs + swingOffsetMs);
        const srcPhrase = step < 8 ? phraseA : phraseB;
        const panel = srcPhrase[hitIdx % srcPhrase.length];
        hitIdx++;

        notes.push({ id: nextId++, timeMs, panel });

        if (addChord) {
          const row = Math.floor(panel / 4);
          const col = panel % 4;
          let mirrorPanel = row * 4 + (3 - col);
          if (mirrorPanel === panel) {
            mirrorPanel = ((row + 1) % 4) * 4 + ((col + 2) % 4);
          }
          notes.push({ id: nextId++, timeMs, panel: mirrorPanel });
        }
      }
    }

    // Final climax chord right on the outro downbeat kick (bar = recipe.bars - 2, step 0)
    const finalMs = Math.round((recipe.bars - 2) * 4 * beatMs);
    notes.push({ id: nextId++, timeMs: finalMs, panel: 5 });
    notes.push({ id: nextId++, timeMs: finalMs, panel: 6 });
    if (difficulty !== 'BSC') {
      notes.push({ id: nextId++, timeMs: finalMs, panel: 9 });
      notes.push({ id: nextId++, timeMs: finalMs, panel: 10 });
    }

    notes.sort((a, b) => a.timeMs - b.timeMs || a.panel - b.panel);
    return { difficulty, level: levels[difficulty], notes };
  };

  return {
    BSC: makeChart('BSC'),
    ADV: makeChart('ADV'),
    EXT: makeChart('EXT'),
  };
}

const RECIPES: SynthTrackRecipe[] = [
  {
    id: 'morning-ripple',
    bpm: 120,
    bars: 30, // 60s
    chords: [
      [60, 64, 67, 71], // Cmaj7
      [57, 60, 64, 67], // Am7
      [65, 69, 72, 76], // Fmaj7
      [67, 71, 74, 77], // G7
    ],
    melodyA: [72, null, 74, null, 76, null, 79, null, 76, null, 74, null, 72, null, null, null],
    melodyB: [76, null, 79, 76, 81, null, 79, null, 76, 74, 72, null, 74, null, 76, null],
    bassPattern: [1, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 2, 0, 0],
    leadWave: 'triangle',
    chordWave: 'sine',
    swing: 0.04,
    drumStyle: 'pop',
  },
  {
    id: 'pastel-skyway',
    bpm: 138,
    bars: 34, // ~59s
    chords: [
      [62, 66, 69, 73], // Dmaj7
      [59, 62, 66, 69], // Bm7
      [67, 71, 74, 78], // Gmaj7
      [69, 73, 76, 79], // A7
    ],
    melodyA: [74, null, 78, null, 81, null, 78, 76, 74, null, 71, null, 73, null, 74, null],
    melodyB: [81, 78, 74, 78, 83, null, 81, 78, 76, null, 78, 81, 78, null, 74, null],
    bassPattern: [1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 2, 1, 0],
    leadWave: 'square',
    chordWave: 'triangle',
    swing: 0.0,
    drumStyle: 'euro',
  },
  {
    id: 'knit-prism',
    bpm: 152,
    bars: 36, // ~57s
    chords: [
      [65, 69, 72, 76], // Fmaj7
      [67, 71, 74, 79], // G6
      [64, 67, 71, 74], // Em7
      [57, 60, 64, 69], // Am
    ],
    melodyA: [76, null, 77, 79, null, 81, null, 79, 76, null, 72, null, 74, 76, null, null],
    melodyB: [81, 79, 76, 81, 84, null, 81, 79, 77, 76, 74, 76, 79, null, 81, 79],
    bassPattern: [1, 0, 1, 2, 0, 1, 2, 0, 1, 0, 1, 2, 0, 2, 1, 0],
    leadWave: 'sawtooth',
    chordWave: 'triangle',
    swing: 0.02,
    drumStyle: 'electro',
  },
  {
    id: 'radiant-overdrive',
    bpm: 175,
    bars: 40, // ~55s
    chords: [
      [64, 67, 71, 76], // Em
      [60, 64, 67, 72], // C
      [62, 66, 69, 74], // D
      [59, 63, 66, 71], // B
    ],
    melodyA: [76, 79, 83, null, 81, 79, 76, null, 74, 76, 79, null, 78, null, 76, null],
    melodyB: [83, 81, 79, 83, 88, 86, 83, 81, 79, 81, 83, 79, 78, 81, 83, null],
    bassPattern: [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2],
    leadWave: 'sawtooth',
    chordWave: 'sawtooth',
    swing: 0.0,
    drumStyle: 'trance',
  },
];

export const BUILT_IN_SONGS: BuiltInSongEntry[] = [
  {
    recipe: RECIPES[0],
    meta: {
      id: 'morning-ripple',
      title: 'Morning Ripple',
      artist: 'Aqua Studio',
      bpm: 120,
      durationMs: Math.round(RECIPES[0].bars * 4 * (60000 / 120) + 1200),
      offsetMs: 0,
      source: 'builtin',
      jacketUrl: './assets/jackets/morning_ripple.jpg',
      jacket: {
        primary: '#00f0ff',
        secondary: '#0088aa',
        accent: '#ffd966',
        bg: '#08131a',
        motif: 'ripple',
      },
      charts: buildRecipeSyncedCharts(RECIPES[0], { BSC: 2, ADV: 5, EXT: 7 }, 101),
    },
  },
  {
    recipe: RECIPES[1],
    meta: {
      id: 'pastel-skyway',
      title: 'Pastel Skyway',
      artist: 'Lumina Beats',
      bpm: 138,
      durationMs: Math.round(RECIPES[1].bars * 4 * (60000 / 138) + 1200),
      offsetMs: 0,
      source: 'builtin',
      jacketUrl: './assets/jackets/pastel_skyway.jpg',
      jacket: {
        primary: '#ff4da6',
        secondary: '#ffb84d',
        accent: '#00f0ff',
        bg: '#160d19',
        motif: 'skyway',
      },
      charts: buildRecipeSyncedCharts(RECIPES[1], { BSC: 3, ADV: 6, EXT: 8 }, 202),
    },
  },
  {
    recipe: RECIPES[2],
    meta: {
      id: 'knit-prism',
      title: 'Knit & Prism',
      artist: 'KnitWorks',
      bpm: 152,
      durationMs: Math.round(RECIPES[2].bars * 4 * (60000 / 152) + 1200),
      offsetMs: 0,
      source: 'builtin',
      jacketUrl: './assets/jackets/knit_prism.jpg',
      jacket: {
        primary: '#c84bff',
        secondary: '#ff2a9d',
        accent: '#00f0ff',
        bg: '#150a1a',
        motif: 'prism',
      },
      charts: buildRecipeSyncedCharts(RECIPES[2], { BSC: 4, ADV: 7, EXT: 9 }, 303),
    },
  },
  {
    recipe: RECIPES[3],
    meta: {
      id: 'radiant-overdrive',
      title: 'Radiant Overdrive',
      artist: 'Solaris-X',
      bpm: 175,
      durationMs: Math.round(RECIPES[3].bars * 4 * (60000 / 175) + 1200),
      offsetMs: 0,
      source: 'builtin',
      jacketUrl: './assets/jackets/radiant_overdrive.jpg',
      jacket: {
        primary: '#00f0ff',
        secondary: '#ff2a9d',
        accent: '#ffd966',
        bg: '#0b0c1a',
        motif: 'overdrive',
      },
      charts: buildRecipeSyncedCharts(RECIPES[3], { BSC: 5, ADV: 8, EXT: 10 }, 404),
    },
  },
];

export function getBuiltInRecipe(songId: string): SynthTrackRecipe | null {
  return BUILT_IN_SONGS.find((s) => s.meta.id === songId)?.recipe ?? null;
}
