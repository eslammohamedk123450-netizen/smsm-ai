export const STILLS_FPS = 30;
export const STILLS_WIDTH = 1080;
export const STILLS_HEIGHT = 1350;

export type StillsScene =
  | { kind: 'shot'; frames: number; photo: string; caption: string; accent?: string; motion?: 'push' | 'pull'; hook?: boolean }
  | { kind: 'end'; frames: number };

export type StillsSpec = {
  /** Only these two fields change for a real version. */
  brand: string;
  contact: string;
  scenes: StillsScene[];
};

/**
 * Photos-only product promo built to the owner's approved script: five on-screen lines in
 * his order and timing, then the brand and the order number. Nothing is added beyond them:
 * no price, no warranty length, no material grade.
 * 20s at 30fps = 600 frames.
 */
export const STILLS_SPEC: StillsSpec = {
  brand: 'شركة الأحمد',
  contact: '01000000000',
  scenes: [
    { kind: 'shot', frames: 60, photo: 'photos/p1.jpg', caption: 'مش خشب.', accent: 'خشب', motion: 'push', hook: true },
    { kind: 'shot', frames: 90, photo: 'photos/p2.jpg', caption: 'ترابيزة معدنية بدهان حراري', accent: 'حراري', motion: 'pull' },
    { kind: 'shot', frames: 120, photo: 'photos/p3.jpg', caption: 'مقاومة للصدأ وتغير اللون', accent: 'الصدأ', motion: 'push' },
    { kind: 'shot', frames: 120, photo: 'photos/p4.jpg', caption: 'مش بتتكسر، وعمرها أطول', accent: 'وعمرها', motion: 'push' },
    { kind: 'shot', frames: 120, photo: 'photos/p5.jpg', caption: 'تشطيب فاخر وشغل احترافي', accent: 'فاخر', motion: 'pull' },
    { kind: 'end', frames: 90 },
  ],
};

export const stillsFrames = (spec: StillsSpec): number =>
  spec.scenes.reduce((total, scene) => total + scene.frames, 0);

export const stillsStarts = (spec: StillsSpec): number[] => {
  const starts: number[] = [];
  let cursor = 0;
  for (const scene of spec.scenes) {
    starts.push(cursor);
    cursor += scene.frames;
  }
  return starts;
};
