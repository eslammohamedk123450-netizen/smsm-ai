import React from 'react';
import { AbsoluteFill } from 'remotion';
import { Words, BoxedCaption, FontStyle } from './lib/motion';

export const RtlTest: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: '#111', padding: 40, gap: 30 }}>
    <FontStyle />
    <div style={{ color: '#888', fontFamily: 'monospace', fontSize: 22 }}>A: Words</div>
    <Words text="أ ب ج" size={90} delay={0} stagger={0} color="#fff" />
    <div style={{ color: '#888', fontFamily: 'monospace', fontSize: 22 }}>B: BoxedCaption</div>
    <BoxedCaption text="أ ب ج" highlight="ب" size={90} delay={0} />
    <div style={{ color: '#888', fontFamily: 'monospace', fontSize: 22 }}>C: control plain dir=rtl</div>
    <div dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 90, color: '#fff' }}>أ ب ج</div>
  </AbsoluteFill>
);
