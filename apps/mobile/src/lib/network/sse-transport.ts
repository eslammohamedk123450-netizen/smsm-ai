import { supabase } from "../supabase/client";
import { GENERIC_FAILURE_SENTENCE, failureSentenceFor } from "../errors/failure-sentences";
import { reportClientFailure, type ClientFailureCode } from "../errors/report-client-failure";
import { env } from "../../config/env";
import { SseParser, type RouterSseEvent } from "./sse-parser";
import { Utf8Decoder } from "./utf8-decoder";

export interface StreamCallbacks {
  onChunk(text: string): void;
  onModelInfo?(identifier: string): void;
  /** The closing event carries the server's own result payload (agent status, approval preview). */
  onDone(info?: Record<string, unknown>): void;
  onTaskUpdate?(task: { task: string; status: "pending" | "running" | "completed" | "failed" }): void;
}

export interface ChatRequestBody {
  conversation_id: string;
  user_message_id?: string;
  media_asset_ids?: string[];
  request_id: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  routing_mode: "auto" | "manual";
  model_profile_key?: "auto" | "lite" | "pro" | "max" | "x";
  model_id?: number;
  execution_mode: "auto" | "chat" | "agent";
  stream: true;
  connector_approval_request_id?: string;
  connector_approval_original_text?: string;
  /** The exact fields the card showed. The server executes these, not a fresh composition. */
  connector_approval_payload?: Record<string, unknown>;
  /** The object the card named, and the user's second yes naming that same object. Destructive actions only. */
  connector_approval_object?: string;
  connector_confirm_object?: string;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The reply carried no code: it came from the gateway or the session, not from our router. */
function noCodeFailure(status: number): Error {
  if (status === 401 || status === 403) return new Error("انتهت الجلسة أو لا تملك صلاحية استخدام خدمة الدردشة. سجّل الدخول مجددًا.");
  return new Error(GENERIC_FAILURE_SENTENCE);
}

async function publicResponseError(response: Response): Promise<Error> {
  const payload = await response.clone().json().catch(() => null) as { code?: unknown } | null;
  const code = typeof payload?.code === "string" ? payload.code.trim() : "";
  // The code decides the sentence. The server's own error text is never shown: it can be English, it
  // can be written for a developer, and an unmapped code still reads Arabic.
  if (!code) return noCodeFailure(response.status);
  return new Error(failureSentenceFor(code));
}

function dispatch(event: RouterSseEvent, callbacks: StreamCallbacks): boolean {
  if (event.type === "model") { callbacks.onModelInfo?.(event.identifier); return false; }
  if (event.type === "chunk") {
    if (event.modelIdentifier) callbacks.onModelInfo?.(event.modelIdentifier);
    if (event.text) callbacks.onChunk(event.text);
    return false;
  }
  if (event.type === "error") throw new Error(failureSentenceFor(event.code));
  if (event.type === "task") { callbacks.onTaskUpdate?.({ task: event.task, status: event.status }); return false; }
  if (event.modelIdentifier) callbacks.onModelInfo?.(event.modelIdentifier);
  callbacks.onDone(event.info);
  return true;
}

export async function streamChat(
  fetchImpl: FetchLike,
  body: ChatRequestBody,
  signal: AbortSignal,
  callbacks: StreamCallbacks,
): Promise<void> {
  if (!env.isConfigured) throw new Error("إعدادات الاتصال بالسيرفر غير مكتملة.");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("سجّل الدخول مجددًا قبل إرسال رسالة.");

  // The cause is reported from the same place the sentence is shown, once per turn: a retry that
  // reports twice would count one failure as two, and a report is not worth a duplicate row.
  let reported = false;
  const report = (code: ClientFailureCode) => {
    if (reported) return;
    reported = true;
    reportClientFailure({ code, surface: "chat", requestId: body.request_id });
  };

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timedOut = false;
  const setIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 90_000);
  };

  try {
    const responsePromise = fetchImpl(`${env.edgeFunctionBaseUrl}/ai-router`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        apikey: env.supabaseAnonKey,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
      connectTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error(GENERIC_FAILURE_SENTENCE));
      }, 90_000);
    });
    const response = await Promise.race([responsePromise, timeoutPromise]);
    if (connectTimer) clearTimeout(connectTimer);
    if (!response.ok) {
      const failure = await publicResponseError(response);
      // Only the sentence is a reportable failure: a session line or a refusal keeps its own words
      // and is not an error, so it is not reported.
      if (failure.message === GENERIC_FAILURE_SENTENCE) report(response.status >= 500 ? "http_5xx" : "unknown_code");
      throw failure;
    }
    if (!response.body?.getReader) throw new Error("هذا النظام لا يوفر قارئ بث مناسبًا. استخدم نسخة تطوير native مدعومة.");

    reader = response.body.getReader();
    const decoder = new Utf8Decoder();
    const parser = new SseParser();
    let receivedDone = false;
    setIdleTimer();

    while (!receivedDone) {
      const result = await reader.read();
      if (result.done) {
        const tail = decoder.finish();
        for (const event of parser.push(tail).concat(parser.finish())) {
          receivedDone = dispatch(event, callbacks) || receivedDone;
        }
        break;
      }
      setIdleTimer();
      const decoded = decoder.decode(result.value);
      for (const event of parser.push(decoded)) {
        receivedDone = dispatch(event, callbacks) || receivedDone;
      }
    }
    // A stream that stops before its closing event failed inside the turn: same sentence as any other.
    if (!receivedDone) {
      report("broken_reply");
      throw new Error(GENERIC_FAILURE_SENTENCE);
    }
  } catch (error) {
    if (signal.aborted) {
      const cancelled = new Error("أُلغي الطلب.");
      cancelled.name = "AbortError";
      throw cancelled;
    }
    if (timedOut) {
      report("timeout");
      throw new Error(GENERIC_FAILURE_SENTENCE);
    }
    if (error instanceof Error) {
      if (error.message === GENERIC_FAILURE_SENTENCE) report("unknown_code");
      throw error;
    }
    report("unknown_code");
    throw new Error(GENERIC_FAILURE_SENTENCE);
  } finally {
    signal.removeEventListener("abort", abort);
    if (idleTimer) clearTimeout(idleTimer);
    if (connectTimer) clearTimeout(connectTimer);
    if (reader) await reader.cancel().catch(() => undefined);
  }
}
