import React from 'react';
import { AbsoluteFill } from 'remotion';

const rows = ['حركة', 'كل حاجة في وقتها', 'توقيت', 'طبقات', 'قص', 'حركة حقيقية', 'سولي ستوديو', 'مونتاج بحركة', 'شوف الفرق'];
export const TestAr: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: '#0a0a0c', justifyContent: 'center', alignItems: 'center', gap: 10 }}>
    {rows.map((t, i) => (
      <div key={i} dir="rtl" style={{ fontFamily: 'Tajawal, sans-serif', fontWeight: 700, fontSize: 130, color: '#f6f2e9', lineHeight: 1.25 }}>
        {t}
      </div>
    ))}
  </AbsoluteFill>
);
