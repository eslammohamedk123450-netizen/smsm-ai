import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ReelSpec } from '../../data/reelSpec';
import { Grade, Words, useSpring, ease, GOLD, BONE } from '../../lib/motion';

export const SubscribeCard: React.FC<{ spec: ReelSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const card = useSpring(2, { damping: 20, mass: 0.6 });
  const pill = useSpring(16, { damping: 16, mass: 0.5 });
  const glow = ease(frame, 0, 80, 0.6, 1);
  const pulse = 1 + Math.sin(frame / 5) * 0.014;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 44%, rgba(201,162,39,${0.22 * glow}) 0%, rgba(11,9,6,1) 70%)` }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 34 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 26,
            padding: '26px 34px',
            borderRadius: 999,
            backgroundColor: 'rgba(20,18,14,0.92)',
            border: '1px solid rgba(201,162,39,0.35)',
            boxShadow: '0 30px 90px rgba(0,0,0,0.6)',
            transform: `scale(${0.9 + 0.1 * card})`,
            opacity: card,
          }}
        >
          <div
            style={{
              width: 108,
              height: 108,
              borderRadius: 999,
              background: `linear-gradient(150deg, ${GOLD} 0%, #6b4f0e 100%)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 700,
              fontSize: 44,
              color: '#141008',
            }}
          >
            س
          </div>
          <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 46, color: BONE }}>{spec.brand}</div>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 400, fontSize: 30, color: 'rgba(244,239,230,0.6)' }}>{spec.handle}</div>
          </div>
          <div
            dir="rtl"
            style={{
              marginRight: 18,
              padding: '14px 30px',
              borderRadius: 999,
              backgroundColor: '#e0392b',
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 700,
              fontSize: 32,
              color: '#fff',
              transform: `scale(${pill})`,
            }}
          >
            متابعة
          </div>
        </div>
        <div
          style={{
            marginTop: 6,
            padding: '18px 52px',
            borderRadius: 999,
            backgroundColor: GOLD,
            transform: `scale(${pill * pulse})`,
            opacity: pill,
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 38,
            color: '#141008',
          }}
        >
          {spec.cta}
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
