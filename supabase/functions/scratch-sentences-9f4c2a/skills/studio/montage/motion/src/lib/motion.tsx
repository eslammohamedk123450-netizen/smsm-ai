import React from 'react';
import { AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig, spring, interpolate, Easing } from 'remotion';

export const GOLD = '#c9a227';
export const INK = '#0b0906';
export const BONE = '#f4efe6';

export const clamp = (frame: number, from: number, to: number, a: number, b: number): number =>
  interpolate(frame, [from, to], [a, b], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

export const ease = (frame: number, from: number, to: number, a: number, b: number): number =>
  interpolate(frame, [from, to], [a, b], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

/** Spring that starts at `delay` frames into the scene. */
export const useSpring = (delay = 0, config: { damping?: number; mass?: number; stiffness?: number } = {}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 200, mass: 0.6, stiffness: 120, ...config } });
};

export const FontStyle: React.FC = () => (
  <style
    dangerouslySetInnerHTML={{
      __html: `
@font-face { font-family: 'Tajawal'; font-weight: 700; src: url('${staticFile('fonts/Tajawal-Bold.ttf')}') format('truetype'); }
@font-face { font-family: 'Tajawal'; font-weight: 500; src: url('${staticFile('fonts/Tajawal-Medium.ttf')}') format('truetype'); }
@font-face { font-family: 'Tajawal'; font-weight: 400; src: url('${staticFile('fonts/Tajawal-Regular.ttf')}') format('truetype'); }
* { -webkit-font-smoothing: antialiased; }
`,
    }}
  />
);

/** Word-by-word rise with a per-word mask, so type enters with intent. */
export const Words: React.FC<{
  text: string;
  size: number;
  color?: string;
  weight?: number;
  delay?: number;
  stagger?: number;
  align?: 'right' | 'center';
}> = ({ text, size, color = BONE, weight = 700, delay = 0, stagger = 3, align = 'right' }) => {
  const words = text.split(' ').filter(Boolean);
  return (
    <div
      dir="rtl"
      style={{
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        gap: size * 0.22,
        fontFamily: 'Tajawal, sans-serif',
        fontWeight: weight,
        fontSize: size,
        lineHeight: 1.08,
        color,
        textShadow: '0 6px 34px rgba(0,0,0,0.55)',
      }}
    >
      {words.map((word, i) => (
        <Word key={i} text={word} delay={delay + i * stagger} />
      ))}
    </div>
  );
};

const Word: React.FC<{ text: string; delay: number }> = ({ text, delay }) => {
  const rise = useSpring(delay, { damping: 26, mass: 0.5, stiffness: 150 });
  return (
    <span style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: '0.08em' }}>
      <span
        style={{
          display: 'inline-block',
          transform: `translateY(${(1 - rise) * 105}%) rotate(${(1 - rise) * 3}deg)`,
          opacity: rise,
        }}
      >
        {text}
      </span>
    </span>
  );
};

/** Small gold label above a headline. */
export const Kicker: React.FC<{ text: string; delay?: number; color?: string }> = ({ text, delay = 0, color = GOLD }) => {
  const grow = useSpring(delay, { damping: 22, mass: 0.5 });
  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 18 }}>
      <div style={{ width: 46 * grow, height: 3, backgroundColor: color, transformOrigin: 'right center' }} />
      <div
        style={{
          fontFamily: 'Tajawal, sans-serif',
          fontWeight: 500,
          fontSize: 34,
          letterSpacing: 2,
          color,
          opacity: grow,
          transform: `translateX(${(1 - grow) * 16}px)`,
        }}
      >
        {text}
      </div>
    </div>
  );
};

/** Cinematic finish: warm grade, vignette, and a fine animated grain. */
export const Grade: React.FC = () => {
  const frame = useCurrentFrame();
  const grainX = (frame * 37) % 240;
  const grainY = (frame * 53) % 240;
  return (
    <>
      <AbsoluteFill style={{ boxShadow: 'inset 0 0 260px 90px rgba(0,0,0,0.42)', pointerEvents: 'none' }} />
      <AbsoluteFill
        style={{
          backgroundImage: `url('${staticFile('noise.png')}')`,
          backgroundPosition: `${grainX}px ${grainY}px`,
          opacity: 0.055,
          mixBlendMode: 'overlay',
          pointerEvents: 'none',
        }}
      />
      <AbsoluteFill
        style={{
          background: 'radial-gradient(ellipse at 50% 42%, rgba(255,214,150,0.09) 0%, rgba(0,0,0,0) 62%)',
          mixBlendMode: 'screen',
          pointerEvents: 'none',
        }}
      />
    </>
  );
};

/** Gold diagonal sweep that covers a cut, plus a one-frame flash. */
export const Wipe: React.FC<{ progress: number; angle?: number }> = ({ progress, angle = -12 }) => {
  if (progress <= 0 || progress >= 1) return null;
  const edge = clamp(progress, 0, 0.5, 0, 1);
  const out = clamp(progress, 0.5, 1, 0, 1);
  const width = 120 + 1900 * (edge - out);
  const left = -300 + 2500 * out;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          top: -200,
          bottom: -200,
          left,
          width: Math.max(0, width),
          background: `linear-gradient(100deg, rgba(201,162,39,0) 0%, ${GOLD} 22%, #f6e3a1 46%, ${GOLD} 62%, rgba(201,162,39,0) 100%)`,
          transform: `skewX(${angle}deg)`,
          opacity: 0.9,
          filter: 'blur(1px)',
        }}
      />
    </AbsoluteFill>
  );
};

export const ACCENT = '#e8503a';

/**
 * One-line caption with an optional boxed highlight behind a key word.
 * The box is drawn on the same spring as its word, so the highlight lands with the word.
 */
export const BoxedCaption: React.FC<{
  text: string;
  highlight?: string;
  size: number;
  delay?: number;
  color?: string;
  boxColor?: string;
  boxText?: string;
}> = ({ text, highlight, size, delay = 0, color = BONE, boxColor = ACCENT, boxText = '#fff' }) => {
  const words = text.split(' ').filter(Boolean);
  return (
    <div
      dir="rtl"
      style={{
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: size * 0.16,
        fontFamily: 'Tajawal, sans-serif',
        fontWeight: 700,
        fontSize: size,
        lineHeight: 1.12,
        color,
        textShadow: '0 6px 30px rgba(0,0,0,0.6)',
      }}
    >
      {words.map((word, i) => (
        <BoxWord
          key={i}
          text={word}
          delay={delay + i * 2}
          boxed={highlight ? word === highlight : false}
          boxColor={boxColor}
          boxText={boxText}
          pad={size * 0.16}
        />
      ))}
    </div>
  );
};

const BoxWord: React.FC<{
  text: string;
  delay: number;
  boxed: boolean;
  boxColor: string;
  boxText: string;
  pad: number;
}> = ({ text, delay, boxed, boxColor, boxText, pad }) => {
  const frame = useCurrentFrame();
  const rise = useSpring(delay, { damping: 26, mass: 0.45, stiffness: 170 });
  // the highlight lands right behind the word, not a beat later
  const box = clamp(frame, delay + 1, delay + 4, 0, 1);
  const inner = (
    <span
      style={{
        position: 'relative',
        display: 'inline-block',
        transform: `translateY(${(1 - rise) * 105}%) rotate(${(1 - rise) * 2}deg)`,
        opacity: rise,
      }}
    >
      {boxed ? (
        <span
          style={{
            position: 'absolute',
            left: -pad * 0.7,
            right: -pad * 0.7,
            top: -pad * 0.18,
            bottom: -pad * 0.18,
            backgroundColor: boxColor,
            borderRadius: 12,
            transform: `scaleX(${box})`,
            transformOrigin: 'right center',
            opacity: 0.95,
          }}
        />
      ) : null}
      <span style={{ position: 'relative', color: boxed ? boxText : undefined }}>{text}</span>
    </span>
  );
  return boxed ? <span style={{ display: 'inline-block' }}>{inner}</span> : (
    <span style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: '0.1em' }}>{inner}</span>
  );
};
