// A deposit credential leaves only through a one-time link, and what an outside party sends is a
// log entry until the owner adopts it. These tests hold that shape.
jest.mock("../../lib/supabase/client", () => ({ supabase: { rpc: jest.fn() } }));

const ORIGINAL = { ...process.env };

function load() {
  jest.resetModules();
  process.env = { ...ORIGINAL, EXPO_PUBLIC_VAULT_LINK_BASE: "https://suly.example" };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const client = require("../../lib/supabase/client") as typeof import("../../lib/supabase/client");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require("./vault-service") as typeof import("./vault-service");
  return { rpc: client.supabase.rpc as unknown as jest.Mock, service: mod.vaultService };
}

afterAll(() => {
  process.env = ORIGINAL;
});

describe("deposit credentials", () => {
  it("hands the key over as a one-time link, never as a value", async () => {
    const { rpc, service } = load();
    rpc.mockResolvedValueOnce({
      data: [{
        party_id: "11111111-1111-1111-1111-111111111111",
        handoff_token: "handoff-tok",
        handoff_expires_at: "2026-12-09T23:30:00Z",
        max_deposits: 100,
      }],
      error: null,
    });
    const party = await service.createDepositParty("Polt", 100);
    expect(party.url).toBe("https://suly.example/vault-handoff?token=handoff-tok");
    expect(party.expiresAt).toBe("2026-12-09T23:30:00Z");
    // Nothing in the response is the key itself.
    expect(JSON.stringify(party)).not.toContain("party_key");
  });

  it("opens a hand-off link exactly once and names the second attempt", async () => {
    const { rpc, service } = load();
    rpc.mockResolvedValueOnce({ data: [{ label: "مفتاح إيداع — Polt", secret_value: "k".repeat(64) }], error: null });
    const opened = await service.openHandoff("handoff-tok");
    expect(opened.value).toHaveLength(64);
    expect(rpc).toHaveBeenCalledWith("suly_vault_open_handoff", { p_token: "handoff-tok" });

    rpc.mockResolvedValueOnce({ data: null, error: { message: "handoff_already_opened" } });
    await expect(service.openHandoff("handoff-tok")).rejects.toThrow(
      "هذا الرابط استُخدم من قبل ولا يفتح مرة أخرى.",
    );
  });

  it("shows what arrived without ever carrying the value", async () => {
    const { rpc, service } = load();
    rpc.mockResolvedValueOnce({
      data: [{
        deposit_id: "22222222-2222-2222-2222-222222222222",
        party_label: "Polt",
        service: "openai",
        account: "team@polt.example",
        note: "their key",
        value_length: 51,
        created_at: "2026-12-09T20:00:00Z",
        state: "pending",
      }],
      error: null,
    });
    const [deposit] = await service.listDeposits();
    expect(deposit.state).toBe("pending");
    expect(deposit.partyLabel).toBe("Polt");
    expect(deposit.valueLength).toBe(51);
    expect(JSON.stringify(deposit)).not.toContain("secret_value");
  });

  it("adopts with the scope the owner chose and surfaces a taken slot", async () => {
    const { rpc, service } = load();
    rpc.mockResolvedValueOnce({ data: "polt_openai", error: null });
    await expect(service.adoptDeposit({
      depositId: "22222222-2222-2222-2222-222222222222",
      slotKey: "polt_openai",
      allowedActions: ["openai.chat"],
      maxUses: 50,
    })).resolves.toBe("polt_openai");
    expect(rpc).toHaveBeenCalledWith("suly_vault_adopt_deposit", {
      p_deposit_id: "22222222-2222-2222-2222-222222222222",
      p_slot_key: "polt_openai",
      p_allowed_actions: ["openai.chat"],
      p_max_uses: 50,
    });

    rpc.mockResolvedValueOnce({ data: null, error: { message: "slot_key_taken" } });
    await expect(service.adoptDeposit({
      depositId: "22222222-2222-2222-2222-222222222222",
      slotKey: "polt_openai",
      allowedActions: ["openai.chat"],
      maxUses: 50,
    })).rejects.toThrow("هذا الاسم مستخدم بالفعل في خزنتك.");
  });
});
