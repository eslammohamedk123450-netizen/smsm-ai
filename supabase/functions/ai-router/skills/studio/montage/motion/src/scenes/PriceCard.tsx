import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { MotionSpec } from '../data/spec';
import { Grade, Words, ease, useSpring, clamp, GOLD, BONE } from '../lib/motion';

export const PriceCard: React.FC<{ spec: MotionSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const plate = useSpring(4, { damping: 200 });
  const frameLine = useSpring(10, { damping: 26, mass: 0.7 });
  const out = clamp(frame, durationInFrames - 8, durationInFrames, 1, 0);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill
        style={{
          background: 'radial-gradient(circle at 62% 40%, rgba(201,162,39,0.18) 0%, rgba(11,9,6,1) 66%)',
        }}
      />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', opacity: out }}>
        <div
          style={{
            width: 1040,
            padding: '64px 72px',
            border: `1px solid rgba(201,162,39,${0.55 * frameLine})`,
            borderRadius: 6,
            transform: `scale(${0.94 + 0.06 * plate})`,
            opacity: plate,
            background: 'linear-gradient(160deg, rgba(255,255,255,0.045) 0%, rgba(255,255,255,0) 60%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 10,
          }}
        >
          <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 34, letterSpacing: 3, color: GOLD }}>
            {spec.price.label}
          </div>
          <div dir="rtl" style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-end', gap: 18 }}>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 190, lineHeight: 0.95, color: BONE }}>
              {spec.price.value}
            </div>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 44, color: 'rgba(244,239,230,0.78)', paddingBottom: 26 }}>
              جنيه
            </div>
          </div>
          <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 400, fontSize: 34, color: 'rgba(244,239,230,0.66)' }}>
            {spec.price.sub}
          </div>
          <div style={{ height: 2, width: `${ease(frame, 14, 40, 0, 100)}%`, backgroundColor: GOLD, opacity: 0.5, marginTop: 18 }} />
        </div>
        <div style={{ marginTop: 54 }}>
          <Words text={spec.brand} size={44} delay={20} stagger={4} color="rgba(244,239,230,0.8)" align="center" />
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
