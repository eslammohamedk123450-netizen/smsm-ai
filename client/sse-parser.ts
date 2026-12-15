import { GENERIC_FAILURE_SENTENCE } from "../errors/failure-sentences";

export type RouterSseEvent =
  | { type: "chunk"; text: string; modelIdentifier?: string }
  | { type: "model"; identifier: string }
  | { type: "done"; modelIdentifier?: string; info?: Record<string, unknown> }
  | { type: "task"; task: string; status: "pending" | "running" | "completed" | "failed" }
  | { type: "error"; message: string; code?: string };

function parseBlock(block: string): RouterSseEvent | null {
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    if (field !== "data") continue;
    let value = separator < 0 ? "" : line.slice(separator + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  const payload = dataLines.join("\n");
  if (payload === "[DONE]") return { type: "done" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error(GENERIC_FAILURE_SENTENCE);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(GENERIC_FAILURE_SENTENCE);
  }
  const value = parsed as Record<string, unknown>;
  if (typeof value.error === "string" && value.error.length > 0) {
    // The code is what the app maps to a sentence; the message is kept only for logs.
    const code = typeof value.code === "string" && value.code.trim() ? value.code.trim() : undefined;
    return { type: "error", message: value.error, ...(code ? { code } : {}) };
  }
  if (typeof value.task === "string" && ["pending", "running", "completed", "failed"].includes(String(value.status))) {
    return { type: "task", task: value.task, status: value.status as "pending" | "running" | "completed" | "failed" };
  }
  const modelIdentifier = typeof value.model === "string" && value.model.length > 0 && value.model.length <= 160 && value.model.toLowerCase() !== "agent" ? value.model : undefined;
  if (typeof value.chunk === "string") return { type: "chunk", text: value.chunk, ...(modelIdentifier ? { modelIdentifier } : {}) };
  if (value.done === true) return { type: "done", ...(modelIdentifier ? { modelIdentifier } : {}), info: value };
  if (modelIdentifier) return { type: "model", identifier: modelIdentifier };
  throw new Error(GENERIC_FAILURE_SENTENCE);
}

export class SseParser {
  private buffer = "";

  push(text: string): RouterSseEvent[] {
    this.buffer += text;
    const events: RouterSseEvent[] = [];
    while (true) {
      const separator = /\r?\n\r?\n/.exec(this.buffer);
      if (!separator || separator.index === undefined) break;
      const block = this.buffer.slice(0, separator.index);
      this.buffer = this.buffer.slice(separator.index + separator[0].length);
      const event = parseBlock(block);
      if (event) events.push(event);
    }
    return events;
  }

  finish(): RouterSseEvent[] {
    const remainder = this.buffer;
    this.buffer = "";
    if (!remainder.trim()) return [];
    const event = parseBlock(remainder);
    return event ? [event] : [];
  }
}
