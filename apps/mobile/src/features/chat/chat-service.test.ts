jest.mock("expo-crypto", () => ({ randomUUID: () => "retry-request-id" }));
jest.mock("../../lib/supabase/client", () => ({ supabase: { from: jest.fn(), auth: { getSession: jest.fn(), getUser: jest.fn() }, functions: { invoke: jest.fn() } } }));
jest.mock("../../lib/network/sse-client", () => ({ streamChatPlatform: jest.fn().mockResolvedValue(undefined) }));

import { chatService } from "./chat-service";
import { supabase } from "../../lib/supabase/client";
import { streamChatPlatform } from "../../lib/network/sse-client";
import type { ChatRequestBody } from "../../lib/network/sse-transport";
import { approvalToRaise } from "./approval-card";

const fromMock = supabase.from as unknown as jest.Mock;
const streamMock = streamChatPlatform as jest.Mock;

let messagesQueryRef: { insert: jest.Mock; delete: jest.Mock; limit: jest.Mock; eq: jest.Mock; single: jest.Mock } | null = null;

function primeSupabaseMocks(): void {
  streamMock.mockClear();
  fromMock.mockClear();
  (supabase.auth.getSession as unknown as jest.Mock).mockResolvedValue({ data: { session: { user: { id: "user-1" } } }, error: null });
  (supabase.auth.getUser as unknown as jest.Mock).mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  (supabase.functions.invoke as unknown as jest.Mock).mockResolvedValue({ data: { assets: [] }, error: null });
  const messagesQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({
      data: [
        { id: "saved-user-1", conversation_id: "conversation-1", role: "user", content: "Explain this", model_id: null, created_at: "2026-01-01T00:00:00.000Z" },
      ],
      error: null,
    }),
    insert: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: { id: "new-user-1", conversation_id: "conversation-1", role: "user", content: "Hello", model_id: null, created_at: "2026-01-01T00:00:01.000Z" }, error: null }),
  };
  messagesQueryRef = messagesQuery as unknown as typeof messagesQueryRef;
  const conversationQuery = {
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
  };
  const assetsQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [], error: null }),
  };
  fromMock.mockImplementation((table: string) => table === "global_media_assets" ? assetsQuery : table === "suly_conversations" ? conversationQuery : messagesQuery);
  streamMock.mockResolvedValue(undefined);
}

describe("chatService.retryAssistant", () => {
  beforeEach(primeSupabaseMocks);

  it("forwards the server-confirmed model identifier through the retry stream", async () => {
    const onModelInfo = jest.fn();
    const controller = new AbortController();
    await chatService.retryAssistant({
      conversationId: "conversation-1",
      userMessageId: "saved-user-1",
      signal: controller.signal,
      onChunk: jest.fn(),
      onModelInfo,
    });

    const callbacks = streamMock.mock.calls[0][2] as { onModelInfo?: (identifier: string) => void };
    expect(callbacks.onModelInfo).toBeDefined();
    callbacks.onModelInfo?.("openai/gpt-oss-120b");
    expect(onModelInfo).toHaveBeenCalledWith("openai/gpt-oss-120b");
  });

  it("forwards the server-confirmed model identifier on a normal new message", async () => {
    const onModelInfo = jest.fn();
    await chatService.sendMessage({
      conversationId: "conversation-1",
      content: "Hello",
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
      onModelInfo,
    });

    const callbacks = streamMock.mock.calls[0][2] as { onModelInfo?: (identifier: string) => void };
    callbacks.onModelInfo?.("openai/gpt-oss-120b");
    expect(onModelInfo).toHaveBeenCalledWith("openai/gpt-oss-120b");
  });

  it("keeps SULY profile selection in automatic routing for normal chat", async () => {
    await chatService.sendMessage({
      conversationId: "conversation-1",
      content: "Hello",
      modelProfileKey: "lite",
      executionMode: "chat",
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
    });

    const request = streamMock.mock.calls[0][0] as ChatRequestBody;
    expect(request.model_profile_key).toBe("lite");
    expect(request.routing_mode).toBe("auto");
    // An explicit mode is still honoured; the client only stops choosing one by default.
    expect(request.execution_mode).toBe("chat");
  });

  it("keeps SULY profile selection in automatic routing when retrying", async () => {
    await chatService.retryAssistant({
      conversationId: "conversation-1",
      userMessageId: "saved-user-1",
      modelProfileKey: "lite",
      executionMode: "agent",
      signal: new AbortController().signal,
      onChunk: jest.fn(),
    });

    const request = streamMock.mock.calls[0][0] as ChatRequestBody;
    expect(request.model_profile_key).toBe("lite");
    expect(request.routing_mode).toBe("auto");
    expect(request.execution_mode).toBe("agent");
  });

  it("reuses the persisted message in request history without inserting a duplicate row", async () => {
    const controller = new AbortController();
    await chatService.retryAssistant({
      conversationId: "conversation-1",
      userMessageId: "saved-user-1",
      signal: controller.signal,
      onChunk: jest.fn(),
    });

    const query = fromMock.mock.results[0].value;
    expect(fromMock).toHaveBeenCalledWith("suly_messages");
    expect(query.insert).not.toHaveBeenCalled();
    const request = streamMock.mock.calls[0][0] as ChatRequestBody;
    expect(request.execution_mode).toBe("auto");
    expect(request.request_id).toBe("retry-request-id");
    expect(request).not.toHaveProperty("confirmed_connector_action");
    expect(request.messages).toEqual([{ role: "user", content: "Explain this" }]);
    expect(request.messages.filter((entry) => entry.content === "Explain this")).toHaveLength(1);
  });
});

describe("the server's closing payload", () => {
  // What the function returns when it stops a write and waits for the person's yes.
  const APPROVAL = {
    agent_status: "needs_confirmation",
    connector_approval_preview: {
      tool: "gmail_delete_message",
      request_id: "6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11",
      original_text: "امسح رسالة فاتورة نوفمبر",
      payload: { message_id: "18c2f9", subject: "فاتورة نوفمبر" },
      object: "gmail.delete:18c2f9",
      question: "متأكد إنك عايزني أمسح الرسالة؟",
    },
  };

  beforeEach(primeSupabaseMocks);

  it("a normal send hands the payload to the caller, and the card is raised from it", async () => {
    // The defect this pins: the service replaced the caller's handler with a no-op, so the
    // approval card could never be raised from a send at all.
    streamMock.mockImplementation(async (_body: ChatRequestBody, _signal: AbortSignal, callbacks: { onDone(info?: Record<string, unknown>): void }) => {
      callbacks.onDone(APPROVAL);
    });
    const onDone = jest.fn();

    await chatService.sendMessage({
      conversationId: "conversation-approval-send",
      content: "امسح رسالة فاتورة نوفمبر",
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
      onDone,
    });

    expect(onDone).toHaveBeenCalledTimes(1);
    const raise = approvalToRaise(onDone.mock.calls[0][0], "saved-user-1");
    expect(raise).not.toBeNull();
    expect(raise!.card.requestId).toBe("6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11");
    expect(raise!.card.toolLabel).toBe("Gmail");
    expect(raise!.card.requiresSecondConfirmation).toBe(true);
    expect(raise!.userMessageId).toBe("saved-user-1");
  });

  it("a closing payload with no approval in it raises nothing", async () => {
    streamMock.mockImplementation(async (_body: ChatRequestBody, _signal: AbortSignal, callbacks: { onDone(info?: Record<string, unknown>): void }) => {
      callbacks.onDone({ agent_status: "completed" });
    });
    const onDone = jest.fn();

    await chatService.sendMessage({
      conversationId: "conversation-approval-none",
      content: "Hello",
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
      onDone,
    });

    expect(onDone).toHaveBeenCalledWith({ agent_status: "completed" });
    expect(approvalToRaise(onDone.mock.calls[0][0], "saved-user-1")).toBeNull();
  });

  it("a retry hands the payload on as well", async () => {
    streamMock.mockImplementation(async (_body: ChatRequestBody, _signal: AbortSignal, callbacks: { onDone(info?: Record<string, unknown>): void }) => {
      callbacks.onDone(APPROVAL);
    });
    const onDone = jest.fn();

    await chatService.retryAssistant({
      conversationId: "conversation-approval-retry",
      userMessageId: "saved-user-1",
      signal: new AbortController().signal,
      onChunk: jest.fn(),
      onDone,
    });

    expect(onDone).toHaveBeenCalledWith(APPROVAL);
  });

  it("a regenerated answer hands the payload on as well", async () => {
    streamMock.mockImplementation(async (_body: ChatRequestBody, _signal: AbortSignal, callbacks: { onDone(info?: Record<string, unknown>): void }) => {
      callbacks.onDone(APPROVAL);
    });
    const onDone = jest.fn();

    await chatService.regenerateAssistant({
      conversationId: "conversation-approval-regenerate",
      history: [{
        id: "saved-user-1",
        conversationId: "conversation-approval-regenerate",
        role: "user",
        content: "امسح رسالة فاتورة نوفمبر",
        createdAt: "2026-01-01T00:00:00.000Z",
        modelId: null,
        status: "sent",
      }],
      signal: new AbortController().signal,
      onChunk: jest.fn(),
      onDone,
    });

    expect(onDone).toHaveBeenCalledWith(APPROVAL);
  });

  it("a send with no handler of its own still closes cleanly", async () => {
    streamMock.mockImplementation(async (_body: ChatRequestBody, _signal: AbortSignal, callbacks: { onDone(info?: Record<string, unknown>): void }) => {
      callbacks.onDone(APPROVAL);
    });

    await expect(chatService.sendMessage({
      conversationId: "conversation-approval-silent",
      content: "Hello",
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
    })).resolves.toBeUndefined();
  });
});

describe("the round trips before a message is sent", () => {
  beforeEach(primeSupabaseMocks);

  const sendOnce = (overrides: Partial<Parameters<typeof chatService.sendMessage>[0]> = {}) => chatService.sendMessage({
    conversationId: "conversation-1",
    content: "Hello",
    signal: new AbortController().signal,
    onUserSaved: jest.fn(),
    onChunk: jest.fn(),
    ...overrides,
  });

  it("takes who is signed in from the stored session instead of asking the auth server", async () => {
    await sendOnce();

    expect(supabase.auth.getSession).toHaveBeenCalled();
    // One network round trip the person used to wait through before the message was stored.
    expect(supabase.auth.getUser).not.toHaveBeenCalled();
    expect(messagesQueryRef!.insert.mock.calls[0][0].user_id).toBe("user-1");
  });

  it("asks for the previous turns and stores the message at the same time", async () => {
    let releaseHistory: (value: unknown) => void = () => undefined;
    messagesQueryRef!.limit.mockReturnValueOnce(new Promise((resolve) => { releaseHistory = resolve; }));

    const send = sendOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The history read is still in the air and the message is already being stored.
    expect(messagesQueryRef!.insert).toHaveBeenCalledTimes(1);

    releaseHistory({ data: [], error: null });
    await send;
    expect(streamMock).toHaveBeenCalledTimes(1);
  });

  it("takes the stored message back out when the previous turns cannot be read", async () => {
    messagesQueryRef!.limit.mockResolvedValueOnce({ data: null, error: { message: "history unavailable" } });

    await expect(sendOnce()).rejects.toThrow("تعذر تحميل سجل المحادثة.");

    expect(messagesQueryRef!.delete).toHaveBeenCalledTimes(1);
    expect(messagesQueryRef!.eq).toHaveBeenCalledWith("id", "new-user-1");
    // Nothing is sent to the model when the turns behind the message are missing.
    expect(streamMock).not.toHaveBeenCalled();
  });
});

describe("a picture request typed into a conversation", () => {
  beforeEach(primeSupabaseMocks);

  it("goes out in the conversation it was typed in, and reaches the transport", async () => {
    // The exact text he typed when the screen dropped back to an empty chat.
    const request = "ارسم لي قطة صغيرة";
    const conversationId = "6ba30d05-6fa6-4d72-abc5-2caeb4a96ecc";

    await chatService.sendMessage({
      conversationId,
      content: request,
      signal: new AbortController().signal,
      onUserSaved: jest.fn(),
      onChunk: jest.fn(),
    });

    expect(messagesQueryRef!.insert.mock.calls[0][0]).toMatchObject({ conversation_id: conversationId, content: request });
    expect(streamMock).toHaveBeenCalledTimes(1);
    const body = streamMock.mock.calls[0][0] as ChatRequestBody;
    expect(body.conversation_id).toBe(conversationId);
    expect(body.messages[body.messages.length - 1]).toEqual({ role: "user", content: request });
  });
});
