import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { StillsSpec } from '../../data/stillsSpec';
import { Grade, Words, ease, useSpring, GOLD, BONE } from '../../lib/motion';

export const StillsEnd: React.FC<{ spec: StillsSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const pill = useSpring(14, { damping: 16, mass: 0.6 });
  const glow = ease(frame, 0, 80, 0.55, 1);
  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 44%, rgba(201,162,39,${0.22 * glow}) 0%, rgba(11,9,6,1) 70%)` }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 26 }}>
        <Words text={spec.brand} size={104} delay={4} stagger={4} color={BONE} align="center" />
        <div style={{ width: 300 * pill, height: 4, background: `linear-gradient(90deg, rgba(201,162,39,0), ${GOLD}, rgba(201,162,39,0))` }} />
        <div
          dir="rtl"
          style={{
            padding: '18px 54px',
            borderRadius: 999,
            backgroundColor: GOLD,
            color: '#141008',
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 44,
            transform: `scale(${pill})`,
            opacity: pill,
            boxShadow: '0 18px 60px rgba(201,162,39,0.32)',
          }}
        >
          للطلب: {spec.contact}
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
