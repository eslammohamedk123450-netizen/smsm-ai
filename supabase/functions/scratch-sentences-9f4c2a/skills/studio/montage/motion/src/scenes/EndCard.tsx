import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { MotionSpec } from '../data/spec';
import { Grade, Words, useSpring, ease, GOLD, BONE } from '../lib/motion';

export const EndCard: React.FC<{ spec: MotionSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const pill = useSpring(18, { damping: 18, mass: 0.6 });
  const glow = ease(frame, 0, 60, 0.7, 1);
  const pulse = 1 + Math.sin(frame / 4) * 0.012;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 46%, rgba(201,162,39,${0.2 * glow}) 0%, rgba(11,9,6,1) 68%)`,
        }}
      />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 26 }}>
        <Words text={spec.brand} size={124} delay={4} stagger={5} color={BONE} align="center" />
        <div
          style={{
            marginTop: 18,
            padding: '20px 58px',
            borderRadius: 999,
            backgroundColor: GOLD,
            transform: `scale(${pill * pulse})`,
            opacity: pill,
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 44,
            color: '#141008',
            boxShadow: '0 18px 60px rgba(201,162,39,0.35)',
          }}
        >
          {spec.cta}
        </div>
        <div
          dir="rtl"
          style={{
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 400,
            fontSize: 32,
            letterSpacing: 2,
            color: 'rgba(244,239,230,0.6)',
            opacity: pill * 0.9,
          }}
        >
          {spec.tagline}
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
