import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { SlideTheme } from './theme';
import { Headline, AccentStyle } from './Headline';

/** Constant ground, one headline, one card. The layout carries the frame; nothing else moves. */
export const SlideFrame: React.FC<{
  t: SlideTheme;
  badge?: string;
  lines: string[];
  accent?: string;
  accentStyle?: AccentStyle;
  size?: number;
  action?: string;
  children?: React.ReactNode;
}> = ({ t, badge, lines, accent, accentStyle, size = 104, action, children }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const drift = 1 + 0.012 * (frame / Math.max(1, durationInFrames - 1));

  return (
    <AbsoluteFill style={{ backgroundColor: t.bg }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 26%, ${t.glow} 0%, rgba(0,0,0,0) 62%)`, transform: `scale(${drift})` }} />
      <div style={{ position: 'absolute', top: 120, left: 60, right: 60, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 26 }}>
        {badge ? (
          <div
            dir="rtl"
            style={{
              padding: '10px 26px',
              borderRadius: 999,
              backgroundColor: t.chip,
              border: `1px solid ${t.cardLine}`,
              fontFamily: 'Tajawal, sans-serif',
              fontSize: 28,
              color: t.sub,
            }}
          >
            {badge}
          </div>
        ) : null}
        <Headline t={t} lines={lines} accent={accent} accentStyle={accentStyle} size={size} />
      </div>
      <div style={{ position: 'absolute', top: 620, left: 90, right: 90 }}>{children}</div>
      {action ? (
        <div
          dir="rtl"
          style={{
            position: 'absolute',
            bottom: 90,
            right: 70,
            padding: '18px 40px',
            borderRadius: 999,
            backgroundColor: t.accent,
            color: t.accentInk,
            fontFamily: 'Tajawal, sans-serif',
            fontWeight: 700,
            fontSize: 34,
          }}
        >
          {action}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
