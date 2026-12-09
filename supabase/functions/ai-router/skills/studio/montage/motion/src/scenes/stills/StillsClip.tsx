import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { StillsScene } from '../../data/stillsSpec';
import { BoxedCaption, Grade, clamp, ease, GOLD } from '../../lib/motion';

/** A product photo treated like a shot: push, parallax drift, gold sweep, graded. */
export const StillsClip: React.FC<{ scene: Extract<StillsScene, { kind: 'shot' }> }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames - 1);
  const push = scene.hook ? 1.16 - 0.12 * t : scene.motion === 'pull' ? 1.14 - 0.1 * t : 1.04 + 0.11 * t;
  const drift = scene.motion === 'pull' ? 26 * t : -26 * t;
  const flash = scene.hook ? clamp(frame, 0, 4, 0.5, 0) : 0;
  const sweep = ease(frame, 14, 54, -0.35, 1.35);
  const captionIn = clamp(frame, 4, 14, 0, 1);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ transform: `scale(${push}) translateX(${drift}px)`, filter: 'contrast(1.08) saturate(1.06) brightness(0.96)' }}>
        <Img src={staticFile(scene.photo)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.12) 34%, rgba(0,0,0,0.2) 58%, rgba(0,0,0,0.82) 100%)' }} />
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            top: '-30%',
            bottom: '-30%',
            left: `${sweep * 100}%`,
            width: '46%',
            background: 'linear-gradient(100deg, rgba(201,162,39,0) 0%, rgba(201,162,39,0.22) 40%, rgba(255,240,190,0.5) 50%, rgba(201,162,39,0.22) 60%, rgba(201,162,39,0) 100%)',
            transform: 'skewX(-14deg)',
            mixBlendMode: 'screen',
            filter: 'blur(2px)',
          }}
        />
      </AbsoluteFill>
      <AbsoluteFill style={{ backgroundColor: '#fff', opacity: flash, pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', bottom: 110, left: 70, right: 70, opacity: captionIn }}>
        <BoxedCaption text={scene.caption} highlight={scene.accent} size={scene.hook ? 96 : 74} delay={scene.hook ? 1 : 6} boxColor={GOLD} boxText="#141008" />
      </div>
      <Grade />
    </AbsoluteFill>
  );
};
