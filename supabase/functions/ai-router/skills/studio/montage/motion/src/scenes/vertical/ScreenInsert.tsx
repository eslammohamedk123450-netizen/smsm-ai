import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { BoxedCaption, Grade, clamp, ease, useSpring, ACCENT, BONE, GOLD } from '../../lib/motion';

/** A customer screen recording in a designed frame: rounded rect, glow, perspective, moving progress. */
export const ScreenInsert: React.FC<{ caption: string; highlight?: string }> = ({ caption, highlight }) => {
  const frame = useCurrentFrame();
  const inS = useSpring(2, { damping: 20, mass: 0.6 });
  const tilt = ease(frame, 0, 90, -7, -2);
  const progress = clamp(frame, 30, 78, 0, 1);
  const bars = [0.9, 0.55, 0.75, 0.4];

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0906' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(circle at 50% 46%, rgba(201,162,39,0.14) 0%, rgba(11,9,6,1) 70%)' }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div
          style={{
            width: 880,
            borderRadius: 34,
            padding: 26,
            backgroundColor: 'rgba(18,16,13,0.94)',
            border: '1px solid rgba(201,162,39,0.35)',
            boxShadow: '0 50px 140px rgba(0,0,0,0.7), 0 0 90px rgba(201,162,39,0.18)',
            transform: `scale(${0.9 + 0.1 * inS}) rotate(${tilt}deg)`,
            opacity: inS,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
            <div style={{ width: 14, height: 14, borderRadius: 99, backgroundColor: '#3a3730' }} />
            <div style={{ width: 14, height: 14, borderRadius: 99, backgroundColor: '#3a3730' }} />
            <div style={{ width: 14, height: 14, borderRadius: 99, backgroundColor: '#3a3730' }} />
            <div
              dir="rtl"
              style={{ marginRight: 'auto', fontFamily: 'Tajawal, sans-serif', fontWeight: 500, fontSize: 26, color: 'rgba(244,239,230,0.65)' }}
            >
              سولي · مونتاج
            </div>
          </div>
          <div style={{ display: 'flex', gap: 14 }}>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                style={{
                  flex: 1,
                  height: 190,
                  borderRadius: 16,
                  background: i === 1 ? 'linear-gradient(160deg,#c9a227 0%,#7a5c12 100%)' : 'linear-gradient(160deg,#2b2822 0%,#191712 100%)',
                  border: i === 1 ? '2px solid #f6e3a1' : '1px solid rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: i === 1 ? '#141008' : 'rgba(244,239,230,0.4)',
                  fontFamily: 'Tajawal, sans-serif',
                  fontSize: 40,
                }}
              >
                ▶
              </div>
            ))}
          </div>
          <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {bars.map((w, i) => (
              <div key={i} style={{ height: 12, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.07)', width: `${w * 100}%` }} />
            ))}
          </div>
          <div style={{ marginTop: 24, height: 16, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
            <div style={{ width: `${progress * 100}%`, height: '100%', background: `linear-gradient(90deg, ${GOLD}, #f6e3a1)` }} />
          </div>
          <div style={{ marginTop: 22, display: 'flex', justifyContent: 'flex-start' }}>
            <div
              dir="rtl"
              style={{
                padding: '14px 34px',
                borderRadius: 14,
                backgroundColor: ACCENT,
                fontFamily: 'Tajawal, sans-serif',
                fontWeight: 700,
                fontSize: 30,
                color: '#fff',
              }}
            >
              ابدأ المونتاج
            </div>
          </div>
        </div>
      </AbsoluteFill>
      <div style={{ position: 'absolute', top: 250, left: 70, right: 70 }}>
        <BoxedCaption text={caption} highlight={highlight} size={76} delay={8} color={BONE} />
      </div>
      <Grade />
    </AbsoluteFill>
  );
};
