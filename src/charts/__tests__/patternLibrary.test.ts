import { describe, expect, it } from 'vitest';
import {
  BLOOM_SEQUENCE,
  classifyEvent,
  FLOWER_DIAMOND_SEQUENCE,
  isErgonomic,
  panelSignature,
  QUADS_BY_FAMILY,
  SHAPE_BANKS,
  SLIDE_MOTIFS,
  STAIR_MOTIFS,
  transformPanels,
} from '../patternLibrary';

describe('patternLibrary ergonomics, symmetry transforms & classification', () => {
  it('verifies every shape in every bank is ergonomic and has no duplicate panels', () => {
    for (const [family, shapes] of Object.entries(SHAPE_BANKS)) {
      expect(shapes.length).toBeGreaterThan(0);
      for (const shape of shapes) {
        expect(isErgonomic(shape), `${family} [${shape.join(',')}]`).toBe(true);
        expect(new Set(shape).size).toBe(shape.length);
      }
    }

    for (const [quadFamily, quads] of Object.entries(QUADS_BY_FAMILY)) {
      expect(quads.length).toBeGreaterThan(0);
      for (const q of quads) {
        expect(q).toHaveLength(4);
        expect(isErgonomic(q), `quad.${quadFamily} [${q.join(',')}]`).toBe(true);
      }
    }

    for (const shape of [...FLOWER_DIAMOND_SEQUENCE, ...BLOOM_SEQUENCE]) {
      expect(isErgonomic(shape)).toBe(true);
    }

    for (const motif of [...SLIDE_MOTIFS, ...STAIR_MOTIFS]) {
      for (const p of motif) {
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(15);
      }
    }
  });

  it('rejects non-ergonomic 3+ one-hand shapes and out-of-range panels', () => {
    expect(isErgonomic([0, 1, 4])).toBe(false); // 3 left panels
    expect(isErgonomic([2, 3, 7])).toBe(false); // 3 right panels
    expect(isErgonomic([0, 0])).toBe(false); // duplicate
    expect(isErgonomic([-1, 2])).toBe(false);
    expect(isErgonomic([0, 16])).toBe(false);
    expect(isErgonomic([])).toBe(false);
  });

  it('verifies transformPanels is an involution and preserves ergonomics', () => {
    const sample = [0, 1, 7];
    expect(transformPanels(transformPanels(sample, 'flipH'), 'flipH')).toEqual(sample);
    expect(transformPanels(transformPanels(sample, 'flipV'), 'flipV')).toEqual(sample);
    expect(transformPanels(transformPanels(sample, 'rot180'), 'rot180')).toEqual(sample);
    expect(transformPanels(sample, 'identity')).toEqual(sample);

    // flipH then flipV === rot180
    expect(transformPanels(transformPanels(sample, 'flipH'), 'flipV')).toEqual(
      transformPanels(sample, 'rot180'),
    );

    for (const t of ['identity', 'flipH', 'flipV', 'rot180'] as const) {
      for (const shapes of Object.values(SHAPE_BANKS)) {
        for (const s of shapes) {
          expect(isErgonomic(transformPanels(s, t))).toBe(true);
        }
      }
    }
  });

  it('classifies every shape bank accurately back to its own ShapeFamily', () => {
    for (const [family, shapes] of Object.entries(SHAPE_BANKS)) {
      for (const s of shapes) {
        expect(classifyEvent(s), `expected ${family} for [${s.join(',')}]`).toBe(family);
      }
    }
    for (const quads of Object.values(QUADS_BY_FAMILY)) {
      for (const q of quads) {
        expect(classifyEvent(q)).toBe('quad');
      }
    }
    expect(classifyEvent([5])).toBe('single');
    expect(panelSignature([10, 5, 6])).toBe('5,6,10');
  });
});
