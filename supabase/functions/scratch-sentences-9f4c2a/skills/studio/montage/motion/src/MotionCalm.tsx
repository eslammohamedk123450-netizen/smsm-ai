import React from 'react';
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { FontStyle } from './lib/motion';

/**
 * The calm cut of the designed-motion piece, after the owner's note: rigid, hot all the way
 * through, too much moving at once.
 *
 * Rules this follows:
 * - three frames of four seconds each, held long enough to read and feel;
 * - one element carries the motion in each frame, everything else is already still;
 * - exactly one designed transition, at the one cut that earns it; the other cut is clean;
 * - no whoosh, no hit: the music bed is the only sound;
 * - type settles and then stops. No second move.
 */

const INK = '#0a0a0c';
const BONE = '#f6f2e9';
const GOLD = '#d8a72a';

const ease = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });

const useS = (delay: number, cfg: { damping?: number; mass?: number; stiffness?: number } = {}) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - delay, fps, config: { damping: 22, mass: 0.8, stiffness: 90, ...cfg } });
};

const Ground: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ backgroundColor: INK }}>
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 42%, ${GOLD}14 0%, ${INK}00 66%)` }} />
    {children}
  </AbsoluteFill>
);

/** Frame 1: the word rises once through a mask and stops. Nothing else moves. */
const FrameOne: React.FC<{ word: string }> = ({ word }) => {
  const word_ = useS(6, { damping: 24, mass: 0.9, stiffness: 80 });
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ overflow: 'hidden' }}>
          <div
            dir="rtl"
            style={{
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 700,
              fontSize: 280,
              lineHeight: 1,
              color: BONE,
              transform: `translateY(${(1 - word_) * 100}%)`,
            }}
          >
            {word}
          </div>
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** Frame 2: one line, three words landing in order, then still. Clean cut in. */
const FrameTwo: React.FC<{ text: string }> = ({ text }) => {
  const words = text.split(' ');
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '0 90px' }}>
        <div dir="rtl" style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 26 }}>
          {words.map((w, i) => {
            const s = useS(8 + i * 10, { damping: 24, mass: 0.9 });
            return (
              <span
                key={i}
                style={{
                  fontFamily: 'Tajawal, sans-serif',
                  fontWeight: 700,
                  fontSize: 108,
                  lineHeight: 1.3,
                  color: BONE,
                  opacity: Math.min(1, s * 1.5),
                  transform: `translateY(${(1 - s) * 30}px)`,
                }}
              >
                {w}
              </span>
            );
          })}
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** Frame 3: the lockup, built by one move (the middle bar) and left alone. */
const FrameThree: React.FC<{ brand: string; tagline: string }> = ({ brand, tagline }) => {
  const bar = useS(6, { damping: 24, mass: 1 });
  const word = useS(16, { damping: 26, mass: 1 });
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 34 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 130 }}>
          <div style={{ width: 34, height: 84, borderRadius: 10, backgroundColor: BONE, opacity: 0.9 }} />
          <div style={{ width: 34, height: 126 * bar, borderRadius: 10, backgroundColor: GOLD }} />
          <div style={{ width: 34, height: 84, borderRadius: 10, backgroundColor: BONE, opacity: 0.9 }} />
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 104, color: BONE, opacity: Math.min(1, word * 1.5), transform: `translateY(${(1 - word) * 20}px)` }}>
          {brand}
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 40, color: 'rgba(246,242,233,0.55)', opacity: Math.min(1, word * 1.2) }}>
          {tagline}
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** The one designed transition in the piece: a single gold panel, used once. */
const OneWipe: React.FC = () => {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const inP = ease(f, 0, Math.floor(durationInFrames / 2), 0, 1);
  const outP = ease(f, Math.floor(durationInFrames / 2), durationInFrames - 1, 0, 1);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${-100 + inP * 100 + outP * 100}%`, width: '100%', backgroundColor: GOLD, transform: 'skewX(-5deg)' }} />
    </AbsoluteFill>
  );
};

export type MotionCalmProps = { accentWord: string; line: string; brand: string; tagline: string };

export const defaultCalmProps: MotionCalmProps = {
  accentWord: 'حركة',
  line: 'كل حاجة في وقتها',
  brand: 'سولي ستوديو',
  tagline: 'مونتاج بحركة',
};

const FRAME = 120; // 4s per frame at 30fps
export const CALM_FRAMES = FRAME * 3;
export const CALM_FPS = 30;

export const MotionCalm: React.FC<MotionCalmProps> = (props) => {
  const p = { ...defaultCalmProps, ...props };
  const f = useCurrentFrame();
  const scene = Math.min(2, Math.floor(f / FRAME));
  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <FontStyle />
      {scene === 0 ? <FrameOne word={p.accentWord} /> : null}
      {scene === 1 ? <FrameTwo text={p.line} /> : null}
      {scene === 2 ? <FrameThree brand={p.brand} tagline={p.tagline} /> : null}

      {/* the single designed transition, on the last cut only */}
      {f >= FRAME * 2 - 9 && f <= FRAME * 2 + 6 ? (
        <AbsoluteFill style={{ marginLeft: 0 }}>
          <AbsoluteFill style={{ left: 0 }}>
            <OneWipe />
          </AbsoluteFill>
        </AbsoluteFill>
      ) : null}

      <Audio
        src={staticFile('music.m4a')}
        volume={(fr) => {
          const head = Math.min(1, fr / 14);
          const tail = fr > CALM_FRAMES - 34 ? Math.max(0, (CALM_FRAMES - fr) / 34) : 1;
          return 0.22 * head * tail;
        }}
      />
    </AbsoluteFill>
  );
};
