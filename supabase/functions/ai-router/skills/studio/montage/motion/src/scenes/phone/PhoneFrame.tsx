import React from 'react';
import { Theme } from './theme';

/** Phone mockup: thick bezel, real drop shadow, soft screen glow. Accepts any screen node. */
export const PhoneFrame: React.FC<{ t: Theme; width: number; children: React.ReactNode; glow?: boolean }> = ({ t, width, children, glow = true }) => {
  const height = width * 2.03;
  const bezel = Math.round(width * 0.045);
  return (
    <div style={{ position: 'relative', width, height }}>
      {glow ? (
        <div
          style={{
            position: 'absolute',
            inset: -width * 0.35,
            borderRadius: '50%',
            background: `radial-gradient(circle, ${t.bgGlow} 0%, rgba(0,0,0,0) 68%)`,
          }}
        />
      ) : null}
      <div
        style={{
          position: 'relative',
          width,
          height,
          borderRadius: width * 0.115,
          backgroundColor: t.card,
          border: `${bezel}px solid ${t.phoneShell}`,
          boxShadow: '0 44px 110px rgba(10,14,24,0.35), 0 8px 24px rgba(10,14,24,0.22)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -bezel + 6,
            left: '50%',
            transform: 'translateX(-50%)',
            width: width * 0.26,
            height: Math.max(10, width * 0.03),
            borderRadius: 99,
            backgroundColor: t.phoneShell,
            zIndex: 3,
          }}
        />
        <div style={{ position: 'absolute', inset: 0, backgroundColor: t.phoneScreen, overflow: 'hidden' }}>
          {children}
        </div>
      </div>
    </div>
  );
};
