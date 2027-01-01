import { describe, expect, it } from 'vitest';
import {
  detectAcousticFocusType,
  FOCUS_PROFILES,
  FOCUS_QUAD_FAMILIES,
  type AcousticFocusFeatures,
} from '../chartFocus';
import { FOCUS_ORDER } from '../chartLabels';

const BASE: AcousticFocusFeatures = {
  bpm: 130,
  bassShare: 0.32,
  percShare: 0.2,
  contrast: 0.38,
  meanIntensity: 0.55,
  melodicRunShare: 0.25,
  offbeatShare: 0.25,
};

describe('chartFocus profiles & acoustic focus classifier (T4)', () => {
  it('defines positive weight profiles and quad preferences for all 7 focus archetypes', () => {
    for (const focus of FOCUS_ORDER) {
      const weights = FOCUS_PROFILES[focus];
      expect(weights).toBeDefined();
      for (const v of Object.values(weights)) {
        expect(v).toBeGreaterThan(0);
      }
      expect(FOCUS_QUAD_FAMILIES[focus].length).toBeGreaterThan(0);
    }
  });

  it('classifies each acoustic DNA rule in priority order and falls through to flower_symmetry', () => {
    const cases: { label: string; patch: Partial<AcousticFocusFeatures>; expected: string }[] = [
      {
        label: 'Rule 1: quiet & low contrast -> vocal_lyrical',
        patch: { meanIntensity: 0.28, contrast: 0.25, bpm: 170, percShare: 0.4 },
        expected: 'vocal_lyrical',
      },
      {
        label: 'Rule 2: fast & percussive -> stream_xcross',
        patch: { bpm: 170, percShare: 0.35 },
        expected: 'stream_xcross',
      },
      {
        label: 'Rule 3: heavy bass & strong contrast -> chord_anthem',
        patch: { bassShare: 0.6, contrast: 0.52 },
        expected: 'chord_anthem',
      },
      {
        label: 'Rule 4: high melodic run share -> slide_bloom',
        patch: { melodicRunShare: 0.52 },
        expected: 'slide_bloom',
      },
      {
        label: 'Rule 5: mid-tempo offbeat groove -> groove_mixphrase',
        patch: { bpm: 136, offbeatShare: 0.48 },
        expected: 'groove_mixphrase',
      },
      {
        label: 'Rule 6: strong bass drive -> vertical_stomp',
        patch: { bassShare: 0.45, contrast: 0.25 },
        expected: 'vertical_stomp',
      },
      {
        label: 'Rule 7: balanced default -> flower_symmetry',
        patch: {},
        expected: 'flower_symmetry',
      },
    ];

    for (const c of cases) {
      expect(detectAcousticFocusType({ ...BASE, ...c.patch }), c.label).toBe(c.expected);
    }
  });
});
