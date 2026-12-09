import React from 'react';
import { Theme } from './theme';

const Row: React.FC<{ t: Theme; w?: string }> = ({ t, w = '100%' }) => (
  <div style={{ height: 10, width: w, borderRadius: 99, backgroundColor: t.cardLine }} />
);

export const ScreenList: React.FC<{ t: Theme }> = ({ t }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '34px 26px' }} dir="rtl">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 30, color: t.ink }}>المذاكرة</div>
      <div style={{ width: 42, height: 42, borderRadius: 99, backgroundColor: t.chipBg }} />
    </div>
    {[0, 1, 2].map((i) => (
      <div key={i} style={{ padding: 18, borderRadius: 20, backgroundColor: t.card, border: `1px solid ${t.cardLine}`, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Row t={t} w="55%" />
          <div style={{ width: 26, height: 26, borderRadius: 8, backgroundColor: t.chipBg }} />
        </div>
        <Row t={t} w="85%" />
        <Row t={t} w="40%" />
      </div>
    ))}
  </div>
);

export const ScreenDetail: React.FC<{ t: Theme }> = ({ t }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '34px 26px', height: '100%' }} dir="rtl">
    <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 26, color: t.ink }}>اختيار مراجعة التمثيل الضوئي</div>
    {[0.95, 0.7, 0.88, 0.5].map((w, i) => (
      <Row key={i} t={t} w={`${w * 100}%`} />
    ))}
    <div style={{ marginTop: 12, padding: 16, borderRadius: 16, backgroundColor: t.chipBg, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Row t={t} w="80%" />
      <Row t={t} w="60%" />
    </div>
    <div style={{ marginTop: 'auto', padding: 16, borderRadius: 16, backgroundColor: t.accent, color: '#fff', fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 22, textAlign: 'center' }}>
      ابدأ المراجعة
    </div>
  </div>
);

export const ScreenChart: React.FC<{ t: Theme }> = ({ t }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '34px 26px' }} dir="rtl">
    <div style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 30, color: t.ink }}>تقدّمك</div>
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 190, marginTop: 10 }}>
      {[0.4, 0.65, 0.5, 0.85, 0.7, 1].map((h, i) => (
        <div key={i} style={{ flex: 1, height: `${h * 100}%`, borderRadius: 10, backgroundColor: i === 5 ? t.accent : t.chipBg }} />
      ))}
    </div>
    <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
      {[0, 1, 2].map((i) => (
        <div key={i} style={{ flex: 1, padding: 14, borderRadius: 14, backgroundColor: t.card, border: `1px solid ${t.cardLine}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Row t={t} w="70%" />
          <Row t={t} w="45%" />
        </div>
      ))}
    </div>
  </div>
);
