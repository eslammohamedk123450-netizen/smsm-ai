// The screens pass their own client in tests, so the app's real Supabase client
// (which pulls in native storage) is stubbed out here.
jest.mock("../../lib/supabase/client", () => ({ supabase: { from: () => { throw new Error("test must pass its own client"); } } }));

import {
  addUserFact,
  deleteUserFact,
  listUserFacts,
  normalizeUserFactDraft,
  USER_FACT_MAX_LENGTH,
} from "./user-facts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function fakeClient(rows: Array<Record<string, unknown>> = []) {
  const calls: string[] = [];
  const chain: any = {
    from(table: string) { calls.push(`from:${table}`); return chain; },
    select(columns: string) { calls.push(`select:${columns}`); return chain; },
    eq(column: string, value: unknown) { calls.push(`eq:${column}=${String(value)}`); return chain; },
    order(column: string) { calls.push(`order:${column}`); return chain; },
    limit(count: number) { calls.push(`limit:${count}`); return chain; },
    insert(values: Record<string, unknown>) { calls.push(`insert:${JSON.stringify(values)}`); return chain; },
    delete() { calls.push("delete"); return chain; },
    single() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
  };
  return { client: chain, calls };
}

test("a fact is trimmed, collapsed, and capped", () => {
  expect(normalizeUserFactDraft("  بحب   القهوة السادة ")).toBe("بحب القهوة السادة");
  expect(normalizeUserFactDraft("سطر\nجديد")).toBe("سطر جديد");
  expect(normalizeUserFactDraft("   ")).toBeNull();
  expect(normalizeUserFactDraft("س".repeat(400))?.length).toBe(USER_FACT_MAX_LENGTH);
});

test("reading facts only ever asks for the signed-in user's rows", async () => {
  const { client, calls } = fakeClient([
    { id: "fact-1", fact: "بحب القهوة السادة", created_at: "2026-12-09T10:00:00Z" },
  ]);
  const facts = await listUserFacts(USER_A, client);
  expect(calls).toContain("from:suly_user_facts");
  expect(calls).toContain(`eq:user_id=${USER_A}`);
  expect(calls.some((call) => call.includes(USER_B))).toBe(false);
  expect(facts).toEqual([{ id: "fact-1", fact: "بحب القهوة السادة", created_at: "2026-12-09T10:00:00Z" }]);
});

test("a new fact is written against the signed-in user, never another account", async () => {
  const { client, calls } = fakeClient([{ id: "fact-2", fact: "شغال على سولي", created_at: "2026-12-09T10:00:00Z" }]);
  const saved = await addUserFact(USER_A, "  شغال على سولي  ", client);
  expect(saved.id).toBe("fact-2");
  const insertCall = calls.find((call) => call.startsWith("insert:")) ?? "";
  expect(insertCall).toContain(`"user_id":"${USER_A}"`);
  expect(insertCall).toContain("\"fact\":\"شغال على سولي\"");
  expect(insertCall).not.toContain(USER_B);
});

test("an empty draft never reaches the server", async () => {
  const { client, calls } = fakeClient();
  await expect(addUserFact(USER_A, "   ", client)).rejects.toThrow("EMPTY_FACT");
  expect(calls.length).toBe(0);
});

test("deleting a fact is scoped to both the user and that fact", async () => {
  const { client, calls } = fakeClient();
  await deleteUserFact(USER_A, "fact-1", client);
  expect(calls).toContain("delete");
  expect(calls).toContain(`eq:user_id=${USER_A}`);
  expect(calls).toContain("eq:id=fact-1");
});
