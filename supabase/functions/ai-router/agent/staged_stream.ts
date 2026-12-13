// supabase/functions/ai-router/agent/staged_stream.ts
//
// What the person sees while a staged turn works, and why the turn has to be opened before it runs.
//
// The staged loop answers once, at the end. The router waited for the whole turn and then sent one
// text event, so a turn that used the wall clock's 45 seconds showed nothing at all for 45 seconds and
// then the answer arrived whole. That is the defect he hit at 02:45 on a real turn.
//
// A stream opened after the work is done cannot show anything during the work, so the turn runs
// inside the stream: the response opens immediately with one plain line saying the work has started,
// the turn runs, and the answer and the closing event follow. The line is Egyptian, names no stage, no
// tool and no model, and is the same line every time.

import { formatSseDataEvent } from "../openai_compat_stream.ts";
import { corsHeadersForRequest } from "../../_shared/cors.ts";
import { failureSentenceFor } from "../../_shared/turn_failure.ts";

/**
 * The first line on the wire, before any work has happened.
 *
 * A noun phrase, not a sentence: the app renders a task event as «جاري <الخط>…», the same way it
 * renders «جاري توليد الصورة…». A verb here would read «جاري بجهّز الرد», which is not how anyone
 * speaks.
 */
export const WORKING_LINE = "تجهيز الرد";

export interface StagedStreamParts<T> {
  /** The whole turn: billing, the loop, and the failure handling that goes with them. */
  run: () => Promise<T | null>;
  /** What has to happen after the turn and before the answer is sent: the cause row, the store, the row. */
  finish: (outcome: T) => Promise<{ text: string; info: Record<string, unknown> }>;
  req?: Request;
  workingLine?: string;
}

/**
 * The response for a streamed staged turn. The stream opens before the turn starts, so the first
 * thing the person sees is a line that says the work is under way rather than an empty screen.
 */
export function stagedStreamResponse<T>(parts: StagedStreamParts<T>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(formatSseDataEvent(payload)));
      };
      send({ task: parts.workingLine ?? WORKING_LINE, status: "running" });
      try {
        const outcome = await parts.run();
        if (outcome === null) {
          send({ done: true });
          return;
        }
        const { text, info } = await parts.finish(outcome);
        send({ chunk: text, done: false, ...info });
        send({ done: true, ...info });
      } catch (error) {
        // The turn itself failed after the stream had already opened: the person reads the one
        // sentence, and the cause is the router's to write, not this module's.
        console.error(JSON.stringify({ fn: "ai-router", staged_stream_failed: String(error).slice(0, 300) }));
        send({ error: failureSentenceFor("stream_error"), code: "stream_error", done: true });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeadersForRequest(parts.req ?? new Request("https://localhost")),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    },
  });
}

/** The events a body carried, in order, for tests and for a reader who wants to see the wire. */
export function sseEvents(body: string): Array<Record<string, unknown>> {
  return body
    .split("\n\n")
    .map((frame) => frame.trim())
    .filter((frame) => frame.startsWith("data:"))
    .map((frame) => JSON.parse(frame.slice("data:".length).trim()) as Record<string, unknown>);
}
