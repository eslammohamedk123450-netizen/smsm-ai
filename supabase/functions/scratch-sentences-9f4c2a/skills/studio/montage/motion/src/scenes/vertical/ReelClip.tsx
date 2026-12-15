import React from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { ReelScene } from '../../data/reelSpec';
import { BoxedCaption, Grade, clamp, ease } from '../../lib/motion';

export const ReelClip: React.FC<{ scene: ReelScene; brand: string; hook?: boolean }> = ({ scene, brand, hook }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames - 1);
  // the hook starts already moving: no ramp from rest
  const scale = hook ? 1.18 - 0.1 * t : 1.04 + 0.14 * t;
  const drift = hook ? -26 * t : 16 * t;
  const reveal = hook ? 1 : ease(frame, 0, 5, 0, 1);
  const flash = hook ? clamp(frame, 0, 4, 0.55, 0) : 0;
  const captionOut = clamp(frame, durationInFrames - 8, durationInFrames - 2, 1, 0);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill
        style={{
          clipPath: `inset(${(1 - reveal) * 100}% 0% 0% 0%)`,
          transform: `scale(${scale}) translateX(${drift}px)`,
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
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 32%, rgba(0,0,0,0) 62%, rgba(0,0,0,0.6) 100%)' }} />
      <div style={{ position: 'absolute', top: 210, left: 0, right: 0, height: 260, background: 'linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 100%)' }} />
      <div style={{ position: 'absolute', top: 250, left: 70, right: 70, opacity: captionOut }}>
        <BoxedCaption text={scene.caption ?? ''} highlight={scene.highlight} size={76} delay={hook ? 1 : 4} />
      </div>
      {!hook ? (
        <div
          dir="rtl"
          style={{
            position: 'absolute',
            bottom: 190,
            right: 70,
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 500,
            fontSize: 34,
            letterSpacing: 2,
            color: 'rgba(244,239,230,0.7)',
          }}
        >
          {brand}
        </div>
      ) : null}
      <AbsoluteFill style={{ backgroundColor: '#fff', opacity: flash, pointerEvents: 'none' }} />
      <Grade />
    </AbsoluteFill>
  );
};
