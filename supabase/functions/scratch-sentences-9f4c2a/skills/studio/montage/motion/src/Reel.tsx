import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { REEL_SPEC, ReelSpec, reelStarts } from './data/reelSpec';
import { FontStyle, Wipe, clamp } from './lib/motion';
import { ReelClip } from './scenes/vertical/ReelClip';
import { ScreenInsert } from './scenes/vertical/ScreenInsert';
import { StatCard } from './scenes/vertical/StatCard';
import { SubscribeCard } from './scenes/vertical/SubscribeCard';

const WIPE = 10;

const WipeAt: React.FC = () => {
  const frame = useCurrentFrame();
  return <Wipe progress={(frame + 1) / WIPE} />;
};

export const Reel: React.FC<{ spec?: ReelSpec }> = ({ spec = REEL_SPEC }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const starts = reelStarts(spec);
  const cuts = starts.slice(1);
  const fadeOut = clamp(frame, durationInFrames - 10, durationInFrames - 1, 0, 1);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <FontStyle />
      {spec.scenes.map((scene, i) => (
        <Sequence key={i} from={starts[i]} durationInFrames={scene.frames} name={`${scene.kind}${i}`}>
          {scene.kind === 'hook' ? <ReelClip scene={scene} brand={spec.brand} hook /> : null}
          {scene.kind === 'clip' ? <ReelClip scene={scene} brand={spec.brand} /> : null}
          {scene.kind === 'screen' ? <ScreenInsert caption={scene.caption ?? ''} highlight={scene.highlight} /> : null}
          {scene.kind === 'stat' ? <StatCard stat={spec.stat} brand={spec.brand} /> : null}
          {scene.kind === 'end' ? <SubscribeCard spec={spec} /> : null}
        </Sequence>
      ))}
      {cuts.map((cut, i) => (
        <Sequence key={`w${i}`} from={cut - WIPE / 2} durationInFrames={WIPE}>
          <WipeAt />
        </Sequence>
      ))}
      {spec.music ? (
        <Sequence from={0} durationInFrames={durationInFrames}>
          <Audio
            src={staticFile(spec.music)}
            volume={(f) => {
              const head = Math.min(1, f / 10);
              const tail = f > durationInFrames - 40 ? Math.max(0, (durationInFrames - f) / 40) : 1;
              return 0.5 * head * tail;
            }}
          />
        </Sequence>
      ) : null}
      {cuts.map((cut, i) => (
        <React.Fragment key={`s${i}`}>
          <Sequence from={cut - 9} durationInFrames={12}>
            <Audio src={staticFile('audio/whoosh.wav')} volume={0.55} />
          </Sequence>
          <Sequence from={cut} durationInFrames={10}>
            <Audio src={staticFile('audio/hit.wav')} volume={0.9} />
          </Sequence>
        </React.Fragment>
      ))}
      <AbsoluteFill style={{ backgroundColor: '#000', opacity: fadeOut, pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};
