export type Colourway = 'light' | 'dark';

export const THEMES = {
  light: {
    bg: '#f6f1e7',
    bgGlow: 'rgba(58,91,217,0.16)',
    ink: '#12161f',
    sub: 'rgba(18,22,31,0.62)',
    accent: '#3a5bd9',
    card: '#ffffff',
    cardLine: 'rgba(18,22,31,0.08)',
    chipBg: 'rgba(58,91,217,0.10)',
    chipInk: '#2b47b8',
    phoneShell: '#11151d',
    phoneScreen: '#fbfaf7',
  },
  dark: {
    bg: '#0c1220',
    bgGlow: 'rgba(111,140,255,0.22)',
    ink: '#f4f6fb',
    sub: 'rgba(244,246,251,0.62)',
    accent: '#6f8cff',
    card: '#131b2e',
    cardLine: 'rgba(255,255,255,0.09)',
    chipBg: 'rgba(111,140,255,0.14)',
    chipInk: '#a9bbff',
    phoneShell: '#33405c',
    phoneScreen: '#0a1020',
  },
} as const;

export type Theme = (typeof THEMES)[Colourway];
