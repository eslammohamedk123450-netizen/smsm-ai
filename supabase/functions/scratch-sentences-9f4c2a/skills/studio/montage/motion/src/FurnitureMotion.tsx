import React from 'react';
import { AbsoluteFill, Audio, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { FontStyle } from './lib/motion';

/**
 * Furniture promo in the designed-motion language, cut to a 14s voiceover.
 *
 * Shape: a ribbon of five product photos arrives as one strip, then each tile lifts out of the
 * strip into a hero card while its locked line lands above it, and drops back as the next one
 * lifts. No pans, no push/pull on the photos: every move is a designed transform.
 *
 * Copy is the owner's locked five lines in his order plus the brand and the number. Nothing is
 * added: no price, no warranty length, no material grade.
 */

const GOLD = '#d8a72a';
const INK = '#0a0a0c';
const BONE = '#f6f2e9';

const ease = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });

const useS = (delay: number, cfg: { damping?: number; mass?: number; stiffness?: number } = {}) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - delay, fps, config: { damping: 18, mass: 0.6, stiffness: 140, ...cfg } });
};

/** The locked copy, in the owner's order. `accent` is the one word that carries colour. */
const LINES = [
  { photo: 'photos/p1.jpg', text: 'مش خشب.', accent: 'خشب', start: 8 },
  { photo: 'photos/p2.jpg', text: 'ترابيزة معدنية بدهان حراري', accent: 'حراري', start: 47 },
  { photo: 'photos/p3.jpg', text: 'مقاومة للصدأ وتغير اللون', accent: 'الصدأ', start: 131 },
  { photo: 'photos/p4.jpg', text: 'مش بتتكسر، وعمرها أطول', accent: 'وعمرها', start: 215 },
  { photo: 'photos/p5.jpg', text: 'تشطيب فاخر وشغل احترافي', accent: 'فاخر', start: 301 },
];
/** Where the brand lands in the voiceover, and where the piece ends. */
const BRAND_START = 386;
const TOTAL = 450;

export type FurnitureMotionProps = {
  brand: string;
  contact: string;
  /** Seconds the voiceover runs. The cut is built to it, never squeezed. */
  voiceoverSeconds: number;
};

export const defaultFurnitureProps: FurnitureMotionProps = {
  brand: 'شركة الأحمد',
  contact: '01000000000',
  voiceoverSeconds: 14,
};

const FPS = 30;
/** The line on screen at frame f: the last one whose start has passed. */
const lineAt = (f: number) => {
  let idx = 0;
  for (let i = 0; i < LINES.length; i++) if (f >= LINES[i].start) idx = i;
  return idx;
};

/** One locked line: the words in his order, one word carrying the accent pill. */
const Line: React.FC<{ text: string; accent: string; delay: number }> = ({ text, accent, delay }) => {
  const f = useCurrentFrame();
  const words = text.split(' ');
  const out = ease(f, delay + 74, delay + 86, 0, 1);
  return (
    <div
      dir="rtl"
      style={{
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 12,
        width: '100%',
        justifyContent: 'center',
        opacity: 1 - out,
      }}
    >
      {words.map((w, i) => {
        const s = useS(delay + i * 4, { damping: 20, mass: 0.5 });
        const isAccent = w.replace(/[.،]/g, '') === accent;
        return (
          <span
            key={i}
            style={{
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 700,
              fontSize: 50,
              lineHeight: 1.45,
              color: isAccent ? '#141008' : BONE,
              background: isAccent ? GOLD : 'transparent',
              borderRadius: 18,
              padding: isAccent ? '2px 18px' : 0,
              display: 'inline-block',
              opacity: Math.min(1, s * 1.6),
              transform: `translateY(${(1 - s) * 34}px) scale(${0.94 + 0.06 * s})`,
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
};

const Hero: React.FC<{ photo: string; delay: number }> = ({ photo, delay }) => {
  const f = useCurrentFrame();
  const s = useS(delay, { damping: 19, mass: 0.9, stiffness: 120 });
  const out = ease(f, delay + 74, delay + 86, 0, 1);
  return (
    <div
      style={{
        width: 660,
        height: 660,
        borderRadius: 34,
        overflow: 'hidden',
        border: '1px solid rgba(255,255,255,0.10)',
        boxShadow: '0 40px 90px rgba(0,0,0,0.55)',
        transform: `translateY(${(1 - s) * 200}px) scale(${0.88 + 0.12 * s}) rotate(${(1 - s) * 2}deg)`,
        opacity: Math.min(1, s * 1.4) * (1 - out),
      }}
    >
      {/* the real photo, ungraded and unscrimmed: bright, natural, only cropped */}
      <Img src={staticFile(photo)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    </div>
  );
};

/** The ribbon: five tiles that arrive as one strip, then hand their tile up to the hero slot. */
const Ribbon: React.FC<{ frame: number }> = ({ frame }) => {
  const enter = useS(2, { damping: 20, mass: 0.8 });
  const active = lineAt(frame);
  const outAll = ease(frame, BRAND_START - 8, BRAND_START + 10, 0, 1);
  return (
    <div
      dir="rtl"
      style={{
        position: 'absolute',
        bottom: 74,
        left: 0,
        right: 0,
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'center',
        gap: 16,
        transform: `translateY(${(1 - enter) * 180 + outAll * 220}px)`,
        opacity: Math.min(1, enter * 1.4) * (1 - outAll),
      }}
    >
      {LINES.map((l, i) => {
        const isActive = i === active;
        const dim = isActive ? 1 : 0.55;
        return (
          <div
            key={i}
            style={{
              width: 176,
              height: 176,
              borderRadius: 20,
              overflow: 'hidden',
              border: isActive ? `3px solid ${GOLD}` : '1px solid rgba(255,255,255,0.12)',
              opacity: dim,
              transform: `scale(${isActive ? 1.06 : 1})`,
            }}
          >
            <Img src={staticFile(l.photo)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
        );
      })}
    </div>
  );
};

export const FurnitureMotion: React.FC<FurnitureMotionProps> = (props) => {
  const p = { ...defaultFurnitureProps, ...props };
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const active = lineAt(f);
  const line = LINES[active];
  const beatDelay = line.start;
  const endIn = ease(f, BRAND_START - 6, BRAND_START + 12, 0, 1);
  const brandIn = useS(BRAND_START + 2, { damping: 24, mass: 1 });
  const contactIn = useS(BRAND_START + 14, { damping: 200 });

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <FontStyle />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, #0a0a0c 0%, #101014 100%)' }} />

      {/* locked line, above the hero card, out of the end card's way */}
      <div style={{ position: 'absolute', top: 64, left: 48, right: 48, height: 190, overflow: 'hidden', display: 'flex', alignItems: 'flex-start', opacity: 1 - endIn }}>
        <Line key={active} text={line.text} accent={line.accent} delay={beatDelay} />
      </div>

      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', paddingBottom: 150 }}>
        <Hero key={active} photo={line.photo} delay={beatDelay} />
      </AbsoluteFill>

      <Ribbon frame={f} />

      {/* end card: brand and the number, the only two fields that change per client */}
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 26, opacity: endIn }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 130, opacity: brandIn }}>
          <div style={{ width: 34, height: 84 * brandIn, borderRadius: 10, backgroundColor: BONE }} />
          <div style={{ width: 34, height: 126 * brandIn, borderRadius: 10, backgroundColor: GOLD }} />
          <div style={{ width: 34, height: 84 * brandIn, borderRadius: 10, backgroundColor: BONE }} />
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 108, color: BONE, opacity: brandIn, transform: `translateY(${(1 - brandIn) * 26}px)` }}>
          {p.brand}
        </div>
        <div dir="ltr" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 54, color: GOLD, opacity: contactIn, unicodeBidi: 'isolate', letterSpacing: 2 }}>
          {p.contact}
        </div>
      </AbsoluteFill>

      {/* voice: full level, nothing over it */}
      <Audio src={staticFile('audio/vo.wav')} volume={1} />
      {/* music bed ducked hard under the voice so every word stays clear */}
      <Audio
        src={staticFile('music.m4a')}
        volume={(fr) => {
          const head = Math.min(1, fr / 12);
          const tail = fr > TOTAL - 30 ? Math.max(0, (TOTAL - fr) / 30) : 1;
          return 0.16 * head * tail;
        }}
      />
    </AbsoluteFill>
  );
};

export const FURNITURE_FRAMES = TOTAL;
export const FURNITURE_FPS = FPS;
export const FURNITURE_BRAND_START = BRAND_START;
