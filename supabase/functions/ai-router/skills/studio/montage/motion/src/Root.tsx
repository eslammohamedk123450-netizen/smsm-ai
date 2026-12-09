import React from 'react';
import { Composition } from 'remotion';
import { Montage } from './Montage';
import { Reel } from './Reel';
import { REEL_SPEC, REEL_FPS, REEL_WIDTH, REEL_HEIGHT, reelFrames } from './data/reelSpec';
import { PhonePromo } from './PhonePromo';
import { PHONE_SPEC, PHONE_FPS, PHONE_WIDTH, PHONE_HEIGHT, phoneFrames } from './data/phoneSpec';
import { StillsPromo } from './StillsPromo';
import { RtlTest } from './RtlTest';
import { MotionAd } from './MotionAd';
import { TestAr } from './TestAr';
import { MotionTemplate, defaultMotionProps } from './MotionTemplate';
import { FurnitureMotion, defaultFurnitureProps, FURNITURE_FRAMES, FURNITURE_FPS } from './FurnitureMotion';
import { MotionCalm, defaultCalmProps, CALM_FRAMES, CALM_FPS } from './MotionCalm';
import { STILLS_SPEC, STILLS_FPS, STILLS_WIDTH, STILLS_HEIGHT, stillsFrames } from './data/stillsSpec';
import { DEMO_SPEC, montageFrames, FPS } from './data/spec';

export const Root: React.FC = () => (
  <>
  <Composition
    id="Montage"
    component={Montage}
    durationInFrames={montageFrames(DEMO_SPEC)}
    fps={FPS}
    width={1920}
    height={1080}
  />
  <Composition
    id="Reel"
    component={Reel}
    durationInFrames={reelFrames(REEL_SPEC)}
    fps={REEL_FPS}
    width={REEL_WIDTH}
    height={REEL_HEIGHT}
    defaultProps={{ spec: REEL_SPEC }}
  />
  <Composition
    id="PhonePromo"
    component={PhonePromo}
    durationInFrames={phoneFrames(PHONE_SPEC)}
    fps={PHONE_FPS}
    width={PHONE_WIDTH}
    height={PHONE_HEIGHT}
    defaultProps={{ spec: PHONE_SPEC }}
  />
  <Composition
    id="PhonePromoDark"
    component={PhonePromo}
    durationInFrames={phoneFrames(PHONE_SPEC)}
    fps={PHONE_FPS}
    width={PHONE_WIDTH}
    height={PHONE_HEIGHT}
    defaultProps={{ spec: { ...PHONE_SPEC, colourway: 'dark' as const } }}
  />
  <Composition
    id="StillsPromo"
    component={StillsPromo}
    durationInFrames={stillsFrames(STILLS_SPEC)}
    fps={STILLS_FPS}
    width={STILLS_WIDTH}
    height={STILLS_HEIGHT}
    defaultProps={{ spec: STILLS_SPEC }}
  />
  <Composition
    id="MotionTemplate"
    component={MotionTemplate}
    durationInFrames={360}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={defaultMotionProps}
  />
  <Composition
    id="FurnitureMotion"
    component={FurnitureMotion}
    durationInFrames={FURNITURE_FRAMES}
    fps={FURNITURE_FPS}
    width={1080}
    height={1350}
    defaultProps={defaultFurnitureProps}
  />
  <Composition
    id="MotionCalm"
    component={MotionCalm}
    durationInFrames={CALM_FRAMES}
    fps={CALM_FPS}
    width={1080}
    height={1920}
    defaultProps={defaultCalmProps}
  />
  <Composition id="TestAr" component={TestAr} durationInFrames={30} fps={30} width={1080} height={1920} />
  <Composition id="MotionAd" component={MotionAd} durationInFrames={360} fps={30} width={1080} height={1920} />
  <Composition id="RtlTest" component={RtlTest} durationInFrames={30} fps={30} width={1080} height={700} />
  </>
);
