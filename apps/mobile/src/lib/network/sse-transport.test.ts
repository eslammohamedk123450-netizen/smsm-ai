// src/lib/network/sse-transport.test.ts
//
// Rows 35, 36 and 37 of the failure matrix: the three ways a stream ends without an answer, and the
// sentence the person reads for each. The module had no test file at all before this one.

jest.mock("../supabase/client", () => ({ supabase: { auth: { getSession: jest.fn() } } }));
jest.mock("../../config/env", () => ({
  env: { isConfigured: true, edgeFunctionBaseUrl: "https://example.test/functions/v1", supabaseAnonKey: "anon-key" },
}));

import { streamChat, type ChatRequestBody, type StreamCallbacks } from "./sse-transport";
import { supabase } from "../supabase/client";
import { GENERIC_FAILURE_SENTENCE, failureSentenceFor } from "../errors/failure-sentences";

const getSession = supabase.auth.getSession as unknown as jest.Mock;

const body = {
  conversation_id: "conversation-1",
  request_id: "request-1",
  messages: [{ role: "user", content: "مرحبا" }],
  routing_mode: "auto",
  execution_mode: "auto",
  stream: true,
} as ChatRequestBody;

const callbacks: StreamCallbacks = { onChunk: jest.fn(), onDone: jest.fn() };

function readerOf(chunks: string[], options: { hangAfter?: boolean; signal?: AbortSignal } = {}) {
  let index = 0;
  return {
    read: () =>
      new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
        if (index < chunks.length) {
          const value = new TextEncoder().encode(chunks[index++]);
          resolve({ done: false, value });
          return;
        }
        if (options.hangAfter) {
          // A stream that opened and then went quiet: the idle case. Only an abort ends it.
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          return;
        }
        resolve({ done: true });
      }),
    cancel: async () => undefined,
  };
}

function responseWith(reader: ReturnType<typeof readerOf>): Response {
  return { ok: true, status: 200, body: { getReader: () => reader } } as unknown as Response;
}

beforeEach(() => {
  jest.useFakeTimers();
  getSession.mockResolvedValue({ data: { session: { access_token: "token" } }, error: null });
  (callbacks.onChunk as jest.Mock).mockClear();
  (callbacks.onDone as jest.Mock).mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("rows 35 and 36: a stream that times out reads the one sentence", () => {
  it("row 36: a connection that never opens ends the turn with the sentence, not a hang", async () => {
    const fetchImpl = jest.fn(() => new Promise<Response>(() => undefined));
    const signal = new AbortController().signal;
    const pending = streamChat(fetchImpl as never, body, signal, callbacks);
    const assertion = expect(pending).rejects.toThrow(GENERIC_FAILURE_SENTENCE);
    await jest.advanceTimersByTimeAsync(90_000);
    await assertion;
  });

  it("row 35: a stream that goes quiet for 90 s ends the turn with the sentence", async () => {
    const fetchImpl = jest.fn((_url: string, init: RequestInit) =>
      Promise.resolve(responseWith(readerOf([], { hangAfter: true, signal: init.signal as AbortSignal }))),
    );
    const signal = new AbortController().signal;
    const pending = streamChat(fetchImpl as never, body, signal, callbacks);
    const assertion = expect(pending).rejects.toThrow(GENERIC_FAILURE_SENTENCE);
    await jest.advanceTimersByTimeAsync(90_000);
    await assertion;
  });

  it("row 35: a stream that closes with no closing event is the same sentence", async () => {
    const fetchImpl = jest.fn(() => Promise.resolve(responseWith(readerOf(['data: {"chunk":"جزء"}\n\n']))));
    await expect(streamChat(fetchImpl as never, body, new AbortController().signal, callbacks)).rejects.toThrow(
      GENERIC_FAILURE_SENTENCE,
    );
    expect(callbacks.onChunk).toHaveBeenCalledWith("جزء");
  });
});

describe("row 37: an error event never shows the server's own words", () => {
  it("throws the Arabic sentence for the code, never the English message", async () => {
    const english = "This model is temporarily restricted pending administrator review.";
    const fetchImpl = jest.fn(() =>
      Promise.resolve(responseWith(readerOf([`data: ${JSON.stringify({ error: english, code: "model_restricted" })}\n\n`]))),
    );
    let thrown: Error | null = null;
    try {
      await streamChat(fetchImpl as never, body, new AbortController().signal, callbacks);
    } catch (error) {
      thrown = error as Error;
    }
    expect(thrown).not.toBeNull();
    expect(thrown!.message).toBe(failureSentenceFor("model_restricted"));
    expect(thrown!.message).not.toContain("administrator");
    expect(/[A-Za-z]/.test(thrown!.message)).toBe(false);
  });

  it("an error event with no code still reads Arabic", async () => {
    const fetchImpl = jest.fn(() =>
      Promise.resolve(responseWith(readerOf([`data: ${JSON.stringify({ error: "upstream exploded" })}\n\n`]))),
    );
    await expect(streamChat(fetchImpl as never, body, new AbortController().signal, callbacks)).rejects.toThrow(
      GENERIC_FAILURE_SENTENCE,
    );
  });
});
