// Runs one montage render in a throw-away Daytona sandbox (snapshot suly-montage-v1: ffmpeg + Pillow/raqm + Tajawal).
// Plain TypeScript with the SDK class injected, so the same code runs in an Edge Function (npm:@daytonaio/sdk)
// and in Node (tests). The sandbox is always deleted by id, also when the render fails.
// Tier 1 sandboxes have no internet, so every input is uploaded and the result is downloaded.

import { Buffer } from 'node:buffer';

export const SNAPSHOT = 'suly-montage-v1';

export type TimelineItem = { type: 'video' | 'image'; file: string; seconds: number };
export type MontageSpec = {
  title?: string;
  timeline: TimelineItem[];
  audio?: string | null;
  transition?: string;
  transition_seconds?: number;
};

export type RenderResult = {
  mp4: Uint8Array;
  seconds: number;
  sandboxId: string;
  timings: { createMs: number; uploadMs: number; renderMs: number; downloadMs: number; deleteMs: number; totalMs: number };
};

// deno-lint-ignore no-explicit-any
export async function renderMontage(Daytona: any, o: { apiKey: string; files: Record<string, Uint8Array>; spec: MontageSpec; renderPy: string; apiUrl?: string }): Promise<RenderResult> {
  const t0 = Date.now();
  const d = new Daytona({ apiKey: o.apiKey, ...(o.apiUrl ? { apiUrl: o.apiUrl } : {}) });
  // deno-lint-ignore no-explicit-any
  let sb: any = null;
  const tm = { createMs: 0, uploadMs: 0, renderMs: 0, downloadMs: 0, deleteMs: 0, totalMs: 0 };
  try {
    // autoStopInterval is a safety net: a sandbox leaked by a crashed worker stops itself after 5 idle minutes and is deleted on stop.
    sb = await d.create({ snapshot: SNAPSHOT, autoStopInterval: 5, autoDeleteInterval: 0 }, { timeout: 120 });
    tm.createMs = Date.now() - t0;
    const t1 = Date.now();
    const uploads = [
      ...Object.entries(o.files).map(([name, data]) => ({ source: Buffer.from(data), destination: `/work/${name.replace(/[^A-Za-z0-9._-]/g, '_')}` })),
      { source: Buffer.from(JSON.stringify(o.spec)), destination: '/work/spec.json' },
      { source: Buffer.from(o.renderPy), destination: '/work/render.py' },
    ];
    await sb.fs.uploadFiles(uploads);
    tm.uploadMs = Date.now() - t1;
    const t2 = Date.now();
    const r = await sb.process.executeCommand('python3 /work/render.py', '/work', undefined, 600);
    tm.renderMs = Date.now() - t2;
    if (r.exitCode !== 0) throw new Error('render_failed: ' + String(r.result ?? '').slice(-300));
    const info = JSON.parse(String(r.result).trim().split('\n').pop() ?? '{}');
    const t3 = Date.now();
    const buf: Uint8Array = await sb.fs.downloadFile('/work/out.mp4');
    tm.downloadMs = Date.now() - t3;
    return { mp4: buf, seconds: Number(info.seconds ?? 0), sandboxId: sb.id, timings: tm as RenderResult['timings'] };
  } finally {
    if (sb) {
      const t4 = Date.now();
      try {
        await d.delete(sb, 60);
      } catch (e) {
        console.error('montage: sandbox delete failed', sb.id, e instanceof Error ? e.message : e);
      }
      tm.deleteMs = Date.now() - t4;
    }
    tm.totalMs = Date.now() - t0;
  }
}
