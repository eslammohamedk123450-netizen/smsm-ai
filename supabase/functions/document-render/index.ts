// supabase/functions/document-render/index.ts
//
// The writers live here and nowhere else. They pull pdf-lib and fontkit, which is why the Telegram
// webhook could not deploy once it imported them: site-chat took the same tree first try and the
// webhook returned 500 on every attempt, so the capability existed in the app chat and not in the one
// he uses. One function that renders, and a tool that calls it over HTTP, keeps the weight in one
// place and lets both channels offer the same formats.
//
// Service-role only: the caller is our own function, the body is text the turn already produced, and
// nothing here reads or writes an account. It renders bytes and returns them.
import { buildPdf, DEFAULT_FORMAT } from "../ai-router/skills/studio/documents/pdf.ts";
import { buildDocx } from "../ai-router/skills/studio/documents/docx.ts";
import { mergePdfs, readPdfMetadata, rotatePdf } from "../ai-router/skills/lib/pdf_edit.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function text(value: unknown): string {
  return String(value ?? "");
}

function octets(bytes: Uint8Array): Response {
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: { ...CORS, "Content-Type": "application/octet-stream" },
  });
}

function fromBase64(value: string): Uint8Array {
  if (!value) return new Uint8Array();
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return new Uint8Array();
  }
}

export async function handleRenderRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return new Response("method_not_allowed", { status: 405, headers: CORS });
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const auth = req.headers.get("Authorization") ?? "";
  if (!key || auth !== `Bearer ${key}`) return new Response("forbidden", { status: 403, headers: CORS });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return new Response("bad_body", { status: 400, headers: CORS });

  // Editing an existing file. The router used to do this in-process, which is what kept pdf-lib in
  // its deploy body; the operations live here with the writer, and the file travels inline.
  const action = text(body.action);
  if (action) {
    try {
      if (action === "merge") {
        const sources = Array.isArray(body.sources) ? body.sources.map((item) => fromBase64(text(item))) : [];
        if (sources.length < 2) return new Response("need_two_sources", { status: 400, headers: CORS });
        return octets(await mergePdfs(sources));
      }
      if (action === "rotate") {
        const source = fromBase64(text(body.source));
        if (source.length === 0) return new Response("empty_source", { status: 400, headers: CORS });
        const degrees = Number(body.degrees ?? 90);
        return octets(await rotatePdf(source, Number.isFinite(degrees) ? degrees : 90));
      }
      if (action === "metadata") {
        const source = fromBase64(text(body.source));
        if (source.length === 0) return new Response("empty_source", { status: 400, headers: CORS });
        const info = await readPdfMetadata(source);
        return new Response(JSON.stringify(info), {
          status: 200,
          headers: { ...CORS, "Content-Type": "application/json" },
        });
      }
      return new Response(`unsupported_${action}`.slice(0, 60), { status: 400, headers: CORS });
    } catch (error) {
      return new Response(`edit_failed: ${(error as Error).message}`.slice(0, 200), { status: 500, headers: CORS });
    }
  }

  const format = text(body.format) || "pdf";
  const title = text(body.title);
  const content = text(body.content);
  if (!content.trim()) return new Response("empty_content", { status: 400, headers: CORS });
  try {
    let bytes: Uint8Array;
    if (format === "docx") bytes = buildDocx(title, content);
    else if (format === "pdf") {
      bytes = await buildPdf(title, content, DEFAULT_FORMAT, { toc: body.toc === true });
    }
    else return new Response(`unsupported_${format}`, { status: 400, headers: CORS });
    return new Response(bytes as unknown as BodyInit, {
      status: 200,
      headers: { ...CORS, "Content-Type": "application/octet-stream" },
    });
  } catch (error) {
    return new Response(`render_failed: ${(error as Error).message}`.slice(0, 200), { status: 500, headers: CORS });
  }
}

// Served in production; imported in-process by the skill gate, which measures the real renderer
// rather than a stub that returns bytes.
if (import.meta.main) Deno.serve(handleRenderRequest);
