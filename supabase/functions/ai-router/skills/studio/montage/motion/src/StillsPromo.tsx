import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { STILLS_SPEC, StillsSpec, stillsStarts } from './data/stillsSpec';
import { FontStyle, clamp } from './lib/motion';
import { StillsClip } from './scenes/stills/StillsClip';
import { StillsEnd } from './scenes/stills/StillsEnd';

export const StillsPromo: React.FC<{ spec?: StillsSpec }> = ({ spec = STILLS_SPEC }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const starts = stillsStarts(spec);
  const cuts = starts.slice(1);
  const fade = Math.max(clamp(frame, 0, 8, 1, 0), clamp(frame, durationInFrames - 10, durationInFrames - 1, 0, 1));

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <FontStyle />
      {spec.scenes.map((scene, i) => (
        <Sequence key={i} from={starts[i]} durationInFrames={scene.frames} name={`${scene.kind}${i}`}>
          {scene.kind === 'shot' ? <StillsClip scene={scene} /> : null}
          {scene.kind === 'end' ? <StillsEnd spec={spec} /> : null}
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={durationInFrames}>
        <Audio
          src={staticFile('music.m4a')}
          volume={(f) => {
            const head = Math.min(1, f / 14);
            const tail = f > durationInFrames - 45 ? Math.max(0, (durationInFrames - f) / 45) : 1;
            return 0.4 * head * tail;
          }}
        />
      </Sequence>
      {cuts.map((cut, i) => (
        <React.Fragment key={i}>
          <Sequence from={cut - 9} durationInFrames={12}>
            <Audio src={staticFile('audio/whoosh.wav')} volume={0.45} />
          </Sequence>
          <Sequence from={cut} durationInFrames={10}>
            <Audio src={staticFile('audio/hit.wav')} volume={0.6} />
          </Sequence>
        </React.Fragment>
      ))}
      <AbsoluteFill style={{ backgroundColor: '#000', opacity: fade, pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};
