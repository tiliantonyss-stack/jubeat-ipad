import type { SynthArrangement, SynthSection } from '../types/game';
export type { SynthArrangement, SynthSection, SynthSectionRole } from '../types/game';

export interface SynthTrackRecipe {
  id: string;
  bpm: number;
  bars: number;
  /** MIDI root notes for each bar's chord progression (loops over bars) */
  chords: number[][];
  /** 16-step melody offsets (index into active chord/scale or MIDI note, null = rest) */
  melodyA: (number | null)[];
  melodyB: (number | null)[];
  /** Bass pattern in 16th-note steps: 0 = rest, 1 = root, 2 = octave */
  bassPattern: number[];
  leadWave: OscillatorType;
  chordWave: OscillatorType;
  swing: number;
  drumStyle: 'pop' | 'euro' | 'electro' | 'trance';
  /** Optional explicit musical section arrangement (defaults to classic_wave arrangement) */
  arrangement?: SynthArrangement;
}

/**
 * Default classic_wave arrangement matching the original hardcoded synth bar thresholds 1:1.
 */
export function defaultArrangement(bars: number): SynthArrangement {
  const outroStart = Math.max(24, bars - 2);
  return {
    sections: [
      { fromBar: 0, toBar: 4, role: 'intro', energy: 0.72, intensity: 0.2 },
      { fromBar: 4, toBar: 12, role: 'verse', energy: 0.85, intensity: 0.45 },
      { fromBar: 12, toBar: 20, role: 'chorus', energy: 1.0, intensity: 0.85 },
      { fromBar: 20, toBar: 24, role: 'breakdown', energy: 0.65, intensity: 0.25 },
      { fromBar: 24, toBar: outroStart, role: 'final', energy: 1.0, intensity: 1.0 },
      { fromBar: outroStart, toBar: bars, role: 'outro', energy: 0.6, intensity: 0.1 },
    ],
  };
}

export function sectionAtBar(arr: SynthArrangement, bar: number): SynthSection {
  for (const s of arr.sections) {
    if (bar >= s.fromBar && bar < s.toBar) return s;
  }
  return arr.sections[arr.sections.length - 1];
}

const bufferCache = new Map<string, AudioBuffer>();

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  // Deterministic PRNG for consistent track rendering
  let seed = 133742;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buf;
}

export async function renderSynthTrack(
  recipe: SynthTrackRecipe,
  targetSampleRate = 44100,
): Promise<AudioBuffer> {
  const sampleRate = Math.max(22050, Math.min(96000, Math.round(targetSampleRate || 44100)));
  const cacheKey = `${recipe.id}@${sampleRate}`;
  const cached = bufferCache.get(cacheKey);
  if (cached) return cached;

  const beatSec = 60 / recipe.bpm;
  const stepSec = beatSec / 4;
  const totalSec = recipe.bars * 4 * beatSec + 1.5;
  const lengthSamples = Math.ceil(totalSec * sampleRate);

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const offline = new OfflineCtx(2, lengthSamples, sampleRate);

  // Master compressor + gentle saturation/gain for bright arcade punch
  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.14;

  const masterGain = offline.createGain();
  masterGain.gain.value = 0.78;
  compressor.connect(masterGain);
  masterGain.connect(offline.destination);

  const noiseBuf = createNoiseBuffer(offline, 0.25);

  const triggerKick = (t: number, punch = 1.0) => {
    const osc = offline.createOscillator();
    const gain = offline.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    gain.gain.setValueAtTime(0.68 * punch, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(gain);
    gain.connect(compressor);
    osc.start(t);
    osc.stop(t + 0.23);
  };

  const triggerSnare = (t: number, level = 1.0) => {
    const noise = offline.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const nGain = offline.createGain();
    nGain.gain.setValueAtTime(0.32 * level, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(compressor);
    noise.start(t);
    noise.stop(t + 0.15);

    const tone = offline.createOscillator();
    const tGain = offline.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(220, t);
    tone.frequency.exponentialRampToValueAtTime(120, t + 0.07);
    tGain.gain.setValueAtTime(0.24 * level, t);
    tGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    tone.connect(tGain);
    tGain.connect(compressor);
    tone.start(t);
    tone.stop(t + 0.1);
  };

  const triggerHat = (t: number, open: boolean, level = 1.0) => {
    const noise = offline.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6800;
    const gain = offline.createGain();
    const dur = open ? 0.14 : 0.045;
    gain.gain.setValueAtTime((open ? 0.16 : 0.11) * level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    noise.connect(hp);
    hp.connect(gain);
    gain.connect(compressor);
    noise.start(t);
    noise.stop(t + dur + 0.01);
  };

  const triggerBass = (t: number, midi: number, dur: number, level = 1.0) => {
    const osc = offline.createOscillator();
    const filter = offline.createBiquadFilter();
    const gain = offline.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(midi), t);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, t);
    filter.frequency.exponentialRampToValueAtTime(340, t + dur * 0.85);
    filter.Q.value = 2.2;

    gain.gain.setValueAtTime(0.24 * level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(compressor);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  const triggerChord = (t: number, notes: number[], dur: number, level = 1.0) => {
    const filter = offline.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2800, t);
    filter.frequency.exponentialRampToValueAtTime(1200, t + dur);

    const gain = offline.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.11 * level, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

    filter.connect(gain);
    gain.connect(compressor);

    for (const midi of notes) {
      const osc = offline.createOscillator();
      osc.type = recipe.chordWave;
      osc.frequency.setValueAtTime(midiToFreq(midi), t);
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    }
  };

  const triggerLead = (t: number, midi: number, dur: number, level = 1.0, panVal = 0) => {
    const osc = offline.createOscillator();
    const osc2 = offline.createOscillator();
    const filter = offline.createBiquadFilter();
    const gain = offline.createGain();
    const panner = offline.createStereoPanner();

    osc.type = recipe.leadWave;
    osc.frequency.setValueAtTime(midiToFreq(midi), t);
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(midiToFreq(midi + 12), t);
    osc2.detune.value = 5;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(4800, t);
    filter.frequency.exponentialRampToValueAtTime(1800, t + dur);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.19 * level, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

    panner.pan.value = panVal;

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(compressor);

    osc.start(t);
    osc2.start(t);
    osc.stop(t + dur + 0.03);
    osc2.stop(t + dur + 0.03);
  };

  const arr = recipe.arrangement ?? defaultArrangement(recipe.bars);

  for (let bar = 0; bar < recipe.bars; bar++) {
    const barStart = bar * 4 * beatSec;
    const chord = recipe.chords[bar % recipe.chords.length];
    const root = chord[0];

    const sec = sectionAtBar(arr, bar);
    const isIntro = sec.role === 'intro';
    const isBreakdown = sec.role === 'breakdown';
    const isChorus = sec.role === 'chorus' || sec.role === 'final';
    const isOutro = sec.role === 'outro';
    const sectionEnergy = sec.energy;

    // Chord stabs
    if (isChorus) {
      triggerChord(barStart, chord, beatSec * 1.6, 1.0);
      triggerChord(barStart + beatSec * 1.5, chord, beatSec * 1.2, 0.85);
      triggerChord(barStart + beatSec * 3.0, chord, beatSec * 0.9, 0.8);
    } else {
      triggerChord(barStart, chord, beatSec * 3.6, sectionEnergy * 0.85);
    }

    const activeMelody = isChorus || sec.role === 'build' || bar % 4 === 3 ? recipe.melodyB : recipe.melodyA;

    for (let step = 0; step < 16; step++) {
      const swingOffset = step % 2 === 1 ? recipe.swing * stepSec : 0;
      const t = barStart + step * stepSec + swingOffset;

      // Drums
      if (!isOutro) {
        if (recipe.drumStyle === 'trance') {
          if (!isBreakdown && step % 4 === 0) triggerKick(t, sectionEnergy);
          if (!isBreakdown && (step === 4 || step === 12)) triggerSnare(t, sectionEnergy * 0.9);
          if (step % 2 === 0) triggerHat(t, step % 4 === 2, sectionEnergy * 0.85);
        } else if (recipe.drumStyle === 'euro') {
          if (step % 4 === 0) triggerKick(t, isBreakdown ? 0.55 : sectionEnergy);
          if (!isIntro && (step === 4 || step === 12)) triggerSnare(t, sectionEnergy);
          if (step % 2 === 1) triggerHat(t, step % 4 === 3, sectionEnergy);
        } else if (recipe.drumStyle === 'electro') {
          if (step === 0 || step === 4 || step === 8 || step === 12 || (isChorus && step === 14)) {
            triggerKick(t, isBreakdown ? 0.5 : sectionEnergy);
          }
          if (!isIntro && (step === 4 || step === 12)) triggerSnare(t, sectionEnergy);
          if (step % 2 === 0 || (isChorus && step % 4 === 3)) {
            triggerHat(t, step === 10, sectionEnergy * 0.9);
          }
        } else {
          // pop
          if (step === 0 || step === 6 || step === 8 || (isChorus && step === 12)) {
            triggerKick(t, isBreakdown ? 0.5 : sectionEnergy);
          }
          if (!isIntro && (step === 4 || step === 12)) triggerSnare(t, sectionEnergy);
          if (step % 2 === 0) triggerHat(t, step === 14, sectionEnergy * 0.8);
        }
      } else if (step === 0 && bar === recipe.bars - 2) {
        triggerKick(t, 0.7);
      }

      // Bassline
      if (!isIntro && !isOutro) {
        const bCode = recipe.bassPattern[step % recipe.bassPattern.length];
        if (bCode > 0) {
          const bassMidi = root - 24 + (bCode === 2 ? 12 : 0);
          triggerBass(t, bassMidi, stepSec * 1.75, sectionEnergy);
        }
      }

      // Melody / sparkling lead
      const melNote = activeMelody[step % activeMelody.length];
      if (melNote !== null && (!isIntro || bar >= 2)) {
        // Transpose slightly relative to chord root to keep harmony fresh
        const harmonyShift = root - recipe.chords[0][0];
        const octaveBoost = isChorus ? 12 : 0;
        const midi = melNote + Math.round(harmonyShift * 0.5) + octaveBoost;
        const pan = ((step % 4) - 1.5) * 0.16;
        triggerLead(t, midi, stepSec * (isChorus ? 1.8 : 1.5), sectionEnergy, pan);
      }
    }
  }

  const rendered = await offline.startRendering();
  bufferCache.set(cacheKey, rendered);
  return rendered;
}
