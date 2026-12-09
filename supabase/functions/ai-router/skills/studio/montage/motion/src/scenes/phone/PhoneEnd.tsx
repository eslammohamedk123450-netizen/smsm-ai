import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Theme } from './theme';
import { clamp, useSpring } from '../../lib/motion';

export const PhoneEnd: React.FC<{ t: Theme; lines: [string, string]; accent: string; brand: string }> = ({ t, lines, accent, brand }) => {
  const frame = useCurrentFrame();
  const rule = clamp(frame, 16, 40, 0, 1);
  const glow = useSpring(0, { damping: 200 });
  return (
    <AbsoluteFill style={{ backgroundColor: t.bg }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 46%, ${t.bgGlow} 0%, rgba(0,0,0,0) 60%)`, opacity: 0.6 + 0.4 * glow }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '0 90px', gap: 30 }}>
        {lines.map((line, i) => {
          const words = line.split(' ').filter(Boolean);
          return (
            <div key={i} dir="rtl" style={{ display: 'flex', flexDirection: 'row', justifyContent: 'center', gap: 16, fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 86, lineHeight: 1.2, textAlign: 'center' }}>
              {words.map((w, k) => {
                const s = useSpring(4 + i * 6 + k * 2, { damping: 26, mass: 0.5, stiffness: 150 });
                return (
                  <span key={k} style={{ display: 'inline-block', opacity: s, transform: `translateY(${(1 - s) * 40}px)`, color: w === accent ? t.accent : t.ink }}>
                    {w}
                  </span>
                );
              })}
            </div>
          );
        })}
        <div style={{ width: 260 * rule, height: 6, borderRadius: 99, backgroundColor: t.accent }} />
        <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 40, color: t.sub }}>{brand}</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
