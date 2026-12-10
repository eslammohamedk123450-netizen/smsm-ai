jest.mock("../../config/env", () => ({
  env: {
    isConfigured: true,
    supabaseUrl: "https://project.supabase.co",
    supabaseAnonKey: "anon",
    edgeFunctionBaseUrl: "https://project.supabase.co/functions/v1",
  },
}));

import { env } from "../../config/env";
import { prewarmChatRouter, resetChatRouterPrewarm } from "./router-prewarm";

const URL_UNDER_TEST = "https://project.supabase.co/functions/v1/ai-router";

describe("prewarmChatRouter", () => {
  beforeEach(resetChatRouterPrewarm);

  it("asks the router to start with the cheapest request it answers, and nothing secret in it", async () => {
    const fetchMock = jest.fn().mockResolvedValue(undefined);

    prewarmChatRouter(fetchMock, () => 1_000);
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe(URL_UNDER_TEST);
    expect(init.method).toBe("POST");
    // No token, no JSON content type: the browser sends no preflight and the router never reads it.
    expect(init.headers).toEqual({ "Content-Type": "text/plain" });
    expect(init.body).toBe("{}");
    expect(init.mode).toBe("no-cors");
  });

  it("warms once per typing session instead of on every keystroke", () => {
    const fetchMock = jest.fn().mockResolvedValue(undefined);
    const now = () => 1_000;

    for (let keystroke = 0; keystroke < 12; keystroke += 1) prewarmChatRouter(fetchMock, now);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("warms again once the instance has had time to be dropped", () => {
    const fetchMock = jest.fn().mockResolvedValue(undefined);

    prewarmChatRouter(fetchMock, () => 1_000);
    prewarmChatRouter(fetchMock, () => 30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    prewarmChatRouter(fetchMock, () => 46_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says nothing and throws nothing when the warm-up is refused", async () => {
    const refused = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    expect(() => prewarmChatRouter(refused, () => 1_000)).not.toThrow();
    await expect(Promise.resolve()).resolves.toBeUndefined();
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("swallows a fetch that throws before it returns a promise", () => {
    const broken = jest.fn(() => { throw new Error("no fetch here"); });

    expect(() => prewarmChatRouter(broken, () => 1_000)).not.toThrow();
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("does nothing at all when the app is not configured", () => {
    const mutableEnv = env as unknown as { isConfigured: boolean };
    mutableEnv.isConfigured = false;
    try {
      const fetchMock = jest.fn();
      prewarmChatRouter(fetchMock, () => 1_000);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      mutableEnv.isConfigured = true;
    }
  });
});
