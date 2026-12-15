import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { Theme } from './theme';
import { PhoneFrame } from './PhoneFrame';
import { clamp, useSpring } from '../../lib/motion';

export const PhoneGrid: React.FC<{
  t: Theme;
  headline: string;
  accent: string;
  screens: React.ReactNode[];
}> = ({ t, headline, accent, screens }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t01 = frame / Math.max(1, durationInFrames - 1);
  const words = headline.split(' ').filter(Boolean);
  const accentIn = clamp(frame, 12, 26, 0, 1);

  return (
    <AbsoluteFill style={{ backgroundColor: t.bg }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 22%, ${t.bgGlow} 0%, rgba(0,0,0,0) 58%)` }} />
      <div
        dir="rtl"
        style={{
          position: 'absolute',
          top: 150,
          left: 60,
          right: 60,
          display: 'flex',
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 16,
          fontFamily: 'Tajawal, sans-serif',
          fontWeight: 700,
          fontSize: 84,
          lineHeight: 1.2,
          textAlign: 'center',
        }}
      >
        {words.map((w, i) => {
          const s = useSpring(2 + i * 2, { damping: 26, mass: 0.5, stiffness: 160 });
          const isAccent = w === accent;
          return (
            <span key={i} style={{ display: 'inline-block', opacity: s, transform: `translateY(${(1 - s) * 36}px)`, position: 'relative' }}>
              <span style={{ color: isAccent ? t.accent : t.ink }}>{w}</span>
              {isAccent ? (
                <span style={{ position: 'absolute', bottom: -8, right: 0, height: 6, width: `${accentIn * 100}%`, backgroundColor: t.accent, borderRadius: 99 }} />
              ) : null}
            </span>
          );
        })}
      </div>
      <div
        style={{
          position: 'absolute',
          top: 430,
          left: 70,
          right: 70,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 30,
          justifyContent: 'center',
          transform: `scale(${1 + 0.03 * t01})`,
        }}
      >
        {screens.map((s, i) => {
          const inS = useSpring(6 + i * 6, { damping: 24, mass: 0.7 });
          return (
            <div key={i} style={{ opacity: inS, transform: `translateY(${(1 - inS) * 80}px)` }}>
              <PhoneFrame t={t} width={330} glow={false}>
                {s}
              </PhoneFrame>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
