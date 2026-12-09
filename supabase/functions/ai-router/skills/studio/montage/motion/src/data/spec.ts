export const FPS = 30;
export const BPM = 90;
export const BEAT = Math.round((60 / BPM) * FPS); // 20 frames at 90bpm

export type SceneKind = 'intro' | 'clip' | 'price' | 'end';

export type Scene = {
  kind: SceneKind;
  /** length in frames; snap to BEAT multiples so cuts land on the beat */
  frames: number;
  clip?: string;
  kicker?: string;
  caption?: string;
  motion?: 'push' | 'pull';
  offset?: number;
};

export type MotionSpec = {
  brand: string;
  tagline: string;
  cta: string;
  price: { label: string; value: string; sub: string };
  music: string | null;
  scenes: Scene[];
};

export const DEMO_SPEC: MotionSpec = {
  brand: 'بيت البُن',
  tagline: 'قهوة مختصة من قلب طنطا',
  cta: 'اطلب دلوقتي',
  price: { label: 'عبوة ٢٥٠ جم', value: '١٨٠', sub: 'جنيه · تحميص طازج' },
  music: 'music.m4a',
  scenes: [
    { kind: 'intro', frames: 100 },
    { kind: 'clip', frames: 140, clip: 'clips/f0.mp4', kicker: 'البنّ', caption: 'حبة حبة بنختار', motion: 'push', offset: 20 },
    { kind: 'clip', frames: 140, clip: 'clips/f1.mp4', kicker: 'الطحن', caption: 'بنطحن طازة كل صباح', motion: 'pull', offset: 40 },
    { kind: 'clip', frames: 140, clip: 'clips/f2.mp4', kicker: 'الاستخدام', caption: 'على ٩٣ درجة', motion: 'push', offset: 60 },
    { kind: 'clip', frames: 120, clip: 'clips/f3.mp4', kicker: 'القوام', caption: 'مخملي في كل رشفة', motion: 'push', offset: 30 },
    { kind: 'clip', frames: 120, clip: 'clips/f5.mp4', kicker: 'اللمة', caption: 'قهوة تجمع الناس', motion: 'pull', offset: 50 },
    { kind: 'price', frames: 80 },
    { kind: 'end', frames: 60 },
  ],
};

export const montageFrames = (spec: MotionSpec): number =>
  spec.scenes.reduce((total, scene) => total + scene.frames, 0);

/** Absolute frame index where each scene starts. */
export const sceneStarts = (spec: MotionSpec): number[] => {
  const starts: number[] = [];
  let cursor = 0;
  for (const scene of spec.scenes) {
    starts.push(cursor);
    cursor += scene.frames;
  }
  return starts;
};
