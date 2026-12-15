/**
 * The SSE answer: a reply that leaves as a stream, still guarded.
 *
 * Two ways out of the router. A JSON response goes through withoutForeignLinks, which runs
 * finalizeReply. A stream-requested answer went through this file instead, which enqueued the text
 * exactly as the model wrote it - so the app's own streaming client read a reply with the model's
 * warmth and none of the deterministic guards: an unasked introduction, an invented attribution, a
 * greeting answered with a brief. Telegram never showed it because the handler runs its own pass
 * before sending; the app has no handler behind it.
 *
 * This is the whole answer in hand before the first event is enqueued, so nothing has to be held
 * back here: the text is finalised first, then released. A token-by-token stream is a different
 * problem (the guard cannot un-send a chunk), and that one holds its opening before it releases
 * anything - see the refusal gate in index.ts.
 */
import { corsHeadersForRequest } from "../_shared/cors.ts";
import { formatSseDataEvent } from "./openai_compat_stream.ts";
import { finalizeReply, type ReplyContext } from "./reply_finalize.ts";

export function corsHeadersFor(req: Request): Record<string, string> {
  return corsHeadersForRequest(req, Deno.env.get("WEB_CORS_ORIGIN") ?? "");
}

function taskEvent(task: string, status: "pending" | "running" | "completed" | "failed") {
  return formatSseDataEvent({ task, status });
}

/**
 * Deterministic responses (feature activation, semantic cache hits) reuse the same SSE contract as
 * model output so the client needs no special path - and the same exit, so a streamed answer is the
 * same answer a JSON client gets.
 */
export function sseTextResponse(
  text: string,
  info: Record<string, unknown> = {},
  req?: Request,
  taskUpdates: Array<{ task: string; status: "pending" | "running" | "completed" | "failed" }> = [],
  ctx: ReplyContext = {},
): Response {
  const finalText = finalizeReply(text, ctx);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const update of taskUpdates) controller.enqueue(encoder.encode(taskEvent(update.task, update.status)));
      controller.enqueue(encoder.encode(formatSseDataEvent({ chunk: finalText, done: false, ...info })));
      controller.enqueue(encoder.encode(formatSseDataEvent({ done: true, ...info })));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeadersFor(req ?? new Request("https://localhost")),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    },
  });
}
