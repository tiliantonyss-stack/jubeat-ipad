import type {
  ArcArchetype,
  Chart,
  ChartFocusType,
  Difficulty,
  EntryTeachingMethod,
  SongMeta,
} from '../types/game';
import {
  buildAcousticArrangement,
  CRADLE_STARLIGHT_SPEC,
  totalBarsOfAcousticSpec,
  type AcousticTrackSpec,
} from '../audio/acousticTrackSynthesizer';
import {
  defaultArrangement,
  sectionAtBar,
  type SynthTrackRecipe,
} from '../audio/trackSynthesizer';
import type { PreferredQuadFamily } from './bundledTrackCatalog';
import { choreograph, type ChoreoEvent } from './choreographer';
import { choreographEntryMethod } from './entryMethodCharts';
import { structureFromArrangement, toStructureSummary } from './songStructure';

export interface BuiltInSongEntry {
  meta: SongMeta;
  recipe: SynthTrackRecipe;
  acousticSpec?: AcousticTrackSpec;
}

/**
 * Generates synced charts for pure-acoustic multi-section tracks (e.g., Track 01 《搖籃的星光》):
 * - BSC uses the invisible EntryTeachingMethod curriculum (e.g., center_timing on LV.01)
 * - ADV and EXT use the full v4 3-Axis Engine locked 1:1 to piano, guitar, bass & drum phrasing.
 */
function buildAcousticSyncedCharts(
  spec: AcousticTrackSpec,
  levels: Record<Difficulty, number>,
  seed: number,
  focusType: ChartFocusType,
  arcType: ArcArchetype,
  quadFamily: PreferredQuadFamily,
  entryMethod: EntryTeachingMethod,
): { charts: Record<Difficulty, Chart>; structure: ReturnType<typeof toStructureSummary> } {
  const beatMs = 60000 / spec.bpm;
  const stepMs = beatMs / spec.stepsPerBeat;
  const stepsPerBar = spec.beatsPerBar * spec.stepsPerBeat;
  const arr = buildAcousticArrangement(spec);
  const structure = structureFromArrangement(arr, spec.bpm, arcType);

  const makeChart = (difficulty: Difficulty): Chart => {
    const events: ChoreoEvent[] = [];
    let globalBar = 0;

    for (const sec of spec.sections) {
      const isIntro = sec.role === 'intro';
      const isOutro = sec.role === 'outro';
      const isChorus = sec.role === 'chorus' || sec.role === 'final';

      for (let b = 0; b < sec.bars; b++) {
        if (isOutro && b >= 1) {
          globalBar++;
          continue;
        }
        // Start gracefully on bar 1 of intro so players settle into the acoustic opening
        if (isIntro && b === 0) {
          globalBar++;
          continue;
        }

        const barStartMs = globalBar * spec.beatsPerBar * beatMs;
        const melBar = sec.melody[b % sec.melody.length];

        for (let st = 0; st < stepsPerBar; st++) {
          const hasMel = melBar[st] !== null && melBar[st] !== undefined;
          const isDownbeat = st === 0;
          const isHalfBar = st === 4;
          const isBeat = st % spec.stepsPerBeat === 0;
          const hasKick = sec.drums > 0 && (st === 0 || st === 5);
          const hasSnare = sec.drums > 0 && (st === 2 || st === 6);

          let placeNote = false;
          if (difficulty === 'BSC') {
            // Spacious downbeats & half-bar beats (plus melody backbeats on choruses)
            if (isOutro) {
              placeNote = isDownbeat;
            } else if (isIntro) {
              placeNote = isDownbeat || isHalfBar;
            } else if (isChorus) {
              placeNote = isBeat && (hasMel || isDownbeat || isHalfBar);
            } else {
              placeNote = isDownbeat || isHalfBar || (hasSnare && hasMel);
            }
          } else if (difficulty === 'ADV') {
            if (isOutro) {
              placeNote = isDownbeat;
            } else if (isIntro) {
              placeNote = isBeat && (hasMel || isDownbeat);
            } else {
              placeNote = isBeat ? hasMel || hasKick || hasSnare || isDownbeat : isChorus && hasMel;
            }
          } else {
            // EXT: expressive vocal/piano melody + acoustic rhythm phrasing
            if (isOutro) {
              placeNote = isDownbeat;
            } else if (isIntro) {
              placeNote = hasMel || isDownbeat;
            } else {
              placeNote = hasMel || hasKick || hasSnare;
            }
          }

          if (!placeNote) continue;
          const timeMs = Math.round(barStartMs + st * stepMs);
          const strength = isDownbeat ? 2.8 : hasSnare ? 2.3 : hasMel ? 1.95 : 1.5;
          const band: 'low' | 'mid' | 'high' = hasKick && !hasMel ? 'low' : hasSnare && !hasMel ? 'high' : 'mid';
          const isHeavyImpact = isDownbeat || (isChorus && isHalfBar);
          events.push({ timeMs, strength, band, isHeavyImpact });
        }

        globalBar++;
      }
    }

    const seedOffset = difficulty === 'BSC' ? 11 : difficulty === 'ADV' ? 37 : 73;
    const notes =
      difficulty === 'BSC'
        ? choreographEntryMethod(events, {
            method: entryMethod,
            bpm: spec.bpm,
            seed: seed * 31 + seedOffset,
          })
        : choreograph(events, {
            difficulty,
            bpm: spec.bpm,
            focus: focusType,
            seed: seed * 31 + seedOffset,
            chordBias: 1.0,
            maxChordSize: 4,
            preferredQuadFamily: quadFamily,
            structure,
          });

    return { difficulty, level: levels[difficulty], notes };
  };

  return {
    charts: {
      BSC: makeChart('BSC'),
      ADV: makeChart('ADV'),
      EXT: makeChart('EXT'),
    },
    structure: toStructureSummary(structure),
  };
}

/**
 * Generates authentic v4 charts locked 1:1 to each built-in synth track's SynthArrangement:
 * - BSC uses the track's invisible EntryTeachingMethod (step-by-step skill feel without labels)
 * - ADV & EXT use the full v4 3-Axis Engine (Focus x Arc x Motif Development x LoopGuard).
 */
function buildRecipeSyncedCharts(
  recipe: SynthTrackRecipe,
  levels: Record<Difficulty, number>,
  seed: number,
  focusType: ChartFocusType,
  arcType: ArcArchetype,
  quadFamily: PreferredQuadFamily,
  entryMethod: EntryTeachingMethod,
): { charts: Record<Difficulty, Chart>; structure: ReturnType<typeof toStructureSummary> } {
  const beatMs = 60000 / recipe.bpm;
  const stepMs = beatMs / 4;
  const arr = recipe.arrangement ?? defaultArrangement(recipe.bars);
  const structure = structureFromArrangement(arr, recipe.bpm, arcType);

  const isKickStep = (step: number, isChorus: boolean, isBreakdown: boolean): boolean => {
    if (recipe.drumStyle === 'trance') return !isBreakdown && step % 4 === 0;
    if (recipe.drumStyle === 'euro') return step % 4 === 0;
    if (recipe.drumStyle === 'electro') {
      return step === 0 || step === 4 || step === 8 || step === 12 || (isChorus && step === 14);
    }
    return step === 0 || step === 6 || step === 8 || (isChorus && step === 12);
  };

  const isSnareStep = (step: number, isIntro: boolean): boolean => {
    if (isIntro) return false;
    return step === 4 || step === 12;
  };

  const makeChart = (difficulty: Difficulty): Chart => {
    const events: ChoreoEvent[] = [];
    const firstSec = sectionAtBar(arr, 0);
    const startBar = firstSec.role === 'intro' ? 1 : 0;
    const endBar = recipe.bars - 2;

    for (let bar = startBar; bar < endBar; bar++) {
      const barStartMs = bar * 4 * beatMs;
      const sec = sectionAtBar(arr, bar);
      const isIntro = sec.role === 'intro';
      const isBreakdown = sec.role === 'breakdown';
      const isBuild = sec.role === 'build';
      const isChorus = sec.role === 'chorus' || sec.role === 'final';
      const activeMelody = isChorus || isBuild || bar % 4 === 3 ? recipe.melodyB : recipe.melodyA;

      for (let step = 0; step < 16; step++) {
        const hasMelody = activeMelody[step] !== null && (!isIntro || bar >= 2);
        const hasKick = isKickStep(step, isChorus, isBreakdown);
        const hasSnare =
          isSnareStep(step, isIntro) && !(recipe.drumStyle === 'trance' && isBreakdown);
        const hasBass = !isIntro && !isBreakdown && recipe.bassPattern[step] > 0;

        let placeNote = false;

        if (difficulty === 'BSC') {
          if (isBreakdown) {
            placeNote = (step === 0 || step === 8) && (hasKick || hasMelody);
          } else if (step === 0 || step === 8) {
            placeNote = hasKick || hasMelody;
          } else if (step === 4 || step === 12) {
            placeNote = !isIntro && (hasSnare || hasKick || hasMelody);
          }
        } else if (difficulty === 'ADV') {
          if (isIntro || isBreakdown) {
            placeNote = step % 4 === 0 && (hasKick || hasMelody || hasSnare);
          } else if (step % 2 === 0) {
            placeNote = hasMelody || hasKick || hasSnare;
          } else {
            placeNote = (isChorus || (isBuild && sec.intensity >= 0.6)) && hasMelody;
          }
        } else {
          if (isIntro || isBreakdown) {
            placeNote = step % 4 === 0 && (hasKick || hasMelody || hasSnare);
          } else if (sec.intensity < 0.4) {
            placeNote =
              (step % 4 === 0 && (hasKick || hasSnare || hasMelody)) ||
              (step % 2 === 0 && step < 8 && hasMelody);
          } else if (sec.intensity < 0.56) {
            placeNote = step % 2 === 0 && (hasMelody || hasKick || hasSnare);
          } else if (sec.intensity < 0.72) {
            placeNote = (step % 2 === 0 && (hasMelody || hasKick || hasSnare)) || hasMelody;
          } else {
            placeNote =
              hasMelody || hasKick || hasSnare || (isChorus && hasBass && step % 2 === 0);
          }
        }

        if (!placeNote) continue;

        const swingOffsetMs = step % 2 === 1 ? recipe.swing * stepMs : 0;
        const timeMs = Math.round(barStartMs + step * stepMs + swingOffsetMs);
        const strength = hasKick ? 2.8 : hasSnare ? 2.4 : hasMelody ? 1.9 : 1.4;
        const band: 'low' | 'mid' | 'high' =
          hasKick || (hasBass && !hasSnare && !hasMelody)
            ? 'low'
            : hasSnare
              ? 'high'
              : 'mid';
        const isHeavyImpact = (hasKick || hasSnare) && step % 4 === 0;

        events.push({ timeMs, strength, band, isHeavyImpact });
      }
    }

    const finalMs = Math.round((recipe.bars - 2) * 4 * beatMs);
    events.push({ timeMs: finalMs, strength: 3.2, band: 'low', isHeavyImpact: true });

    const seedOffset = difficulty === 'BSC' ? 11 : difficulty === 'ADV' ? 37 : 73;
    const notes =
      difficulty === 'BSC'
        ? choreographEntryMethod(events, {
            method: entryMethod,
            bpm: recipe.bpm,
            seed: seed * 31 + seedOffset,
          })
        : choreograph(events, {
            difficulty,
            bpm: recipe.bpm,
            focus: focusType,
            seed: seed * 31 + seedOffset,
            chordBias: 1.18,
            maxChordSize: 4,
            preferredQuadFamily: quadFamily,
            structure,
          });

    return { difficulty, level: levels[difficulty], notes };
  };

  return {
    charts: {
      BSC: makeChart('BSC'),
      ADV: makeChart('ADV'),
      EXT: makeChart('EXT'),
    },
    structure: toStructureSummary(structure),
  };
}

// Compatible metadata recipe wrapper for Track 01 (actual audio renders via CRADLE_STARLIGHT_SPEC)
const CRADLE_STARLIGHT_RECIPE_META: SynthTrackRecipe = {
  id: CRADLE_STARLIGHT_SPEC.id,
  bpm: CRADLE_STARLIGHT_SPEC.bpm,
  bars: totalBarsOfAcousticSpec(CRADLE_STARLIGHT_SPEC),
  chords: [
    [48, 52, 55, 60],
    [45, 48, 52, 57],
    [41, 45, 48, 53],
    [43, 47, 50, 55],
  ],
  melodyA: [72, null, 74, null, 76, null, 79, null, 76, null, 74, null, 72, null, null, null],
  melodyB: [79, null, 81, null, 79, null, 76, null, 74, null, 76, null, 72, null, null, null],
  bassPattern: [1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0],
  leadWave: 'triangle',
  chordWave: 'sine',
  swing: 0,
  drumStyle: 'pop',
  arrangement: buildAcousticArrangement(CRADLE_STARLIGHT_SPEC),
};

const RECIPES: SynthTrackRecipe[] = [
  {
    id: 'morning-ripple',
    bpm: 120,
    bars: 30,
    chords: [
      [60, 64, 67, 71],
      [57, 60, 64, 67],
      [65, 69, 72, 76],
      [67, 71, 74, 77],
    ],
    melodyA: [72, null, 74, null, 76, null, 79, null, 76, null, 74, null, 72, null, null, null],
    melodyB: [76, null, 79, 76, 81, null, 79, null, 76, 74, 72, null, 74, null, 76, null],
    bassPattern: [1, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 2, 0, 0],
    leadWave: 'triangle',
    chordWave: 'sine',
    swing: 0.04,
    drumStyle: 'pop',
    arrangement: defaultArrangement(30),
  },
  {
    id: 'pastel-skyway',
    bpm: 138,
    bars: 34,
    chords: [
      [62, 66, 69, 73],
      [59, 62, 66, 69],
      [67, 71, 74, 78],
      [69, 73, 76, 79],
    ],
    melodyA: [74, null, 78, null, 81, null, 78, 76, 74, null, 71, null, 73, null, 74, null],
    melodyB: [81, 78, 74, 78, 83, null, 81, 78, 76, null, 78, 81, 78, null, 74, null],
    bassPattern: [1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 2, 1, 0],
    leadWave: 'square',
    chordWave: 'triangle',
    swing: 0.0,
    drumStyle: 'euro',
    arrangement: {
      sections: [
        { fromBar: 0, toBar: 8, role: 'verse', energy: 0.95, intensity: 0.8 },
        { fromBar: 8, toBar: 16, role: 'chorus', energy: 1.0, intensity: 0.9 },
        { fromBar: 16, toBar: 22, role: 'verse', energy: 0.9, intensity: 0.7 },
        { fromBar: 22, toBar: 32, role: 'final', energy: 1.0, intensity: 0.95 },
        { fromBar: 32, toBar: 34, role: 'outro', energy: 0.6, intensity: 0.1 },
      ],
    },
  },
  {
    id: 'knit-prism',
    bpm: 152,
    bars: 36,
    chords: [
      [65, 69, 72, 76],
      [67, 71, 74, 79],
      [64, 67, 71, 74],
      [57, 60, 64, 69],
    ],
    melodyA: [76, null, 77, 79, null, 81, null, 79, 76, null, 72, null, 74, 76, null, null],
    melodyB: [81, 79, 76, 81, 84, null, 81, 79, 77, 76, 74, 76, 79, null, 81, 79],
    bassPattern: [1, 0, 1, 2, 0, 1, 2, 0, 1, 0, 1, 2, 0, 2, 1, 0],
    leadWave: 'sawtooth',
    chordWave: 'triangle',
    swing: 0.02,
    drumStyle: 'electro',
    arrangement: {
      sections: [
        { fromBar: 0, toBar: 4, role: 'intro', energy: 0.62, intensity: 0.18 },
        { fromBar: 4, toBar: 12, role: 'verse', energy: 0.7, intensity: 0.32 },
        { fromBar: 12, toBar: 20, role: 'build', energy: 0.78, intensity: 0.48 },
        { fromBar: 20, toBar: 28, role: 'build', energy: 0.86, intensity: 0.66 },
        { fromBar: 28, toBar: 34, role: 'chorus', energy: 1.0, intensity: 0.92 },
        { fromBar: 34, toBar: 36, role: 'outro', energy: 0.6, intensity: 0.2 },
      ],
    },
  },
  {
    id: 'radiant-overdrive',
    bpm: 175,
    bars: 40,
    chords: [
      [64, 67, 71, 76],
      [60, 64, 67, 72],
      [62, 66, 69, 74],
      [59, 63, 66, 71],
    ],
    melodyA: [76, 79, 83, null, 81, 79, 76, null, 74, 76, 79, null, 78, null, 76, null],
    melodyB: [83, 81, 79, 83, 88, 86, 83, 81, 79, 81, 83, 79, 78, 81, 83, null],
    bassPattern: [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2],
    leadWave: 'sawtooth',
    chordWave: 'sawtooth',
    swing: 0.0,
    drumStyle: 'trance',
    arrangement: {
      sections: [
        { fromBar: 0, toBar: 8, role: 'verse', energy: 0.9, intensity: 0.78 },
        { fromBar: 8, toBar: 20, role: 'chorus', energy: 1.0, intensity: 0.95 },
        { fromBar: 20, toBar: 28, role: 'verse', energy: 0.92, intensity: 0.8 },
        { fromBar: 28, toBar: 38, role: 'chorus', energy: 1.0, intensity: 0.95 },
        { fromBar: 38, toBar: 40, role: 'outro', energy: 0.7, intensity: 0.2 },
      ],
    },
  },
];

const builtCradle = buildAcousticSyncedCharts(
  CRADLE_STARLIGHT_SPEC,
  { BSC: 1, ADV: 4, EXT: 7 },
  9601,
  'vocal_lyrical',
  'slow_burn',
  'center_square',
  'center_timing',
);
const built0 = buildRecipeSyncedCharts(
  RECIPES[0],
  { BSC: 2, ADV: 5, EXT: 7 },
  101,
  'slide_bloom',
  'classic_wave',
  'bloom',
  'orthogonal_slides',
);
const built1 = buildRecipeSyncedCharts(
  RECIPES[1],
  { BSC: 3, ADV: 6, EXT: 8 },
  202,
  'groove_mixphrase',
  'hot_open',
  'full_row',
  'mirror_pairs',
);
const built2 = buildRecipeSyncedCharts(
  RECIPES[2],
  { BSC: 4, ADV: 7, EXT: 9 },
  303,
  'flower_symmetry',
  'slow_burn',
  'center_square',
  'alternating_hands',
);
const built3 = buildRecipeSyncedCharts(
  RECIPES[3],
  { BSC: 5, ADV: 8, EXT: 10 },
  404,
  'stream_xcross',
  'plateau',
  'four_corners',
  'xcross_groove',
);

export const BUILT_IN_SONGS: BuiltInSongEntry[] = [
  {
    recipe: CRADLE_STARLIGHT_RECIPE_META,
    acousticSpec: CRADLE_STARLIGHT_SPEC,
    meta: {
      id: 'cradle-starlight',
      title: '搖籃的星光',
      artist: 'Acoustic Original',
      bpm: 96,
      durationMs: Math.round(
        totalBarsOfAcousticSpec(CRADLE_STARLIGHT_SPEC) * 4 * (60000 / 96) + 1200,
      ),
      offsetMs: 0,
      source: 'builtin',
      focusType: 'vocal_lyrical',
      arcType: 'slow_burn',
      arcConfidence: 1,
      entryMethod: 'center_timing',
      structure: builtCradle.structure,
      jacket: {
        primary: '#ffd15c',
        secondary: '#ff8a5b',
        accent: '#00f0ff',
        bg: '#141126',
        motif: 'ripple',
      },
      charts: builtCradle.charts,
    },
  },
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
      focusType: 'slide_bloom',
      arcType: 'classic_wave',
      arcConfidence: 1,
      entryMethod: 'orthogonal_slides',
      structure: built0.structure,
      jacketUrl: './assets/jackets/morning_ripple.jpg',
      jacket: {
        primary: '#00f0ff',
        secondary: '#0088aa',
        accent: '#ffd966',
        bg: '#08131a',
        motif: 'ripple',
      },
      charts: built0.charts,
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
      focusType: 'groove_mixphrase',
      arcType: 'hot_open',
      arcConfidence: 1,
      entryMethod: 'mirror_pairs',
      structure: built1.structure,
      jacketUrl: './assets/jackets/pastel_skyway.jpg',
      jacket: {
        primary: '#ff4da6',
        secondary: '#ffb84d',
        accent: '#00f0ff',
        bg: '#160d19',
        motif: 'skyway',
      },
      charts: built1.charts,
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
      focusType: 'flower_symmetry',
      arcType: 'slow_burn',
      arcConfidence: 1,
      entryMethod: 'alternating_hands',
      structure: built2.structure,
      jacketUrl: './assets/jackets/knit_prism.jpg',
      jacket: {
        primary: '#c84bff',
        secondary: '#ff2a9d',
        accent: '#00f0ff',
        bg: '#150a1a',
        motif: 'prism',
      },
      charts: built2.charts,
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
      focusType: 'stream_xcross',
      arcType: 'plateau',
      arcConfidence: 1,
      entryMethod: 'xcross_groove',
      structure: built3.structure,
      jacketUrl: './assets/jackets/radiant_overdrive.jpg',
      jacket: {
        primary: '#00f0ff',
        secondary: '#ff2a9d',
        accent: '#ffd966',
        bg: '#0b0c1a',
        motif: 'overdrive',
      },
      charts: built3.charts,
    },
  },
];

export function getBuiltInRecipe(songId: string): SynthTrackRecipe | null {
  return BUILT_IN_SONGS.find((s) => s.meta.id === songId)?.recipe ?? null;
}

export function getBuiltInAcousticSpec(songId: string): AcousticTrackSpec | null {
  return BUILT_IN_SONGS.find((s) => s.meta.id === songId)?.acousticSpec ?? null;
}
