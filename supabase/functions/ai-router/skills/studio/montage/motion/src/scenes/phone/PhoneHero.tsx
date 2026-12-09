import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { Theme } from './theme';
import { PhoneFrame } from './PhoneFrame';
import { clamp, ease, useSpring } from '../../lib/motion';

export const PhoneHero: React.FC<{
  t: Theme;
  chip: string;
  lines: [string, string];
  accent: string;
  features: string[];
  screen: React.ReactNode;
  delay?: number;
}> = ({ t, chip, lines, accent, features, screen, delay = 0 }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t01 = frame / Math.max(1, durationInFrames - 1);
  const push = 1 + 0.05 * t01;
  const chipIn = useSpring(delay + 2, { damping: 200 });
  const phoneIn = useSpring(delay + 10, { damping: 24, mass: 0.7 });
  const accentIn = clamp(frame, delay + 8, delay + 20, 0, 1);

  const renderLine = (text: string, i: number) => {
    const words = text.split(' ').filter(Boolean);
    return (
      <div dir="rtl" style={{ display: 'flex', flexDirection: 'row', justifyContent: 'center', gap: 14 }}>
        {words.map((w, k) => {
          const isAccent = w === accent;
          const s = useSpring(delay + 4 + i * 4 + k * 2, { damping: 26, mass: 0.5, stiffness: 160 });
          return (
            <span key={k} style={{ display: 'inline-block', opacity: s, transform: `translateY(${(1 - s) * 40}px)`, position: 'relative' }}>
              <span style={{ color: isAccent ? t.accent : t.ink }}>{w}</span>
              {isAccent ? (
                <span
                  style={{
                    position: 'absolute',
                    bottom: -10,
                    right: 0,
                    height: 7,
                    width: `${accentIn * 100}%`,
                    backgroundColor: t.accent,
                    borderRadius: 99,
                  }}
                />
              ) : null}
            </span>
          );
        })}
      </div>
    );
  };

  return (
    <AbsoluteFill style={{ backgroundColor: t.bg }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 34%, ${t.bgGlow} 0%, rgba(0,0,0,0) 62%)` }} />
      <div style={{ position: 'absolute', top: 120, left: 0, right: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 26 }}>
        <div
          style={{
            padding: '12px 30px',
            borderRadius: 999,
            border: `1.5px solid ${t.accent}`,
            color: t.chipInk,
            backgroundColor: t.chipBg,
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 500,
            fontSize: 32,
            opacity: chipIn,
            transform: `translateY(${(1 - chipIn) * -16}px)`,
          }}
        >
          {chip}
        </div>
        <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 92, lineHeight: 1.18, textAlign: 'center' }}>
          {renderLine(lines[0], 0)}
          {renderLine(lines[1], 1)}
        </div>
        <div style={{ display: 'flex', gap: 14, marginTop: 4 }}>
          {features.map((f, i) => {
            const s = useSpring(delay + 14 + i * 3, { damping: 200 });
            return (
              <div
                key={i}
                style={{
                  padding: '10px 22px',
                  borderRadius: 999,
                  backgroundColor: t.chipBg,
                  color: t.chipInk,
                  fontFamily: 'Tajawal, sans-serif',
                  fontWeight: 500,
                  fontSize: 28,
                  opacity: s,
                }}
              >
                {f}
              </div>
            );
          })}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: -40,
          display: 'flex',
          justifyContent: 'center',
          transform: `scale(${push * (0.92 + 0.08 * phoneIn)}) translateY(${(1 - phoneIn) * 120}px)`,
          opacity: phoneIn,
        }}
      >
        <PhoneFrame t={t} width={540}>
          {screen}
        </PhoneFrame>
      </div>
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 6, backgroundColor: t.accent, opacity: 0.9 }} />
    </AbsoluteFill>
  );
};
