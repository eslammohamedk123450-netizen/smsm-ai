import { Colourway } from '../scenes/phone/theme';

export const PHONE_FPS = 30;
export const PHONE_WIDTH = 1080;
export const PHONE_HEIGHT = 1920;

export type PhoneScene =
  | { kind: 'hero'; frames: number; chip: string; lines: [string, string]; accent: string; features: string[]; screen: 'list' | 'detail' | 'chart' }
  | { kind: 'grid'; frames: number; headline: string; accent: string; screens: ('list' | 'detail' | 'chart')[] }
  | { kind: 'end'; frames: number; lines: [string, string]; accent: string };

export type PhoneSpec = {
  colourway: Colourway;
  brand: string;
  scenes: PhoneScene[];
};

/** App-promo shape: no footage, only type, a phone mockup and the customer's own screens. */
export const PHONE_SPEC: PhoneSpec = {
  colourway: 'light',
  brand: 'سولي ستوديو',
  scenes: [
    { kind: 'hero', frames: 90, chip: 'المذاكرة', lines: ['كل اللي محتاجه', 'في مكان واحد'], accent: 'واحد', features: ['ملخص', 'بطاقات', 'اختبار'], screen: 'list' },
    { kind: 'grid', frames: 90, headline: 'كل حاجة في مكان واحد', accent: 'مكان', screens: ['list', 'detail', 'chart', 'detail'] },
    { kind: 'hero', frames: 90, chip: 'المذاكرة', lines: ['المحاضرة تتحوّل', 'لمذاكرة جاهزة'], accent: 'جاهزة', features: ['ملخص', 'بطاقات', 'اختبار'], screen: 'detail' },
    { kind: 'grid', frames: 90, headline: 'بيتلقط كل أثر', accent: 'أثر', screens: ['chart', 'list', 'detail', 'chart'] },
    { kind: 'end', frames: 90, lines: ['حاجة كبيرة جاية', 'وإنّت أول واحد'], accent: 'جاية' },
  ],
};

export const phoneFrames = (spec: PhoneSpec): number =>
  spec.scenes.reduce((total, scene) => total + scene.frames, 0);

export const phoneStarts = (spec: PhoneSpec): number[] => {
  const starts: number[] = [];
  let cursor = 0;
  for (const scene of spec.scenes) {
    starts.push(cursor);
    cursor += scene.frames;
  }
  return starts;
};
