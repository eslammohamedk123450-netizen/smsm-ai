// The client-side failures (a connect timeout, a quiet stream, a stream with no closing event, a
// non-ok response with no code) have no server turn behind them. The request id is the only thing
// that ties the record to the turn, so it has to reach the row.
jest.mock("../../lib/supabase/client", () => ({ supabase: { from: jest.fn() } }));

import { logFrictionEvent } from "./friction";
import { supabase } from "../../lib/supabase/client";

const fromMock = supabase.from as unknown as jest.Mock;

describe("logFrictionEvent", () => {
  it("carries the turn's request id when it has one", async () => {
    const insert = jest.fn().mockResolvedValue({ error: null });
    fromMock.mockReturnValue({ insert });
    await logFrictionEvent({
      eventKind: "action_failed",
      screenKey: "chat",
      featureKey: "chat",
      stepKey: "send_message",
      errorCode: "send_failed",
      conversationId: "conversation-1",
      requestId: "request-9",
    });
    expect(fromMock).toHaveBeenCalledWith("suly_friction_events");
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ request_id: "request-9", conversation_id: "conversation-1" }));
  });

  it("writes null rather than a guess when there is no request id", async () => {
    const insert = jest.fn().mockResolvedValue({ error: null });
    fromMock.mockReturnValue({ insert });
    await logFrictionEvent({ eventKind: "screen_open", screenKey: "chat" });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ request_id: null }));
  });

  it("never lets a telemetry failure reach the person", async () => {
    fromMock.mockReturnValue({ insert: jest.fn().mockRejectedValue(new Error("offline")) });
    await expect(logFrictionEvent({ eventKind: "action_failed", screenKey: "chat" })).resolves.toBeUndefined();
  });
});
