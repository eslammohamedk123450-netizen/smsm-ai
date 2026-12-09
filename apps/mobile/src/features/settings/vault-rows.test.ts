import { brandKeyFor, vaultServiceRow } from "./vault-rows";

describe("vaultServiceRow", () => {
  test("splits a vault label into the service and the account it belongs to", () => {
    const row = vaultServiceRow({ slotKey: "tavily", label: "tavily — name@example.com" });
    expect(row.service).toBe("tavily");
    expect(row.account).toBe("name@example.com");
    expect(row.brand).toBe("tavily");
  });

  test("keeps a service whose label carries no account on its own", () => {
    const row = vaultServiceRow({ slotKey: "openrouter", label: "openrouter" });
    expect(row.service).toBe("openrouter");
    expect(row.account).toBeNull();
    expect(row.brand).toBe("openrouter");
  });

  test("does not print a placeholder as if it were an account", () => {
    const row = vaultServiceRow({ slotKey: "serper", label: "serper — unknown" });
    expect(row.account).toBeNull();
  });

  test("falls back to the slot key when the label is empty", () => {
    const row = vaultServiceRow({ slotKey: "pinecone", label: "" });
    expect(row.service).toBe("pinecone");
    expect(row.brand).toBe("pinecone");
  });
});

describe("brandKeyFor", () => {
  test("recognises a service through a suffixed slot key", () => {
    expect(brandKeyFor("speechify", "speechify-solina-2")).toBe("speechify");
    expect(brandKeyFor("serper", "serper-pkpl8116")).toBe("serper");
  });

  test("uses the plain key mark for a service with no mark of its own", () => {
    expect(brandKeyFor("some-unknown-service", "some-unknown-service")).toBe("key");
  });
});
