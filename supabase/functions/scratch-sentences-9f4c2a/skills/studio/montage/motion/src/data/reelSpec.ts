export const REEL_FPS = 30;
export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

export type ReelScene = {
  kind: 'hook' | 'clip' | 'screen' | 'stat' | 'end';
  frames: number;
  clip?: string;
  caption?: string;
  highlight?: string;
  offset?: number;
};

export type ReelSpec = {
  brand: string;
  handle: string;
  cta: string;
  stat: { value: string; label: string; sub: string };
  music: string | null;
  scenes: ReelScene[];
};

/**
 * 9:16 reel built to the ePpreneurs reference: movement from frame one, no logo first,
 * one-line captions with a boxed highlight on the key word, a screen insert in a designed
 * frame, a stat card and a subscribe end card. 15s, cuts every 2-3s on a 90bpm grid.
 */
export const REEL_SPEC: ReelSpec = {
  brand: 'سولي ستوديو',
  handle: '@suly.studio',
  cta: 'جرّب المونتاج',
  stat: { value: '٤', label: 'قوالب جاهزة', sub: 'افتح، اختار، نزّل' },
  music: 'music.m4a',
  scenes: [
    { kind: 'hook', frames: 60, clip: 'clips/f0.mp4', caption: 'فيديو يبيع', highlight: 'يبيع', offset: 30 },
    { kind: 'clip', frames: 80, clip: 'clips/f1.mp4', caption: 'من غير مونتير', highlight: 'مونتير', offset: 45 },
    { kind: 'screen', frames: 90, caption: 'ارفع، اختار، نزّل', highlight: 'نزّل' },
    { kind: 'clip', frames: 80, clip: 'clips/f2.mp4', caption: 'مش مجرد قطع', highlight: 'قطع', offset: 60 },
    { kind: 'stat', frames: 60 },
    { kind: 'end', frames: 80 },
  ],
};

export const reelFrames = (spec: ReelSpec): number =>
  spec.scenes.reduce((total, scene) => total + scene.frames, 0);

export const reelStarts = (spec: ReelSpec): number[] => {
  const starts: number[] = [];
  let cursor = 0;
  for (const scene of spec.scenes) {
    starts.push(cursor);
    cursor += scene.frames;
  }
  return starts;
};
