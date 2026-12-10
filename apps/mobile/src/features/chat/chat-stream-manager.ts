import { streamChatPlatform } from "../../lib/network/sse-client";
import type { ChatRequestBody, StreamCallbacks } from "../../lib/network/sse-transport";
import { humanMessage } from "../../lib/errors/human-message";
import { GENERIC_FAILURE_SENTENCE } from "../../lib/errors/failure-sentences";

type StreamSnapshot = {
  conversationId: string;
  active: boolean;
  text: string;
  taskLabel: string | null;
  error: string | null;
  /**
   * The server's own closing payload, kept on the job so a screen that attached after the stream
   * ended can still see it. A turn that stopped for an approval must reach the person whatever
   * screen was open when it stopped.
   */
  done: Record<string, unknown> | null;
};

type Listener = (snapshot: StreamSnapshot) => void;

type StreamJob = {
  snapshot: StreamSnapshot;
  controller: AbortController;
  listeners: Set<Listener>;
  promise: Promise<void>;
  cleanupTimer?: ReturnType<typeof setTimeout>;
};

const jobs = new Map<string, StreamJob>();

function notify(job: StreamJob): void {
  for (const listener of job.listeners) listener({ ...job.snapshot });
}

function finish(job: StreamJob, error: string | null): void {
  job.snapshot.active = false;
  job.snapshot.error = error;
  notify(job);
  job.cleanupTimer = setTimeout(() => {
    if (jobs.get(job.snapshot.conversationId) === job) jobs.delete(job.snapshot.conversationId);
  }, 60_000);
}

export const chatStreamManager = {
  subscribe(conversationId: string, listener: Listener): () => void {
    const job = jobs.get(conversationId);
    if (!job) return () => undefined;
    job.listeners.add(listener);
    listener({ ...job.snapshot });
    return () => job.listeners.delete(listener);
  },

  start(
    body: ChatRequestBody,
    callbacks: StreamCallbacks,
    externalSignal?: AbortSignal,
  ): Promise<void> {
    const existing = jobs.get(body.conversation_id);
    if (existing?.snapshot.active) return existing.promise;
    if (existing?.cleanupTimer) clearTimeout(existing.cleanupTimer);

    const controller = new AbortController();
    const job: StreamJob = {
      snapshot: { conversationId: body.conversation_id, active: true, text: "", taskLabel: null, error: null, done: null },
      controller,
      listeners: new Set(),
      promise: Promise.resolve(),
    };
    jobs.set(body.conversation_id, job);

    const abortFromCaller = () => controller.abort();
    if (externalSignal?.aborted) controller.abort();
    else externalSignal?.addEventListener("abort", abortFromCaller, { once: true });

    job.promise = streamChatPlatform(body, controller.signal, {
      onModelInfo(identifier) {
        callbacks.onModelInfo?.(identifier);
      },
      onChunk(text) {
        job.snapshot.text += text;
        callbacks.onChunk(text);
        notify(job);
      },
      onTaskUpdate(task) {
        job.snapshot.taskLabel = task.status === "running"
          ? `جاري ${task.task}…`
          : task.status === "completed"
            ? `تم ${task.task}`
            : task.status === "failed"
              ? `تعذر ${task.task}`
              : job.snapshot.taskLabel;
        callbacks.onTaskUpdate?.(task);
        notify(job);
      },
      onDone(info) {
        // A close with no payload at all leaves nothing to raise; an empty object would look like one.
        job.snapshot.done = info && typeof info === "object" ? info : null;
        callbacks.onDone(info);
      },
    }).then(
      () => {
        finish(job, null);
      },
      (cause) => {
        // A turn that fails reads one sentence, whatever broke: no step, no provider, no code.
        const message = humanMessage(cause, true, GENERIC_FAILURE_SENTENCE);
        finish(job, message);
        throw cause;
      },
    ).finally(() => {
      externalSignal?.removeEventListener("abort", abortFromCaller);
    });

    return job.promise;
  },

  cancel(conversationId: string): void {
    jobs.get(conversationId)?.controller.abort();
  },

  getSnapshot(conversationId: string): StreamSnapshot | null {
    const job = jobs.get(conversationId);
    return job ? { ...job.snapshot } : null;
  },
};
