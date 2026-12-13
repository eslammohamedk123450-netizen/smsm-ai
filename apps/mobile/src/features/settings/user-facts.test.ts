// The screens pass their own client in tests, so the app's real Supabase client
// (which pulls in native storage) is stubbed out here.
jest.mock("../../lib/supabase/client", () => ({ supabase: { rpc: () => { throw new Error("test must pass its own client"); } } }));

import {
  addUserFact,
  deleteUserFact,
  listUserFacts,
  normalizeUserFactDraft,
  MAX_USER_FACTS,
  USER_FACT_MAX_LENGTH,
} from "./user-facts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

/**
 * The one memory's functions, as the app calls them. The fake records the call and
 * answers with the rows a real store would return, so the test is about which store
 * the screen talks to and what it keeps, not about PostgREST.
 */
function fakeClient(responses: Record<string, { data?: unknown; error?: { message: string } | null }> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc = (fn: string, args: Record<string, unknown> = {}) => {
    calls.push({ fn, args });
    const answer = responses[fn] ?? { data: null, error: null };
    return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
  };
  return { client: { rpc }, calls };
}

const MEMORY_ROWS = [
  { id: "mem-1", content: "بحب القهوة السادة", kind: "fact", created_at: "2026-12-09T10:00:00Z" },
  { id: "mem-2", content: "مش بحب السكر", kind: "preference", created_at: "2026-12-10T10:00:00Z" },
  { id: "mem-3", content: "طلب منّي: اعمل ملخص", kind: "task", created_at: "2026-12-11T10:00:00Z" },
  { id: "mem-4", content: "شغال على سولي", kind: "fact", created_at: "2026-12-08T10:00:00Z" },
];

test("a fact is trimmed, collapsed, and capped", () => {
  expect(normalizeUserFactDraft("  بحب   القهوة السادة ")).toBe("بحب القهوة السادة");
  expect(normalizeUserFactDraft("سطر\nجديد")).toBe("سطر جديد");
  expect(normalizeUserFactDraft("   ")).toBeNull();
  expect(normalizeUserFactDraft("س".repeat(400))?.length).toBe(USER_FACT_MAX_LENGTH);
});

test("reading facts reads the account's one memory and keeps only facts", async () => {
  const { client, calls } = fakeClient({ suly_memory_list_self: { data: MEMORY_ROWS } });
  const facts = await listUserFacts(USER_A, client);

  expect(calls.map((call) => call.fn)).toEqual(["suly_memory_list_self"]);
  // The screen lists the person's facts, oldest first, and nothing else from memory.
  expect(facts).toEqual([
    { id: "mem-4", fact: "شغال على سولي", created_at: "2026-12-08T10:00:00Z" },
    { id: "mem-1", fact: "بحب القهوة السادة", created_at: "2026-12-09T10:00:00Z" },
  ]);
});

test("the screen's cap still holds", async () => {
  const many = Array.from({ length: MAX_USER_FACTS + 5 }, (_, index) => ({
    id: `mem-${index}`,
    content: `fact ${index}`,
    kind: "fact",
    created_at: `2026-12-01T00:00:${String(index).padStart(2, "0")}Z`,
  }));
  const { client } = fakeClient({ suly_memory_list_self: { data: many } });
  expect((await listUserFacts(USER_A, client)).length).toBe(MAX_USER_FACTS);
});

test("a new fact is written through the one store, and read back from it", async () => {
  const { client, calls } = fakeClient({
    suly_memory_add_self: { data: "mem-9" },
    suly_memory_list_self: {
      data: [{ id: "mem-9", content: "شغال على سولي", kind: "fact", created_at: "2026-12-13T09:00:00Z" }],
    },
  });
  const saved = await addUserFact(USER_A, "  شغال على سولي  ", client);

  expect(calls[0].fn).toBe("suly_memory_add_self");
  expect(calls[0].args).toEqual({ p_content: "شغال على سولي", p_kind: "fact" });
  expect(saved).toEqual({ id: "mem-9", fact: "شغال على سولي", created_at: "2026-12-13T09:00:00Z" });
});

test("no call ever names an account: the store answers for the signed-in one", async () => {
  const { client, calls } = fakeClient({
    suly_memory_add_self: { data: "mem-9" },
    suly_memory_delete_self: { data: true },
  });
  await addUserFact(USER_A, "شغال على سولي", client);
  await deleteUserFact(USER_A, "mem-9", client);
  for (const call of calls) {
    const serialized = JSON.stringify(call.args);
    expect(serialized).not.toContain(USER_A);
    expect(serialized).not.toContain(USER_B);
    expect(serialized).not.toContain("p_user_id");
  }
});

test("an empty draft never reaches the server", async () => {
  const { client, calls } = fakeClient();
  await expect(addUserFact(USER_A, "   ", client)).rejects.toThrow("EMPTY_FACT");
  expect(calls).toHaveLength(0);
});

test("deleting a fact deletes it from the one store, so memory stops knowing it", async () => {
  const { client, calls } = fakeClient({ suly_memory_delete_self: { data: true } });
  await deleteUserFact(USER_A, "mem-1", client);
  expect(calls).toEqual([{ fn: "suly_memory_delete_self", args: { p_id: "mem-1" } }]);
});

test("a delete that finds nothing left does not fail the screen", async () => {
  const { client } = fakeClient({ suly_memory_delete_self: { data: false } });
  await expect(deleteUserFact(USER_A, "mem-1", client)).resolves.toBeUndefined();
});

test("a store that answers with an error is reported, not swallowed", async () => {
  const { client } = fakeClient({
    suly_memory_list_self: { error: { message: "permission denied for function suly_memory_list_self" } },
  });
  await expect(listUserFacts(USER_A, client)).rejects.toThrow(/permission denied/);
});
