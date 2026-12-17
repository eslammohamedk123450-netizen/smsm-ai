// The client for `functions/v1/document-render`.
//
// The PDF writer needs pdf-lib and fontkit, and those two packages plus their transitive tree are
// 43 MB on disk. ai-router imported the writer directly, so every deploy carried those 43 MB in the
// body whether the turn built a PDF or not - and the vendor's first publish attempt started
// returning 500 on the size. The writers live in document-render; this module is how the router
// reaches them.
//
// Every call here has a deadline and a named failure. A render that fails must reach the person as
// one sentence in the turn, never as a turn that hangs: the HTTP hop is a new way to fail that did
// not exist when the call was in-process.

export type RenderFailure = "not_configured" | "unreachable" | "timeout" | "refused" | "failed";

export class RenderError extends Error {
  constructor(readonly reason: RenderFailure, readonly status = 0, message = "") {
    super(message || reason);
  }
}

const RENDER_TIMEOUT_MS = 20_000;

function base(): string {
  return String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
}

function serviceKey(): string {
  return String(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
}

export interface RenderDeps {
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

async function callRender(
  body: Record<string, unknown>,
  deps: RenderDeps = {},
): Promise<{ bytes: Uint8Array | null; json: Record<string, unknown> | null }> {
  // Production needs its own address and the service key. A caller that brings its own fetch - the
  // tests that serve the real writer in-process - is not reaching the network and does not.
  const injected = deps.fetch;
  if (!injected && (!base() || !serviceKey())) throw new RenderError("not_configured");
  const url = base() || "http://document-render.invalid";
  const key = serviceKey();
  const doFetch = injected ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${url}/functions/v1/document-render`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(deps.timeoutMs ?? RENDER_TIMEOUT_MS),
    });
  } catch (error) {
    const name = (error as Error)?.name ?? "";
    throw new RenderError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable");
  }
  if (response.status === 403) throw new RenderError("refused", 403);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new RenderError("failed", response.status, detail.slice(0, 200));
  }
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const json = await response.json().catch(() => null) as Record<string, unknown> | null;
    return { bytes: null, json };
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), json: null };
}

/** Build a PDF from text. Throws RenderError on any failure. */
export async function renderPdf(
  title: string,
  content: string,
  options: { toc?: boolean } = {},
  deps: RenderDeps = {},
): Promise<Uint8Array> {
  const { bytes } = await callRender(
    { format: "pdf", title, content, toc: options.toc === true },
    deps,
  );
  if (!bytes || bytes.length === 0) throw new RenderError("failed", 0, "empty_pdf");
  return bytes;
}

/** Merge, rotate or read metadata. Returns bytes for merge/rotate and a record for metadata. */
export async function renderPdfEdit(
  body: Record<string, unknown>,
  deps: RenderDeps = {},
): Promise<{ bytes: Uint8Array | null; json: Record<string, unknown> | null }> {
  return await callRender({ ...body, action: body.action }, deps);
}

/** The sentence a person reads when the renderer could not be reached or refused the work. */
export function renderFailureText(reason: RenderFailure): string {
  // No retry advice: a failure is said once with its cause, and the door strips "جرّب تاني" anyway.
  if (reason === "timeout") return "الملف خد وقت أطول من المسموح، فماتعملش.";
  if (reason === "unreachable") return "خدمة الملفات مش موجودة دلوقتي، فمفيش ملف اتعمل.";
  if (reason === "refused" || reason === "not_configured") return "خدمة الملفات مش متاحة، فمفيش ملف اتعمل.";
  return "تعذّر بناء الملف.";
}
