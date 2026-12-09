import React from 'react';
import { AbsoluteFill, Audio, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { FontStyle } from './lib/motion';

const GOLD = '#d8a72a';
const INK = '#0a0a0c';
const BONE = '#f6f2e9';
const ACCENT = '#ff5a3c';

const ease = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });

const useS = (delay: number, cfg: { damping?: number; mass?: number; stiffness?: number } = {}) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - delay, fps, config: { damping: 18, mass: 0.6, stiffness: 140, ...cfg } });
};

const Ground: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ backgroundColor: INK }}>
    <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 40%, rgba(216,167,42,0.10) 0%, rgba(10,10,12,0) 62%)' }} />
    {children}
  </AbsoluteFill>
);

/** Scene 1: the word assembles while bars and a dot grid move behind it. */
const SceneOne: React.FC = () => {
  const f = useCurrentFrame();
  const word = useS(4, { damping: 22, mass: 0.7 });
  const barA = useS(0, { damping: 16, stiffness: 120 });
  const barB = useS(6, { damping: 16, stiffness: 120 });
  const dots = ease(f, 0, 40);
  const exit = ease(f, 70, 90, 0, 1);

  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ position: 'absolute', display: 'grid', gridTemplateColumns: 'repeat(9, 34px)', gap: 22, opacity: 0.28 * dots }}>
          {Array.from({ length: 81 }).map((_, i) => {
            const r = Math.floor(i / 9);
            const c = i % 9;
            const pop = Math.max(0, Math.min(1, (f - (r + c) * 1.4) / 8));
            return <div key={i} style={{ width: 34, height: 34, borderRadius: 99, backgroundColor: GOLD, transform: `scale(${pop})`, opacity: pop }} />;
          })}
        </div>
        <div
          style={{
            position: 'absolute',
            width: 900 * barA,
            height: 12,
            backgroundColor: GOLD,
            transform: `translateY(${-215 + (1 - barA) * 180}px)`,
            opacity: 0.9,
          }}
        />
        <div
          style={{
            position: 'absolute',
            width: 520 * barB,
            height: 12,
            backgroundColor: ACCENT,
            transform: `translateY(${215 - (1 - barB) * 180}px)`,
            opacity: 0.9,
          }}
        />
        <div style={{ overflow: 'hidden', transform: `translateY(${exit * -140}px)`, opacity: 1 - exit }}>
          <div
            dir="rtl"
            style={{
              fontFamily: 'Tajawal, sans-serif',
              fontWeight: 700,
              fontSize: 300,
              lineHeight: 1,
              color: BONE,
              transform: `translateY(${(1 - word) * 105}%)`,
            }}
          >
            حركة
          </div>
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** Scene 2: three designed cards rise and settle into a row, staggered on springs. */
const SceneTwo: React.FC = () => {
  const f = useCurrentFrame();
  const cards = [
    { tint: GOLD, label: 'توقيت' },
    { tint: ACCENT, label: 'قص' },
    { tint: '#4f7cff', label: 'طبقات' },
  ];
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 40 }}>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 108, color: BONE }}>
          كل حاجة في وقتها
        </div>
        <div dir="rtl" style={{ display: 'flex', gap: 26 }}>
          {cards.map((c, i) => {
            const s = useS(8 + i * 7, { damping: 20, mass: 0.8 });
            const tilt = (1 - s) * (i - 1) * 8;
            return (
              <div
                key={i}
                style={{
                  width: 280,
                  height: 420,
                  borderRadius: 30,
                  backgroundColor: '#141418',
                  border: '1px solid rgba(255,255,255,0.08)',
                  transform: `translateY(${(1 - s) * 160}px) rotate(${tilt}deg) scale(${0.9 + 0.1 * s})`,
                  opacity: s,
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ height: 10, backgroundColor: c.tint, opacity: 0.9 }} />
                <div style={{ padding: '0 26px', display: 'flex', flexDirection: 'column', gap: 18 }}>
                  {[0, 1, 2].map((k) => {
                    const draw = ease(f, 14 + i * 7 + k * 5, 34 + i * 7 + k * 5);
                    return (
                      <div
                        key={k}
                        style={{
                          height: 14,
                          borderRadius: 99,
                          width: `${(k === 2 ? 62 : 100) * draw}%`,
                          backgroundColor: k === 0 ? c.tint : 'rgba(246,242,233,0.22)',
                          opacity: draw,
                        }}
                      />
                    );
                  })}
                  <div
                    style={{
                      marginTop: 6,
                      height: 132 * ease(f, 22 + i * 7, 46 + i * 7),
                      borderRadius: 18,
                      background: `linear-gradient(160deg, ${c.tint}33, rgba(255,255,255,0.04))`,
                      border: '1px solid rgba(255,255,255,0.06)',
                    }}
                  />
                </div>
                <div dir="rtl" style={{ padding: 24, fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 40, color: BONE }}>
                  {c.label}
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** Scene 3: two halves split apart and reveal a ring that scales; type lands after the reveal. */
const SceneThree: React.FC = () => {
  const f = useCurrentFrame();
  const split = ease(f, 4, 26);
  const ring = useS(14, { damping: 20, mass: 0.9 });
  const type = useS(26, { damping: 24 });
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ position: 'absolute', width: 760 * ring, height: 760 * ring, borderRadius: '50%', border: `4px solid ${GOLD}`, opacity: 0.9 }} />
        <div style={{ position: 'absolute', width: 480 * ring, height: 480 * ring, borderRadius: '50%', backgroundColor: 'rgba(216,167,42,0.10)' }} />
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: '50%',
            top: 0,
            bottom: 0,
            backgroundColor: '#141418',
            transform: `translateX(${-split * 100}%)`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: '50%',
            right: 0,
            top: 0,
            bottom: 0,
            backgroundColor: '#141418',
            transform: `translateX(${split * 100}%)`,
          }}
        />
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 124, color: BONE, opacity: type, transform: `translateY(${(1 - type) * 60}px)` }}>
          حركة حقيقية
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** Scene 4: the mark builds from three shapes, then the lockup and the tagline. */
const SceneFour: React.FC = () => {
  const bars = [0, 1, 2].map((i) => useS(2 + i * 6, { damping: 16, mass: 0.7 }));
  const word = useS(22, { damping: 24 });
  const tag = useS(34, { damping: 200 });
  const pill = useS(44, { damping: 18 });
  return (
    <Ground>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 34 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 170 }}>
          {bars.map((b, i) => (
            <div
              key={i}
              style={{
                width: 46,
                height: (i === 1 ? 150 : 100) * b,
                borderRadius: 12,
                backgroundColor: i === 1 ? GOLD : BONE,
                opacity: b,
              }}
            />
          ))}
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 110, color: BONE, opacity: word, transform: `translateY(${(1 - word) * 30}px)` }}>
          سولي ستوديو
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 42, color: 'rgba(246,242,233,0.6)', opacity: tag }}>
          مونتاج بحركة
        </div>
        <div
          dir="rtl"
          style={{
            padding: '16px 46px',
            borderRadius: 999,
            backgroundColor: GOLD,
            color: '#141008',
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 36,
            transform: `scale(${pill})`,
            opacity: pill,
          }}
        >
          شوف الفرق
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

/** A designed transition: a coloured panel sweeps in, the cut happens under it, then it leaves. */
const PanelWipe: React.FC<{ colour: string }> = ({ colour }) => {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const inP = ease(f, 0, Math.floor(durationInFrames / 2), 0, 1);
  const outP = ease(f, Math.floor(durationInFrames / 2), durationInFrames - 1, 0, 1);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: `${-100 + inP * 100 + outP * 100}%`,
          width: '100%',
          backgroundColor: colour,
          transform: 'skewX(-6deg)',
          opacity: 0.98,
        }}
      />
    </AbsoluteFill>
  );
};

export const MotionAd: React.FC = () => {
  const { durationInFrames } = useVideoConfig();
  const cuts = [90, 180, 270];
  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <FontStyle />
      <Sequence from={0} durationInFrames={90}>
        <SceneOne />
      </Sequence>
      <Sequence from={90} durationInFrames={90}>
        <SceneTwo />
      </Sequence>
      <Sequence from={180} durationInFrames={90}>
        <SceneThree />
      </Sequence>
      <Sequence from={270} durationInFrames={90}>
        <SceneFour />
      </Sequence>
      {cuts.map((cut, i) => (
        <Sequence key={i} from={cut - 7} durationInFrames={14}>
          <PanelWipe colour={i === 1 ? GOLD : i === 0 ? ACCENT : '#4f7cff'} />
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={durationInFrames}>
        <Audio
          src={staticFile('music.m4a')}
          volume={(f) => {
            const head = Math.min(1, f / 10);
            const tail = f > durationInFrames - 30 ? Math.max(0, (durationInFrames - f) / 30) : 1;
            return 0.42 * head * tail;
          }}
        />
      </Sequence>
      {cuts.map((cut, i) => (
        <React.Fragment key={`s${i}`}>
          <Sequence from={cut - 7} durationInFrames={10}>
            <Audio src={staticFile('audio/whoosh.wav')} volume={0.5} />
          </Sequence>
          <Sequence from={cut} durationInFrames={10}>
            <Audio src={staticFile('audio/hit.wav')} volume={0.7} />
          </Sequence>
        </React.Fragment>
      ))}
    </AbsoluteFill>
  );
};
