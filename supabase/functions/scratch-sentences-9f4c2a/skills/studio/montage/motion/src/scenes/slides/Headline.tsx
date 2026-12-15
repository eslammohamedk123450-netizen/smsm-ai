import React from 'react';
import { useCurrentFrame, useVideoConfig, spring } from 'remotion';
import { SlideTheme } from './theme';

export type AccentStyle = 'color' | 'pill' | 'underline';

/**
 * One headline, one accent phrase, optional inline emoji.
 * Words rise through a mask in order; the accent is drawn on the same spring as its word.
 */
export const Headline: React.FC<{
  t: SlideTheme;
  lines: string[];
  accent?: string;
  accentStyle?: AccentStyle;
  size?: number;
  delay?: number;
  stagger?: number;
}> = ({ t, lines, accent, accentStyle = 'color', size = 104, delay = 2, stagger = 2 }) => {
  let index = 0;
  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: size * 0.14 }}>
      {lines.map((line, li) => (
        <div key={li} style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: size * 0.18 }}>
          {line.split(' ').filter(Boolean).map((word, wi) => {
            const d = delay + index++ * stagger;
            return (
              <Word key={wi} t={t} word={word} delay={d} size={size} accent={accent} accentStyle={accentStyle} />
            );
          })}
        </div>
      ))}
    </div>
  );
};

const Word: React.FC<{
  t: SlideTheme;
  word: string;
  delay: number;
  size: number;
  accent?: string;
  accentStyle: AccentStyle;
}> = ({ t, word, delay, size, accent, accentStyle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const rise = spring({ frame: frame - delay, fps, config: { damping: 26, mass: 0.5, stiffness: 160 } });
  const drawn = Math.max(0, Math.min(1, (frame - delay - 1) / 4));
  const isAccent = !!accent && word === accent;

  return (
    <span style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: size * 0.1 }}>
      <span
        style={{
          display: 'inline-block',
          transform: `translateY(${(1 - rise) * 105}%)`,
          fontFamily: 'Tajawal, sans-serif',
          fontWeight: 700,
          fontSize: size,
          lineHeight: 1.15,
          color: isAccent && accentStyle === 'pill' ? t.accentInk : isAccent ? t.accent : t.ink,
          position: 'relative',
          padding: isAccent && accentStyle === 'pill' ? `0 ${size * 0.16}px` : undefined,
          borderRadius: isAccent && accentStyle === 'pill' ? size * 0.18 : undefined,
          backgroundColor: isAccent && accentStyle === 'pill' ? t.accent : undefined,
        }}
      >
        {isAccent && accentStyle === 'pill' ? (
          <span
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: size * 0.18,
              backgroundColor: t.accent,
              transform: `scaleX(${drawn})`,
              transformOrigin: 'right center',
              zIndex: -1,
            }}
          />
        ) : null}
        {word}
        {isAccent && accentStyle === 'underline' ? (
          <span
            style={{
              position: 'absolute',
              bottom: size * 0.06,
              right: 0,
              height: Math.max(5, size * 0.055),
              width: `${drawn * 100}%`,
              backgroundColor: t.accent,
              borderRadius: 99,
            }}
          />
        ) : null}
      </span>
    </span>
  );
};
