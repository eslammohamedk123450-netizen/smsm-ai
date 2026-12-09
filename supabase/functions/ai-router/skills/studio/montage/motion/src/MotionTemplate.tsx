import React from 'react';
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { FontStyle } from './lib/motion';

/**
 * Parameterised designed-motion template.
 *
 * Every string, colour and image comes from props so one composition serves every
 * customer. Text always goes through a `dir="rtl"` block and rows are laid out with
 * `flexDirection: 'row'` (never 'row-reverse', which double-reverses under dir="rtl"
 * and is the bug that shipped reversed Arabic earlier in this project).
 */

export type CardType = 'layers' | 'image' | 'stat';

export type MotionTemplateProps = {
  /** Scene 1 word that rises through a mask. Keep it to one short word. */
  accentWord: string;
  /** Scene 2 headline. */
  headline: string;
  /** Small line above the headline in scene 2. Empty hides it. */
  badge: string;
  /** What the three cards show. */
  cardType: CardType;
  /** Card labels, right to left in reading order. */
  cardLabels: [string, string, string];
  /** Optional images (one per card). When absent the cards stay graphic. */
  images: string[];
  /** Scene 3 line that lands after the split reveal. */
  claim: string;
  /** Scene 4 lockup line. */
  brand: string;
  /** Scene 4 small line under the brand. */
  tagline: string;
  /** Scene 4 pill text. Empty hides the pill. */
  cta: string;
  /** Client contact line, sits under the pill. Empty hides it. */
  contact: string;
  palette: { ink: string; bone: string; primary: string; accent: string; blue: string };
};

export const defaultMotionProps: MotionTemplateProps = {
  accentWord: 'حركة',
  headline: 'كل حاجة في وقتها',
  badge: '',
  cardType: 'layers',
  cardLabels: ['توقيت', 'قص', 'طبقات'],
  images: [],
  claim: 'حركة حقيقية',
  brand: 'سولي ستوديو',
  tagline: 'مونتاج بحركة',
  cta: 'شوف الفرق',
  contact: '',
  palette: { ink: '#0a0a0c', bone: '#f6f2e9', primary: '#d8a72a', accent: '#ff5a3c', blue: '#4f7cff' },
};

const ease = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });

const useS = (delay: number, cfg: { damping?: number; mass?: number; stiffness?: number } = {}) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - delay, fps, config: { damping: 18, mass: 0.6, stiffness: 140, ...cfg } });
};

const Ground: React.FC<{ ink: string; primary: string; children?: React.ReactNode }> = ({ ink, primary, children }) => (
  <AbsoluteFill style={{ backgroundColor: ink }}>
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 40%, ${primary}1a 0%, ${ink}00 62%)` }} />
    {children}
  </AbsoluteFill>
);

const SceneOne: React.FC<{ p: MotionTemplateProps }> = ({ p }) => {
  const f = useCurrentFrame();
  const word = useS(4, { damping: 22, mass: 0.7 });
  const barA = useS(0, { damping: 16, stiffness: 120 });
  const barB = useS(6, { damping: 16, stiffness: 120 });
  const dots = ease(f, 0, 40);
  const exit = ease(f, 70, 90, 0, 1);
  return (
    <Ground ink={p.palette.ink} primary={p.palette.primary}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ position: 'absolute', display: 'grid', gridTemplateColumns: 'repeat(9, 34px)', gap: 22, opacity: 0.28 * dots }}>
          {Array.from({ length: 81 }).map((_, i) => {
            const r = Math.floor(i / 9);
            const c = i % 9;
            const pop = Math.max(0, Math.min(1, (f - (r + c) * 1.4) / 8));
            return <div key={i} style={{ width: 34, height: 34, borderRadius: 99, backgroundColor: p.palette.primary, transform: `scale(${pop})`, opacity: pop }} />;
          })}
        </div>
        <div style={{ position: 'absolute', width: 900 * barA, height: 12, backgroundColor: p.palette.primary, transform: `translateY(${-215 + (1 - barA) * 180}px)`, opacity: 0.9 }} />
        <div style={{ position: 'absolute', width: 520 * barB, height: 12, backgroundColor: p.palette.accent, transform: `translateY(${215 - (1 - barB) * 180}px)`, opacity: 0.9 }} />
        <div style={{ overflow: 'hidden', transform: `translateY(${exit * -140}px)`, opacity: 1 - exit }}>
          <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 300, lineHeight: 1, color: p.palette.bone, transform: `translateY(${(1 - word) * 105}%)` }}>
            {p.accentWord}
          </div>
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

const SceneTwo: React.FC<{ p: MotionTemplateProps }> = ({ p }) => {
  const f = useCurrentFrame();
  const tints = [p.palette.primary, p.palette.accent, p.palette.blue];
  return (
    <Ground ink={p.palette.ink} primary={p.palette.primary}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 34 }}>
        {p.badge ? (
          <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 34, letterSpacing: 1, color: p.palette.primary, opacity: ease(f, 0, 14) }}>
            {p.badge}
          </div>
        ) : null}
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 104, color: p.palette.bone }}>
          {p.headline}
        </div>
        <div dir="rtl" style={{ display: 'flex', gap: 26 }}>
          {[...p.cardLabels].reverse().map((label, i) => {
            const s = useS(8 + i * 7, { damping: 20, mass: 0.8 });
            const tilt = (1 - s) * (i - 1) * 8;
            const tint = tints[i % tints.length];
            const img = p.images[i];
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
                <div style={{ height: 10, backgroundColor: tint, opacity: 0.9 }} />
                <div style={{ padding: '0 26px', display: 'flex', flexDirection: 'column', gap: 18, flex: 1, justifyContent: 'center' }}>
                  {p.cardType === 'layers' ? (
                    <>
                      {[0, 1, 2].map((k) => {
                        const draw = ease(f, 14 + i * 7 + k * 5, 34 + i * 7 + k * 5);
                        return (
                          <div key={k} style={{ height: 14, borderRadius: 99, width: `${(k === 2 ? 62 : 100) * draw}%`, backgroundColor: k === 0 ? tint : 'rgba(246,242,233,0.22)', opacity: draw }} />
                        );
                      })}
                      <div style={{ marginTop: 6, height: 132 * ease(f, 22 + i * 7, 46 + i * 7), borderRadius: 18, background: `linear-gradient(160deg, ${tint}33, rgba(255,255,255,0.04))`, border: '1px solid rgba(255,255,255,0.06)' }} />
                    </>
                  ) : p.cardType === 'image' && img ? (
                    <div style={{ height: 300 * ease(f, 18 + i * 7, 48 + i * 7), borderRadius: 18, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.08)' }}>
                      <Img src={staticFile(img)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </div>
                  ) : (
                    <>
                      <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 96, color: tint, opacity: ease(f, 20 + i * 7, 42 + i * 7) }}>{['12', '4K', '0.1'][i]}</div>
                      <div style={{ height: 12, borderRadius: 99, width: `${78 * ease(f, 26 + i * 7, 50 + i * 7)}%`, backgroundColor: 'rgba(246,242,233,0.22)' }} />
                    </>
                  )}
                </div>
                <div dir="rtl" style={{ padding: 24, fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 40, color: p.palette.bone }}>
                  {label}
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

const SceneThree: React.FC<{ p: MotionTemplateProps }> = ({ p }) => {
  const f = useCurrentFrame();
  const split = ease(f, 4, 26);
  const ring = useS(14, { damping: 20, mass: 0.9 });
  const type = useS(26, { damping: 24 });
  return (
    <Ground ink={p.palette.ink} primary={p.palette.primary}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ position: 'absolute', width: 760 * ring, height: 760 * ring, borderRadius: '50%', border: `4px solid ${p.palette.primary}`, opacity: 0.9 }} />
        <div style={{ position: 'absolute', width: 480 * ring, height: 480 * ring, borderRadius: '50%', backgroundColor: `${p.palette.primary}1a` }} />
        <div style={{ position: 'absolute', left: 0, right: '50%', top: 0, bottom: 0, backgroundColor: '#141418', transform: `translateX(${-split * 100}%)` }} />
        <div style={{ position: 'absolute', left: '50%', right: 0, top: 0, bottom: 0, backgroundColor: '#141418', transform: `translateX(${split * 100}%)` }} />
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 124, color: p.palette.bone, opacity: type, transform: `translateY(${(1 - type) * 60}px)` }}>
          {p.claim}
        </div>
      </AbsoluteFill>
    </Ground>
  );
};

const SceneFour: React.FC<{ p: MotionTemplateProps }> = ({ p }) => {
  const bars = [0, 1, 2].map((i) => useS(2 + i * 6, { damping: 16, mass: 0.7 }));
  const word = useS(22, { damping: 24 });
  const tag = useS(34, { damping: 200 });
  const pill = useS(44, { damping: 18 });
  const contact = useS(52, { damping: 200 });
  return (
    <Ground ink={p.palette.ink} primary={p.palette.primary}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 30 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 170 }}>
          {bars.map((b, i) => (
            <div key={i} style={{ width: 46, height: (i === 1 ? 150 : 100) * b, borderRadius: 12, backgroundColor: i === 1 ? p.palette.primary : p.palette.bone, opacity: b }} />
          ))}
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 110, color: p.palette.bone, opacity: word, transform: `translateY(${(1 - word) * 30}px)` }}>
          {p.brand}
        </div>
        <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 42, color: 'rgba(246,242,233,0.6)', opacity: tag }}>
          {p.tagline}
        </div>
        {p.cta ? (
          <div dir="rtl" style={{ padding: '16px 46px', borderRadius: 999, backgroundColor: p.palette.primary, color: '#141008', fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 36, transform: `scale(${pill})`, opacity: pill }}>
            {p.cta}
          </div>
        ) : null}
        {p.contact ? (
          <div dir="ltr" style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 32, color: 'rgba(246,242,233,0.5)', opacity: contact, unicodeBidi: 'isolate' }}>
            {p.contact}
          </div>
        ) : null}
      </AbsoluteFill>
    </Ground>
  );
};

const PanelWipe: React.FC<{ colour: string }> = ({ colour }) => {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const inP = ease(f, 0, Math.floor(durationInFrames / 2), 0, 1);
  const outP = ease(f, Math.floor(durationInFrames / 2), durationInFrames - 1, 0, 1);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${-100 + inP * 100 + outP * 100}%`, width: '100%', backgroundColor: colour, transform: 'skewX(-6deg)', opacity: 0.98 }} />
    </AbsoluteFill>
  );
};

/** 12s designed piece: 4 scenes of 90 frames, three designed panel wipes on the cuts. */
export const MotionTemplate: React.FC<MotionTemplateProps> = (props) => {
  const p = { ...defaultMotionProps, ...props, palette: { ...defaultMotionProps.palette, ...(props.palette || {}) } };
  const { durationInFrames } = useVideoConfig();
  const cuts = [90, 180, 270];
  return (
    <AbsoluteFill style={{ backgroundColor: p.palette.ink }}>
      <FontStyle />
      <Sequence from={0} durationInFrames={90}><SceneOne p={p} /></Sequence>
      <Sequence from={90} durationInFrames={90}><SceneTwo p={p} /></Sequence>
      <Sequence from={180} durationInFrames={90}><SceneThree p={p} /></Sequence>
      <Sequence from={270} durationInFrames={90}><SceneFour p={p} /></Sequence>
      {cuts.map((cut, i) => (
        <Sequence key={i} from={cut - 7} durationInFrames={14}>
          <PanelWipe colour={i === 1 ? p.palette.primary : i === 0 ? p.palette.accent : p.palette.blue} />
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
          <Sequence from={cut - 7} durationInFrames={10}><Audio src={staticFile('audio/whoosh.wav')} volume={0.5} /></Sequence>
          <Sequence from={cut} durationInFrames={10}><Audio src={staticFile('audio/hit.wav')} volume={0.7} /></Sequence>
        </React.Fragment>
      ))}
    </AbsoluteFill>
  );
};
