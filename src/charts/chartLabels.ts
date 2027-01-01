import type { ArcArchetype, ChartFocusType, SectionRole } from '../types/game';

export const CHART_FOCUS_LABELS: Record<ChartFocusType, string> = {
  flower_symmetry: 'FLOWER SYM',
  slide_bloom: 'SLIDE BLOOM',
  stream_xcross: 'STREAM CROSS',
  chord_anthem: 'CHORD FOCUS',
  groove_mixphrase: 'GROOVE 混フレ',
  vertical_stomp: 'VERTICAL UP/DN',
  vocal_lyrical: 'MELODY FLOW',
};

export const ARC_LABELS: Record<ArcArchetype, string> = {
  classic_wave: 'CLASSIC WAVE',
  hot_open: 'HOT OPEN',
  plateau: 'PLATEAU',
  slow_burn: 'SLOW BURN',
  multi_peak: 'MULTI PEAK',
  through_composed: 'FREE FORM',
  gentle_flat: 'GENTLE',
};

export const SECTION_ROLE_COLORS: Record<SectionRole, string> = {
  PEAK: '#ff2a9d',
  GROOVE: '#8b5cf6',
  BREATHER: '#00f0ff',
  RELEASE: '#2ef2a4',
  BODY: '#3a4566',
};

export const FOCUS_ORDER: ChartFocusType[] = [
  'flower_symmetry',
  'slide_bloom',
  'stream_xcross',
  'chord_anthem',
  'groove_mixphrase',
  'vertical_stomp',
  'vocal_lyrical',
];
