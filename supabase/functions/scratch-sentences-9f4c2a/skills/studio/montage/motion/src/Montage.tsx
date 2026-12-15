import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { DEMO_SPEC, MotionSpec, sceneStarts } from './data/spec';
import { FontStyle, Wipe, clamp } from './lib/motion';
import { Intro } from './scenes/Intro';
import { ClipScene } from './scenes/ClipScene';
import { PriceCard } from './scenes/PriceCard';
import { EndCard } from './scenes/EndCard';

const WIPE_FRAMES = 12;

const WipeAt: React.FC = () => {
  const frame = useCurrentFrame();
  return <Wipe progress={(frame + 1) / WIPE_FRAMES} />;
};

/** Whoosh into each cut, hit on the cut, riser into the price card. */
const SoundDesign: React.FC<{ cuts: number[] }> = ({ cuts }) => {
  const riserCut = cuts[cuts.length - 2] ?? -1;
  return (
    <>
      {cuts.map((cut, i) => (
        <React.Fragment key={i}>
          <Sequence from={cut - 11} durationInFrames={14}>
            <Audio src={staticFile('audio/whoosh.wav')} volume={0.5} />
          </Sequence>
          <Sequence from={cut} durationInFrames={12}>
            <Audio src={staticFile('audio/hit.wav')} volume={0.8} />
          </Sequence>
          {cut === riserCut ? (
            <Sequence from={cut - 26} durationInFrames={26}>
              <Audio src={staticFile('audio/riser.wav')} volume={0.45} />
            </Sequence>
          ) : null}
        </React.Fragment>
      ))}
    </>
  );
};

export const Montage: React.FC<{ spec?: MotionSpec }> = ({ spec = DEMO_SPEC }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const starts = sceneStarts(spec);
  const cuts = starts.slice(1);
  const fadeIn = clamp(frame, 0, 9, 1, 0);
  const fadeOut = clamp(frame, durationInFrames - 12, durationInFrames - 1, 0, 1);
  const black = Math.max(fadeIn, fadeOut);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <FontStyle />
      {spec.scenes.map((scene, i) => (
        <Sequence key={i} from={starts[i]} durationInFrames={scene.frames} name={`${scene.kind}${i}`}>
          {scene.kind === 'intro' ? <Intro spec={spec} /> : null}
          {scene.kind === 'clip' ? <ClipScene scene={scene} brand={spec.brand} /> : null}
          {scene.kind === 'price' ? <PriceCard spec={spec} /> : null}
          {scene.kind === 'end' ? <EndCard spec={spec} /> : null}
        </Sequence>
      ))}
      {cuts.map((cut, i) => (
        <Sequence key={`wipe${i}`} from={cut - WIPE_FRAMES / 2} durationInFrames={WIPE_FRAMES}>
          <WipeAt />
        </Sequence>
      ))}
      {spec.music ? (
        <Sequence from={0} durationInFrames={durationInFrames}>
          <Audio
            src={staticFile(spec.music)}
            volume={(f) => {
              const head = Math.min(1, f / 18);
              const tail = f > durationInFrames - 50 ? Math.max(0, (durationInFrames - f) / 50) : 1;
              return 0.42 * head * tail;
            }}
          />
        </Sequence>
      ) : null}
      <SoundDesign cuts={cuts} />
      <AbsoluteFill style={{ backgroundColor: '#000', opacity: black, pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};
