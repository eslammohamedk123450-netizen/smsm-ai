import { ProviderConfig, HealthCheckResult, StreamResult } from './types.ts';
import { redactSecrets } from './redact.ts';

export abstract class BaseProvider {
  protected config: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.config = config;
  }

  abstract chatStream(messages: Array<{ role: string; content: string }>): Promise<StreamResult>;

  abstract getModels(): Promise<Array<{ name: string; displayName: string; maxTokens: number }>>;

  abstract checkHealth(): Promise<HealthCheckResult>;

  protected createSseTransformStream(): {
    stream: ReadableStream<Uint8Array>;
    writer: WritableStreamDefaultWriter<Uint8Array>;
    controller: ReadableStreamDefaultController<Uint8Array>;
  } {
    const encoder = new TextEncoder();
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    const controller = stream.readable.getReader();

    return {
      stream: stream.readable,
      writer: stream.writable.getWriter(),
      controller: stream.readable.getReader() as unknown as ReadableStreamDefaultController<Uint8Array>,
    };
  }

  protected async fetchWithTimeout(
    url: string,
    options: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      return response;
    } catch (err) {
      // A transport-level failure (DNS, reset, abort, a proxy) throws with the request URL in the
      // message, and for a provider that carries its key in the query string that URL is the key.
      // Redact here, at the source, so no caller can log it, return it in a tool result or say it.
      throw new Error(redactSecrets(err, this.config.apiKey));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * The one place a provider's HTTP failure becomes an error message.
   *
   * Every adapter routes its non-ok response here instead of building its own message, because the
   * next adapter will be written by copying the last one and a rule in a comment is not a mechanism.
   * The body is redacted with the key this call used, so a provider that echoes the request cannot
   * put a credential into a thrown error, a log line or a tool result.
   */
  protected async failForResponse(label: string, response: Response): Promise<never> {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(redactSecrets(`${label} API error: ${response.status} ${errorText}`, this.config.apiKey));
  }

  protected parseSseLines(text: string): Array<{ event: string | null; data: string | null }> {
    const lines = text.split('\n');
    const events: Array<{ event: string | null; data: string | null }> = [];
    let currentEvent: string | null = null;
    let currentData: string | null = null;

    for (const line of lines) {
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        currentData = line.slice(5).trim();
      } else if (line === '' || line.startsWith(':')) {
        if (currentData !== null) {
          events.push({ event: currentEvent, data: currentData });
          currentEvent = null;
          currentData = null;
        }
      }
    }

    if (currentData !== null) {
      events.push({ event: currentEvent, data: currentData });
    }

    return events;
  }

  protected formatSseChunk(data: unknown): string {
    const json = JSON.stringify(data);
    return `data: ${json}\n\n`;
  }
}
