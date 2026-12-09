// Second render mode for montage-worker: a designed motion-graphics timeline instead of
// ffmpeg cutting. Same sandbox contract as daytona_render.ts — create, upload, run, download,
// always delete by id — but the work inside the sandbox is a Remotion render of the
// parameterised MotionTemplate composition.
//
// The snapshot is baked (node_modules + chromium pre-installed at /work/motion) so a render
// pays no dependency download. Plain TypeScript with the SDK class injected, so it runs both
// in the Edge Function and in Node tests.

import { Buffer } from 'node:buffer';
import type { RenderResult } from './daytona_render.ts';

export const MOTION_SNAPSHOT = 'suly-montage-motion-v1';
export const MOTION_PROJECT_DIR = '/work/motion';

/** Everything a customer render can change. Brand and contact are the two swap fields. */
export type MotionSpec = {
  mode: 'motion';
  /** Composition id inside the project. Defaults to the shipped template. */
  template?: string;
  /** Design parameters handed straight to the composition's props. */
  props: Record<string, unknown>;
  /** File names (keys of `files`) that props.images refers to, in card order. */
  images?: string[];
  /** Output shape. Defaults to the vertical 12s 1080x1920 piece. */
  width?: number;
  height?: number;
  fps?: number;
  seconds?: number;
};

const sh = (s: string) => s.replace(/[^A-Za-z0-9._/-]/g, '_');

export async function renderMotion(
  // deno-lint-ignore no-explicit-any
  Daytona: any,
  o: { apiKey: string; files: Record<string, Uint8Array>; spec: MotionSpec; apiUrl?: string },
): Promise<RenderResult> {
  const t0 = Date.now();
  const d = new Daytona({ apiKey: o.apiKey, ...(o.apiUrl ? { apiUrl: o.apiUrl } : {}) });
  // deno-lint-ignore no-explicit-any
  let sb: any = null;
  const tm = { createMs: 0, uploadMs: 0, renderMs: 0, downloadMs: 0, deleteMs: 0, totalMs: 0 };
  const template = o.spec.template || 'MotionTemplate';
  const seconds = Number(o.spec.seconds ?? 12);
  try {
    // The sandbox shape is fixed by the snapshot itself (4 vCPU / 8 GiB); Daytona refuses to
    // override resources when a snapshot is named, and a snapshot built without them comes up
    // small enough that the same render takes 13 minutes instead of about one.
    sb = await d.create({ snapshot: MOTION_SNAPSHOT, autoStopInterval: 5, autoDeleteInterval: 0 }, { timeout: 180 });
    tm.createMs = Date.now() - t0;

    const t1 = Date.now();
    // Customer images land in the project's public folder so staticFile() can reach them.
    const uploads = Object.entries(o.files).map(([name, data]) => ({
      source: Buffer.from(data),
      destination: `${MOTION_PROJECT_DIR}/public/uploads/${sh(name)}`,
    }));
    uploads.push({ source: Buffer.from(JSON.stringify(o.spec.props)), destination: '/work/props.json' });
    await sb.fs.uploadFiles(uploads);
    tm.uploadMs = Date.now() - t1;

    const t2 = Date.now();
    const flags = [
      `--props=/work/props.json`,
      '--concurrency=4',
      '--browser-executable=/usr/bin/chromium',
      '--gl=swangle',
      '--log=error',
    ];
    if (o.spec.width && o.spec.height) flags.push(`--width=${o.spec.width}`, `--height=${o.spec.height}`);
    if (o.spec.fps) flags.push(`--fps=${o.spec.fps}`);
    // The sandbox resolves localhost to IPv6 only, which breaks Remotion's frame extraction.
    // Fix it inside the command so the snapshot does not have to carry it.
    const hosts = `(grep -q '127.0.0.1 localhost' /etc/hosts || echo '127.0.0.1 localhost' >> /etc/hosts)`;
    const cmd = `${hosts} && cd ${MOTION_PROJECT_DIR} && npx remotion render src/index.ts ${template} out/motion.mp4 ${flags.join(' ')}`;
    const r = await sb.process.executeCommand(cmd, MOTION_PROJECT_DIR, undefined, 900);
    tm.renderMs = Date.now() - t2;
    if (r.exitCode !== 0) throw new Error('render_failed: ' + String(r.result ?? '').slice(-300));

    const t3 = Date.now();
    const buf: Uint8Array = await sb.fs.downloadFile(`${MOTION_PROJECT_DIR}/out/motion.mp4`);
    tm.downloadMs = Date.now() - t3;
    return { mp4: buf, seconds, sandboxId: sb.id, timings: tm as RenderResult['timings'] };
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
