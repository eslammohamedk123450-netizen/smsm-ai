import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { MotionSpec } from '../data/spec';
import { Grade, Words, clamp, ease, useSpring, GOLD, BONE } from '../lib/motion';

export const Intro: React.FC<{ spec: MotionSpec }> = ({ spec }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const line = useSpring(16, { damping: 24, mass: 0.7 });
  const tag = useSpring(30, { damping: 200 });
  const ring = ease(frame, 0, durationInFrames, 0.85, 1.25);
  const ringFade = clamp(frame, 0, 20, 0, 0.5);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(circle at 50% 46%, rgba(201,162,39,0.16) 0%, rgba(120,80,20,0.07) 38%, rgba(11,9,6,1) 72%)',
        }}
      />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div
          style={{
            width: 720 * ring,
            height: 720 * ring,
            borderRadius: '50%',
            border: `1px solid rgba(201,162,39,${ringFade})`,
            position: 'absolute',
          }}
        />
        <div style={{ textAlign: 'center' }}>
          <Words text={spec.brand} size={150} delay={6} stagger={6} color={BONE} align="center" />
          <div
            style={{
              height: 4,
              width: 420 * line,
              margin: '26px auto 22px',
              background: `linear-gradient(90deg, rgba(201,162,39,0) 0%, ${GOLD} 20%, #f6e3a1 50%, ${GOLD} 80%, rgba(201,162,39,0) 100%)`,
            }}
          />
          <div
            dir="rtl"
            style={{
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 400,
              fontSize: 42,
              letterSpacing: 4,
              color: 'rgba(244,239,230,0.82)',
              opacity: tag,
              transform: `translateY(${(1 - tag) * 18}px)`,
            }}
          >
            {spec.tagline}
          </div>
        </div>
      </AbsoluteFill>
      <Grade />
    </AbsoluteFill>
  );
};
