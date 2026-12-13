import { groupDepositsByService, liveGrants, personFacingNote, plainAction, splitDeposits } from "./vault-copy";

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
  it("treats a second deposit for the same service on the same account as a duplicate", () => {
    const deposits = [
      { depositId: "a", state: "pending", service: "speechify", account: "speechify.one@example.com", createdAt: "2026-12-09T20:51:00Z" },
      { depositId: "b", state: "pending", service: "speechify", account: "speechify.one@example.com", createdAt: "2026-12-09T20:52:00Z" },
      { depositId: "c", state: "pending", service: "speechify", account: "speechify.two@example.com", createdAt: "2026-12-09T20:53:00Z" },
    ];
    const split = splitDeposits(deposits);
    expect(split.pendingWaiting).toBe(2);
    expect(split.duplicateCount).toBe(1);
    expect(split.duplicates.map((deposit) => deposit.depositId)).toEqual(["b"]);
  });

  it("keeps the same service on a different account as a real one, because that is more allowance", () => {
    const deposits = ["a@x", "b@x", "c@x", "d@x"].map((account, index) => ({
      depositId: String(index),
      state: "pending",
      service: "voyage",
      account,
      createdAt: `2026-12-09T20:5${index}:00Z`,
    }));
    const split = splitDeposits(deposits);
    expect(split.pendingWaiting).toBe(4);
    expect(split.duplicateCount).toBe(0);
  });

  it("does not offer a key he already adopted, and keeps adopted and discarded rows as history", () => {
    const deposits = [
      { depositId: "old", state: "adopted", service: "tavily", account: "tavily.one@example.com", createdAt: "2026-12-09T20:50:00Z" },
      { depositId: "new", state: "pending", service: "tavily", account: "tavily.one@example.com", createdAt: "2026-12-09T21:00:00Z" },
      { depositId: "gone", state: "discarded", service: "sentry", account: "tavily.one@example.com", createdAt: "2026-12-09T21:01:00Z" },
    ];
    const split = splitDeposits(deposits);
    expect(split.pendingWaiting).toBe(0);
    expect(split.duplicateCount).toBe(1);
    expect(split.history.map((deposit) => deposit.depositId)).toEqual(["old", "gone"]);
  });

  it("does not offer a key he adopted after the deposit arrived", () => {
    // The live case: two speechify deposits on one account arrived at 21:14, and the same key was
    // adopted at 21:22. The deposit is not a decision - adopting it fails, the name is his.
    const deposits = [
      { depositId: "early", state: "pending", service: "speechify", account: "speechify.two@example.com", createdAt: "2026-12-09T21:14:49Z" },
      { depositId: "later", state: "pending", service: "speechify", account: "speechify.two@example.com", createdAt: "2026-12-09T21:14:59Z" },
      { depositId: "adopted", state: "adopted", service: "speechify", account: "speechify.two@example.com", createdAt: "2026-12-09T21:22:30Z" },
    ];
    const split = splitDeposits(deposits);
    expect(split.pendingWaiting).toBe(0);
    expect(split.duplicates.map((deposit) => deposit.depositId).sort()).toEqual(["early", "later"]);
    expect(split.history.map((deposit) => deposit.depositId)).toEqual(["adopted"]);
  });

  it("still counts a deposit that arrived before any adoption on a different account", () => {
    const deposits = [
      { depositId: "a", state: "pending", service: "voyage", account: "one@example", createdAt: "2026-12-09T21:00:00Z" },
      { depositId: "b", state: "adopted", service: "voyage", account: "two@example", createdAt: "2026-12-09T21:10:00Z" },
    ];
    expect(splitDeposits(deposits).pendingWaiting).toBe(1);
  });

  it("counts only the permissions whose secret is still there", () => {
    const grants = [{ slotKey: "tavily" }, { slotKey: "gone" }];
    expect(liveGrants(grants, ["tavily"]).map((grant) => grant.slotKey)).toEqual(["tavily"]);
  });

  it("turns tonight's live numbers into the honest ones: 49 pending rows become 46, with 3 duplicates", () => {
    const row = (service: string, account: string, state = "pending", depositId = `${service}-${account}`) => ({
      depositId,
      state,
      service,
      account,
      createdAt: "2026-12-09T20:51:00Z",
    });
    const deposits = Array.from({ length: 45 }, (_unused, index) => row(`svc${index}`, `acct${index}@example`));
    // speechify on one account: already adopted once, and two more arrived - both are duplicates
    deposits.push(row("speechify", "speechify.two@example.com", "adopted", "adopted-1"));
    deposits.push(row("speechify", "speechify.two@example.com", "pending", "dup-1"));
    deposits.push(row("speechify", "speechify.two@example.com", "pending", "dup-2"));
    // speechify on another account: two arrived on one account - the first is real, the second is not
    deposits.push(row("speechify", "speechify.one@example.com", "pending", "live-1"));
    deposits.push(row("speechify", "speechify.one@example.com", "pending", "dup-3"));
    expect(deposits.filter((deposit) => deposit.state === "pending").length).toBe(49);

    const split = splitDeposits(deposits);
    expect(split.pendingWaiting).toBe(46);
    expect(split.duplicateCount).toBe(3);
    expect(split.duplicates.map((deposit) => deposit.depositId).sort()).toEqual(["dup-1", "dup-2", "dup-3"]);
  });
});

describe("grouping what is waiting", () => {
  it("puts the biggest batch first, so forty-six answers can be given a service at a time", () => {
    const deposits = [
      { service: "voyage" },
      { service: "speechify" },
      { service: "speechify" },
      { service: "speechify" },
      { service: "tavily" },
      { service: "voyage" },
    ];
    const groups = groupDepositsByService(deposits);
    expect(groups.map((group) => [group.service, group.deposits.length])).toEqual([
      ["speechify", 3],
      ["voyage", 2],
      ["tavily", 1],
    ]);
  });
});
