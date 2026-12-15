import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { StillsSpec } from '../../data/stillsSpec';
import { Grade, ease, useSpring, GOLD, BONE } from '../../lib/motion';

/** The owner's four selling points, one per row, nothing added. */
export const StillsClaims: React.FC<{ spec: StillsSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const rule = ease(frame, 8, 34, 0, 1);
  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(circle at 50% 36%, rgba(201,162,39,0.15) 0%, rgba(11,9,6,1) 68%)' }} />
      <AbsoluteFill style={{ justifyContent: 'center', padding: '0 76px' }}>
        <div style={{ height: 3, width: `${rule * 100}%`, background: `linear-gradient(90deg, ${GOLD}, rgba(201,162,39,0))`, marginBottom: 44 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 34 }}>
          {spec.claims.map((line, i) => {
            const s = useSpring(6 + i * 7, { damping: 24, mass: 0.55, stiffness: 150 });
            return (
              <div key={i} dir="rtl" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 22, opacity: s, transform: `translateX(${(1 - s) * 40}px)` }}>
                <div style={{ width: 12, height: 12, borderRadius: 99, backgroundColor: GOLD, flex: 'none' }} />
                <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 52, lineHeight: 1.35, color: BONE }}>{line}</div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
