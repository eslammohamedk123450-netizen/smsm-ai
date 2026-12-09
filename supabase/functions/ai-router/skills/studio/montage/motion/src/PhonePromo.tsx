import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { PHONE_SPEC, PhoneSpec, phoneStarts } from './data/phoneSpec';
import { THEMES } from './scenes/phone/theme';
import { FontStyle, clamp } from './lib/motion';
import { PhoneHero } from './scenes/phone/PhoneHero';
import { PhoneGrid } from './scenes/phone/PhoneGrid';
import { PhoneEnd } from './scenes/phone/PhoneEnd';
import { ScreenChart, ScreenDetail, ScreenList } from './scenes/phone/screens';

const screenFor = (id: 'list' | 'detail' | 'chart', t: ReturnType<typeof themeFor>) => {
  if (id === 'detail') return <ScreenDetail t={t} />;
  if (id === 'chart') return <ScreenChart t={t} />;
  return <ScreenList t={t} />;
};
const themeFor = (spec: PhoneSpec) => THEMES[spec.colourway];

export const PhonePromo: React.FC<{ spec?: PhoneSpec }> = ({ spec = PHONE_SPEC }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = themeFor(spec);
  const starts = phoneStarts(spec);
  const cuts = starts.slice(1);
  const fadeOut = clamp(frame, durationInFrames - 10, durationInFrames - 1, 0, 1);
  const fadeIn = clamp(frame, 0, 6, 1, 0);

  return (
    <AbsoluteFill style={{ backgroundColor: t.bg }}>
      <FontStyle />
      {spec.scenes.map((scene, i) => (
        <Sequence key={i} from={starts[i]} durationInFrames={scene.frames} name={`${scene.kind}${i}`}>
          {scene.kind === 'hero' ? (
            <PhoneHero t={t} chip={scene.chip} lines={scene.lines} accent={scene.accent} features={scene.features} screen={screenFor(scene.screen, t)} />
          ) : null}
          {scene.kind === 'grid' ? (
            <PhoneGrid t={t} headline={scene.headline} accent={scene.accent} screens={scene.screens.map((s) => screenFor(s, t))} />
          ) : null}
          {scene.kind === 'end' ? <PhoneEnd t={t} lines={scene.lines} accent={scene.accent} brand={spec.brand} /> : null}
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={durationInFrames}>
        <Audio
          src={staticFile('music.m4a')}
          volume={(f) => {
            const head = Math.min(1, f / 12);
            const tail = f > durationInFrames - 40 ? Math.max(0, (durationInFrames - f) / 40) : 1;
            return 0.45 * head * tail;
          }}
        />
      </Sequence>
      {cuts.map((cut, i) => (
        <React.Fragment key={i}>
          <Sequence from={cut - 9} durationInFrames={12}>
            <Audio src={staticFile('audio/whoosh.wav')} volume={0.4} />
          </Sequence>
          <Sequence from={cut} durationInFrames={10}>
            <Audio src={staticFile('audio/hit.wav')} volume={0.55} />
          </Sequence>
        </React.Fragment>
      ))}
      <AbsoluteFill style={{ backgroundColor: '#000', opacity: Math.max(fadeIn, fadeOut), pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};
