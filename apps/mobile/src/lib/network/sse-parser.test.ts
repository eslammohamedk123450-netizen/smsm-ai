import { SseParser } from "./sse-parser";
import { GENERIC_FAILURE_SENTENCE } from "../errors/failure-sentences";

describe("SseParser", () => {
  it("parses several events in one chunk and CRLF frames split across chunks", () => {
    const parser = new SseParser();
    expect(parser.push("data: {\"chunk\":\"Hello\"}\r\n\r")).toEqual([]);
    expect(parser.push("\ndata: {\"chunk\":\" world\"}\r\n\r\ndata: {\"done\":true}\r\n\r\n")).toEqual([
      { type: "chunk", text: "Hello" },
      { type: "chunk", text: " world" },
      { type: "done", info: { done: true } },
    ]);
    expect(parser.finish()).toEqual([]);
  });

  it("supports LF frames and multiline data fields", () => {
    const parser = new SseParser();
    expect(parser.push("data: {\"chunk\":\ndata: \"text\"}\n\n")).toEqual([
      { type: "chunk", text: "text" },
    ]);
  });

  it("parses the actual routed model identifier without treating it as user text", () => {
    const parser = new SseParser();
    expect(parser.push("data: {\"chunk\":\"Hello\",\"model\":\"openai/gpt-oss-120b\",\"model_id\":7,\"route\":\"free_race\"}\n\n")).toEqual([
      { type: "chunk", text: "Hello", modelIdentifier: "openai/gpt-oss-120b" },
    ]);
  });

  it("does not present the Agent router label as a concrete model", () => {
    const parser = new SseParser();
    expect(parser.push("data: {\"chunk\":\"Working\",\"model\":\"agent\"}\n\n")).toEqual([
      { type: "chunk", text: "Working" },
    ]);
  });

  it("converts server error payloads into explicit error events", () => {
    const parser = new SseParser();
    expect(parser.push("data: {\"error\":\"interrupted\"}\n\n")).toEqual([
      { type: "error", message: "interrupted" },
    ]);
  });

  it("ignores SSE keepalive comments without creating chat events", () => {
    const parser = new SseParser();
    expect(parser.push(": suly-keepalive\n\n")).toEqual([]);
    expect(parser.push('data: {"chunk":"still working"}\n\n')).toEqual([
      { type: "chunk", text: "still working" },
    ]);
  });

  it("rejects malformed JSON instead of silently dropping it", () => {
    const parser = new SseParser();
    // The block is still rejected rather than dropped; what it throws is the sentence a person reads.
    expect(() => parser.push("data: {bad json}\n\n")).toThrow(GENERIC_FAILURE_SENTENCE);
  });
});

describe("SseParser closing payload", () => {
  test("carries the server's own result payload on the closing event", () => {
    const parser = new SseParser();
    const events = parser.push('data: {"done":true,"agent_status":"needs_confirmation","approval":{"tool":"gmail_send_email","request_id":"6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11","original_text":"send it","preview":{"to":"a@b.co"}}}\n\n');
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event.type).toBe("done");
    if (event.type !== "done") throw new Error("expected a done event");
    expect(event.info?.agent_status).toBe("needs_confirmation");
    expect(event.info?.approval).toEqual({
      tool: "gmail_send_email",
      request_id: "6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11",
      original_text: "send it",
      preview: { to: "a@b.co" },
    });
  });
});
