import React from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Scene } from '../data/spec';
import { Grade, Kicker, Words, clamp, ease, BONE, GOLD } from '../lib/motion';

export const ClipScene: React.FC<{ scene: Scene; brand: string }> = ({ scene, brand }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames - 1);
  const push = scene.motion === 'pull' ? 1.16 - 0.14 * t : 1.02 + 0.14 * t;
  const drift = scene.motion === 'pull' ? -14 * t : 14 * t;
  const reveal = ease(frame, 0, 7, 0, 1);
  const captionOut = clamp(frame, durationInFrames - 10, durationInFrames - 2, 1, 0);

  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      <AbsoluteFill
        style={{
          clipPath: `inset(${(1 - reveal) * 100}% 0% 0% 0%)`,
          transform: `scale(${push}) translateX(${drift}px)`,
          filter: 'contrast(1.06) saturate(1.12) brightness(1.1)',
        }}
      >
        <OffthreadVideo
          src={staticFile(scene.clip as string)}
          muted
          startFrom={scene.offset ?? 0}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background: 'linear-gradient(0deg, rgba(0,0,0,0.66) 0%, rgba(0,0,0,0.18) 34%, rgba(0,0,0,0) 58%)',
        }}
      />
      <div
        dir="rtl"
        style={{
          position: 'absolute',
          top: 74,
          right: 96,
          fontFamily: 'Tajawal, sans-serif',
          fontWeight: 500,
          fontSize: 30,
          letterSpacing: 3,
          color: 'rgba(244,239,230,0.72)',
          opacity: reveal * 0.9,
        }}
      >
        {brand}
      </div>
      <div style={{ position: 'absolute', right: 96, left: 96, bottom: 132, opacity: captionOut }}>
        {scene.kicker ? <Kicker text={scene.kicker} delay={4} /> : null}
        <Words text={scene.caption ?? ''} size={78} delay={8} stagger={3} color={BONE} />
      </div>
      <div
        style={{
          position: 'absolute',
          right: 96,
          bottom: 104,
          height: 3,
          width: `${Math.min(1, t * 1.15) * 100}%`,
          maxWidth: 380,
          backgroundColor: GOLD,
          opacity: 0.55,
        }}
      />
      <Grade />
    </AbsoluteFill>
  );
};
