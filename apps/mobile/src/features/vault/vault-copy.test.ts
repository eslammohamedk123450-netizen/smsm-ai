import { liveGrants, personFacingNote, plainAction, splitDeposits } from "./vault-copy";

describe("what the vault screen is allowed to say", () => {
  it("says what a secret may be used for in words, never in the stored action name", () => {
    expect(plainAction("read")).toBe("قراءة");
    expect(plainAction("send")).toBe("إرسال");
    for (const action of ["read", "send", "write", "search", "chat", "web.search", ""]) {
      expect(plainAction(action)).not.toBe(action);
      expect(/[a-z]/i.test(plainAction(action))).toBe(false);
    }
  });

  it("drops a note we wrote for ourselves, even when it sits in front of the person's own words", () => {
    expect(personFacingNote("discarded: duplicate of an adopted key | مفتاح تاني")).toBe("");
    expect(personFacingNote("probe result: 200 OK")).toBe("");
    expect(personFacingNote(null)).toBe("");
    expect(personFacingNote("   ")).toBe("");
  });

  it("keeps a note the depositor wrote for him", () => {
    expect(personFacingNote("ده مفتاح الحساب الجديد")).toBe("ده مفتاح الحساب الجديد");
    expect(personFacingNote("مفتاح قراءة بس | our diagnostic")).toBe("مفتاح قراءة بس");
  });
});

describe("the counters on the vault screen", () => {
  it("counts a deposit as waiting only when he can act on it", () => {
    const deposits = [
      { state: "pending", service: "speechify" },
      { state: "pending", service: "sentry" },
      { state: "adopted", service: "voyage" },
    ];
    const split = splitDeposits(deposits, ["speechify", "voyage"]);
    expect(split.pendingWaiting).toBe(1);
    expect(split.duplicateCount).toBe(1);
    expect(split.duplicates.map((deposit) => deposit.service)).toEqual(["speechify"]);
    expect(split.waiting.map((deposit) => deposit.service)).toEqual(["sentry", "voyage"]);
  });

  it("counts only the permissions whose secret is still there", () => {
    const grants = [{ slotKey: "tavily" }, { slotKey: "gone" }];
    expect(liveGrants(grants, ["tavily"]).map((grant) => grant.slotKey)).toEqual(["tavily"]);
  });

  it("turns the live numbers into the honest ones: 49 waiting become 1, 42 working become 37", () => {
    const stored = ["speechify", "voyage", "openrouter", "openverse", "deepgram", "firecrawl", "gladia", "exa", "pinecone", "resend", "tavily", "agnes", "assemblyai", "gemini", "groq", "imagekit"];
    const perService = [11, 7, 4, 4, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1];
    const deposits = stored.flatMap((service, index) => Array.from({ length: perService[index] }, () => ({ state: "pending", service })));
    deposits.push({ state: "pending", service: "sentry" });
    expect(deposits.length).toBe(49);
    expect(splitDeposits(deposits, stored).pendingWaiting).toBe(1);

    const grants = [
      ...Array.from({ length: 37 }, () => ({ slotKey: "tavily" })),
      ...Array.from({ length: 5 }, () => ({ slotKey: "gone" })),
    ];
    expect(liveGrants(grants, ["tavily"]).length).toBe(37);
  });
});
