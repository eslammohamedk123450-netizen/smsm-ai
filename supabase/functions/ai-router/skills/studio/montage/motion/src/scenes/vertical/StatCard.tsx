import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ReelSpec } from '../../data/reelSpec';
import { Grade, useSpring, ease, GOLD, BONE } from '../../lib/motion';

export const StatCard: React.FC<{ stat: ReelSpec['stat']; brand: string }> = ({ stat, brand }) => {
  const frame = useCurrentFrame();
  const num = useSpring(4, { damping: 16, mass: 0.5, stiffness: 190 });
  const label = useSpring(14, { damping: 200 });
  const rule = ease(frame, 10, 34, 0, 1);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(circle at 50% 44%, rgba(201,162,39,0.2) 0%, rgba(11,9,6,1) 68%)' }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 6 }}>
        <div
          style={{
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 420,
            lineHeight: 0.92,
            color: BONE,
            transform: `scale(${0.8 + 0.2 * num})`,
            opacity: num,
            textShadow: '0 24px 90px rgba(201,162,39,0.35)',
          }}
        >
          {stat.value}
        </div>
        <div
          dir="rtl"
          style={{
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 66,
            color: GOLD,
            opacity: label,
            transform: `translateY(${(1 - label) * 24}px)`,
          }}
        >
          {stat.label}
        </div>
        <div style={{ width: 320 * rule, height: 4, backgroundColor: GOLD, opacity: 0.6, margin: '22px 0' }} />
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 400, fontSize: 40, color: 'rgba(244,239,230,0.7)', opacity: label }}>
          {stat.sub}
        </div>
      </AbsoluteFill>
      <div dir="rtl" style={{ position: 'absolute', bottom: 190, right: 70, fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 34, color: 'rgba(244,239,230,0.6)' }}>
        {brand}
      </div>
      <Grade />
    </AbsoluteFill>
  );
};
