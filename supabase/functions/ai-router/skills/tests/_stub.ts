// Shared stubs for the skill tests: a model that records what it was asked, and an uploader that
// keeps the bytes instead of storing them. No Supabase, no network, no keys.
import type { SkillContext } from "../types.ts";

export interface Capture {
  calls: number;
  systems: string[];
  users: string[];
  uploads: Array<{ filename: string; mime: string; bytes: Uint8Array }>;
}

export function stubCtx(
  reply: string | ((call: { system: string; user: string; index: number }) => string) = "نص من الموديل",
): { ctx: SkillContext; capture: Capture } {
  const capture: Capture = { calls: 0, systems: [], users: [], uploads: [] };
  const ctx: SkillContext = {
    supabase: {} as never,
    userId: "00000000-0000-0000-0000-000000000001",
    llm: async (options) => {
      const system = options.messages.find((message) => message.role === "system")?.content ?? "";
      const user = options.messages.filter((message) => message.role === "user").map((message) => message.content).join("\n");
      capture.systems.push(system);
      capture.users.push(user);
      const index = capture.calls;
      capture.calls += 1;
      return typeof reply === "function" ? reply({ system, user, index }) : reply;
    },
    upload: async ({ bytes, filename, mime }) => {
      capture.uploads.push({ filename, mime, bytes });
      return { url: `https://example.invalid/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
    },
    log: () => undefined,
    now: () => new Date("2026-12-09T10:00:00Z"),
  };
  return { ctx, capture };
}

/**
 * A stand-in for functions/v1/document-render that runs the real writer in-process.
 *
 * The router no longer builds PDFs itself - pdf-lib and fontkit are 43 MB of deploy body and they
 * live in document-render now - so a test that wants real bytes serves the real writer here, over
 * the same HTTP contract the router uses in production. The assertions stay about a real file, not
 * about a stub that returns four bytes.
 */
export function renderFetch(): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  const octets = (bytes: Uint8Array) =>
    new Response(bytes as unknown as BodyInit, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
  const decode = (value: string) => {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  };
  return async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const { buildPdf, DEFAULT_FORMAT } = await import("../studio/documents/pdf.ts");
    const { mergePdfs, readPdfMetadata, rotatePdf } = await import("../lib/pdf_edit.ts");
    if (body.action === "merge") return octets(await mergePdfs((body.sources ?? []).map(decode)));
    if (body.action === "rotate") return octets(await rotatePdf(decode(body.source), Number(body.degrees ?? 90)));
    if (body.action === "metadata") {
      return new Response(JSON.stringify(await readPdfMetadata(decode(body.source))), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return octets(await buildPdf(String(body.title ?? ""), String(body.content ?? ""), DEFAULT_FORMAT, { toc: body.toc === true }));
  };
}

/** Office files are zips: a part name in the archive is proof the builder wrote that part. */
export function zipHas(bytes: Uint8Array, needle: string): boolean {
  return new TextDecoder("latin1").decode(bytes).includes(needle);
}

export function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/**
 * Reads one entry out of an Office file (they are zip archives) so a test can assert on what the
 * document actually says, not only that a part exists. Content is deflated, part names are stored.
 */
export async function unzipEntry(bytes: Uint8Array, name: string): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const target = new TextEncoder().encode(name);
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameBytes = bytes.subarray(offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    const matches = nameBytes.length === target.length && nameBytes.every((byte, index) => byte === target[index]);
    if (matches) {
      const data = bytes.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) throw new Error(`zip entry ${name} uses compression method ${method}`);
      const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    if (compressedSize === 0) throw new Error(`zip entry ${name} has no stored size`);
    offset = dataStart + compressedSize;
  }
  throw new Error(`zip has no entry ${name}`);
}

/** Every part name in a zip archive (Office files), in the order it is stored. */
export function zipNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  const names: string[] = [];
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    names.push(new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength)));
    offset = offset + 30 + nameLength + extraLength + compressedSize;
  }
  return names;
}
