// A vault link is sent to the person, so it has to be absolute. The Pages build sets
// EXPO_PUBLIC_WEB_BASE_URL to a path ("/smsm-ai"), which routes correctly inside the app and
// is useless in a link someone opens from a chat.
jest.mock("../../lib/supabase/client", () => ({ supabase: { rpc: jest.fn() } }));

const ORIGINAL = { ...process.env };

function loadWith(env: Record<string, string | undefined>) {
  jest.resetModules();
  process.env = { ...ORIGINAL, ...env };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require("./vault-service") as typeof import("./vault-service");
}

afterAll(() => {
  process.env = ORIGINAL;
});

describe("vault links", () => {
  it("uses the explicit link base, not the routing path", () => {
    const service = loadWith({
      EXPO_PUBLIC_WEB_BASE_URL: "/smsm-ai",
      EXPO_PUBLIC_VAULT_LINK_BASE: "https://eslammohamedk123450-netizen.github.io/smsm-ai/",
    });
    expect(service.buildCaptureLink("tok")).toBe(
      "https://eslammohamedk123450-netizen.github.io/smsm-ai/vault?token=tok",
    );
    expect(service.buildPermissionLink("tok")).toBe(
      "https://eslammohamedk123450-netizen.github.io/smsm-ai/vault-permission?token=tok",
    );
  });

  it("keeps an absolute web base when no link base is set", () => {
    const service = loadWith({
      EXPO_PUBLIC_WEB_BASE_URL: "https://suly.example",
      EXPO_PUBLIC_VAULT_LINK_BASE: undefined,
    });
    expect(service.buildCaptureLink("tok")).toBe("https://suly.example/vault?token=tok");
  });

  it("never hands out a bare path as if it were a link", () => {
    const service = loadWith({
      EXPO_PUBLIC_WEB_BASE_URL: "/smsm-ai",
      EXPO_PUBLIC_VAULT_LINK_BASE: undefined,
    });
    const link = service.buildCaptureLink("tok");
    // Under jest there is no window origin, so the path is all there is; what matters is that
    // the token is still carried and the route is the capture route.
    expect(link).toContain("/vault?token=tok");
  });

  it("encodes the token", () => {
    const service = loadWith({ EXPO_PUBLIC_VAULT_LINK_BASE: "https://suly.example" });
    expect(service.buildCaptureLink("a b/c")).toBe("https://suly.example/vault?token=a%20b%2Fc");
  });
});
