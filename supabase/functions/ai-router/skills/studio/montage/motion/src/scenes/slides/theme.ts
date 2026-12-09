export type SlideTheme = {
  bg: string;
  glow: string;
  ink: string;
  sub: string;
  accent: string;
  accentInk: string;
  card: string;
  cardAlt: string;
  cardLine: string;
  chip: string;
  mono: string;
};

export const SLIDE_THEMES: Record<'navy' | 'cream' | 'ink', SlideTheme> = {
  navy: {
    bg: '#0a0f1e',
    glow: 'rgba(58,91,217,0.20)',
    ink: '#f4f6fb',
    sub: 'rgba(244,246,251,0.60)',
    accent: '#ff5a3c',
    accentInk: '#0a0f1e',
    card: '#111a33',
    cardAlt: '#0d1528',
    cardLine: 'rgba(255,255,255,0.10)',
    chip: 'rgba(255,255,255,0.07)',
    mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  cream: {
    bg: '#f6f1e7',
    glow: 'rgba(58,91,217,0.14)',
    ink: '#12161f',
    sub: 'rgba(18,22,31,0.60)',
    accent: '#3a5bd9',
    accentInk: '#ffffff',
    card: '#ffffff',
    cardAlt: '#f1ece1',
    cardLine: 'rgba(18,22,31,0.10)',
    chip: 'rgba(18,22,31,0.06)',
    mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  ink: {
    bg: '#07120f',
    glow: 'rgba(40,200,140,0.16)',
    ink: '#eef7f2',
    sub: 'rgba(238,247,242,0.60)',
    accent: '#2fd39a',
    accentInk: '#04140e',
    card: '#0c1b17',
    cardAlt: '#0a1512',
    cardLine: 'rgba(255,255,255,0.09)',
    chip: 'rgba(255,255,255,0.06)',
    mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
};
