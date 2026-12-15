import React from 'react';
import { useCurrentFrame, useVideoConfig, spring } from 'remotion';
import { SlideTheme } from './theme';

const useRise = (delay: number, config = {}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - delay, fps, config: { damping: 24, mass: 0.7, stiffness: 130, ...config } });
  return { opacity: s, transform: `translateY(${(1 - s) * 60}px) scale(${0.97 + 0.03 * s})` };
};

const CardShell: React.FC<{ t: SlideTheme; children: React.ReactNode; style?: React.CSSProperties; rise: React.CSSProperties }> = ({ t, children, style, rise }) => (
  <div
    style={{
      width: '100%',
      borderRadius: 26,
      backgroundColor: t.card,
      border: `1px solid ${t.cardLine}`,
      boxShadow: '0 40px 120px rgba(0,0,0,0.45)',
      overflow: 'hidden',
      ...rise,
      ...style,
    }}
  >
    {children}
  </div>
);

export const CodeCard: React.FC<{
  t: SlideTheme;
  filename: string;
  lines: { text: string; tone?: 'plain' | 'key' | 'str' | 'com' }[];
  delay?: number;
}> = ({ t, filename, lines, delay = 10 }) => {
  const rise = useRise(delay);
  const tone = (x?: string) => (x === 'key' ? t.accent : x === 'str' ? '#7ee2a8' : x === 'com' ? t.sub : t.ink);
  return (
    <CardShell t={t} rise={rise}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', backgroundColor: t.cardAlt, borderBottom: `1px solid ${t.cardLine}` }}>
        <div style={{ width: 11, height: 11, borderRadius: 99, backgroundColor: '#ff5f57' }} />
        <div style={{ width: 11, height: 11, borderRadius: 99, backgroundColor: '#febc2e' }} />
        <div style={{ width: 11, height: 11, borderRadius: 99, backgroundColor: '#28c840' }} />
        <div style={{ marginLeft: 14, fontFamily: t.mono, fontSize: 20, color: t.sub }}>{filename}</div>
      </div>
      <div style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {lines.map((l, i) => (
          <div key={i} style={{ fontFamily: t.mono, fontSize: 24, lineHeight: 1.45, color: tone(l.tone), whiteSpace: 'pre', direction: 'ltr', textAlign: 'left' }}>
            {l.text}
          </div>
        ))}
      </div>
    </CardShell>
  );
};

export const BrowserCard: React.FC<{
  t: SlideTheme;
  url: string;
  rows: { title: string; sub: string }[];
  delay?: number;
}> = ({ t, url, rows, delay = 10 }) => {
  const rise = useRise(delay);
  return (
    <CardShell t={t} rise={rise}>
      <div style={{ padding: '16px 20px', backgroundColor: t.cardAlt, borderBottom: `1px solid ${t.cardLine}`, display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ width: 10, height: 10, borderRadius: 99, backgroundColor: t.cardLine }} />
        <div style={{ flex: 1, padding: '8px 14px', borderRadius: 99, backgroundColor: t.chip, fontFamily: t.mono, fontSize: 18, color: t.sub, direction: 'ltr', textAlign: 'left' }}>
          {url}
        </div>
      </div>
      <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {rows.map((r, i) => (
          <div key={i} dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: 6, opacity: 0.95 }}>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 26, color: i === 0 ? t.accent : t.ink }}>{r.title}</div>
            <div style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 22, color: t.sub }}>{r.sub}</div>
          </div>
        ))}
      </div>
    </CardShell>
  );
};

export const CommentsCard: React.FC<{
  t: SlideTheme;
  comments: { name: string; text: string; initial: string; colour: string }[];
  delay?: number;
}> = ({ t, comments, delay = 10 }) => {
  const rise = useRise(delay);
  return (
    <CardShell t={t} rise={rise}>
      <div style={{ padding: '16px 22px', backgroundColor: t.cardAlt, borderBottom: `1px solid ${t.cardLine}`, fontFamily: 'Tajawal, sans-serif', fontSize: 24, color: t.sub }}>
        Comments
      </div>
      <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 20 }}>
        {comments.map((c, i) => (
          <div key={i} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', opacity: 1 - i * 0.12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 99, backgroundColor: c.colour, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 22, flex: 'none' }}>
              {c.initial}
            </div>
            <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 24, color: t.ink }}>{c.name}</div>
              <div style={{ fontFamily: 'Tajawal, sans-serif', fontSize: 23, lineHeight: 1.4, color: t.sub }}>{c.text}</div>
            </div>
          </div>
        ))}
      </div>
    </CardShell>
  );
};
