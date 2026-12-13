import {
  createCodeLinking,
  MAX_CODE_FAILURES,
  normalizeLinkCode,
} from "./code_link.ts";
import { sha256Hex } from "./store.ts";
import { assertEquals, assert } from "./test_support.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TELEGRAM_USER_ID = 777001;
const CHAT_ID = 555001;

Deno.test("a code is read however a phone keyboard types it", () => {
  assertEquals(normalizeLinkCode("A2B3C4"), "A2B3C4");
  // The first live code the database minted was five characters (E39CQ); the bot takes it.
  assertEquals(normalizeLinkCode("E39CQ"), "E39CQ");
  assertEquals(normalizeLinkCode("e39cq"), "E39CQ");
  assertEquals(normalizeLinkCode("a2b3c4"), "A2B3C4");
  assertEquals(normalizeLinkCode(" A2B-3C4 "), "A2B3C4");
  assertEquals(normalizeLinkCode("A2B 3C4"), "A2B3C4");
  // Not codes: wrong length, or a symbol the alphabet does not have.
  assertEquals(normalizeLinkCode("A2B3"), null, "four is too short to be a code");
  assertEquals(normalizeLinkCode("A2B3C4D"), null);
  assertEquals(normalizeLinkCode("A2B3C0"), null, "0 is not in the alphabet");
  assertEquals(normalizeLinkCode("A2B3CI"), null, "I is not in the alphabet");
  assertEquals(normalizeLinkCode("ازيك يا صاحبي"), null);
  assertEquals(normalizeLinkCode(null), null);
});

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

function makeLinking(options: {
  liveCode?: string;
  row?: { used_at?: string | null; expires_at?: string } | null;
  lockedMinutes?: number;
  failures?: number;
} = {}) {
  const calls: Call[] = [];
  let clock = 1_800_000_000_000;
  const linking = createCodeLinking({
    url: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    now: () => clock,
    fetchImpl: async (url, init) => {
      const method = String(init?.method ?? "GET");
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, method, body });
      if (url.includes("/telegram_code_attempts")) {
        if (method === "GET") {
          return Response.json([{
            failures: options.failures ?? 0,
            window_started_at: new Date(clock - 60_000).toISOString(),
            locked_until: options.lockedMinutes
              ? new Date(clock + options.lockedMinutes * 60_000).toISOString()
              : null,
          }]);
        }
        return new Response("", { status: 201 });
      }
      if (url.includes("/telegram_link_codes")) {
        if (method === "PATCH") {
          const hash = /code_hash=eq\.([a-f0-9]+)/.exec(url)?.[1] ?? "";
          const wanted = options.liveCode
            ? await sha256Hex(options.liveCode)
            : "";
          return Response.json(hash === wanted ? [{ user_id: USER_ID }] : []);
        }
        return Response.json(options.row ? [options.row] : []);
      }
      if (url.includes("/telegram_links")) {
        return new Response("", { status: 201 });
      }
      return Response.json({}, { status: 404 });
    },
  });
  return { linking, calls, advance: (ms: number) => { clock += ms; } };
}

Deno.test("a good code links the account, once", async () => {
  const { linking, calls } = makeLinking({ liveCode: "A2B3C4" });
  const outcome = await linking.redeem({
    telegramUserId: TELEGRAM_USER_ID,
    chatId: CHAT_ID,
    code: "A2B3C4",
  });
  assertEquals(outcome, { kind: "linked", userId: USER_ID });
  const link = calls.find((call) =>
    call.method === "POST" && call.url.includes("/telegram_links")
  );
  assert(link, "the link row is written");
  assertEquals(link!.body.user_id, USER_ID);
  assertEquals(link!.body.telegram_user_id, TELEGRAM_USER_ID);
  const claim = calls.find((call) => call.method === "PATCH");
  assert(claim, "the code is claimed, not merely read");
  assert(claim!.url.includes("used_at=is.null"), "only an unused code can be claimed");
  assert(claim!.url.includes("expires_at=gt."), "only an unexpired code can be claimed");
});

Deno.test("an expired code says so and costs no attempt", async () => {
  const { linking, calls } = makeLinking({
    liveCode: "ZZZZZZ",
    row: {
      used_at: null,
      expires_at: new Date(1_799_999_000_000).toISOString(),
    },
  });
  const outcome = await linking.redeem({
    telegramUserId: TELEGRAM_USER_ID,
    chatId: CHAT_ID,
    code: "A2B3C4",
  });
  assertEquals(outcome, { kind: "expired" });
  assertEquals(
    calls.some((call) =>
      call.method === "POST" && call.url.includes("/telegram_code_attempts")
    ),
    false,
    "a real code that ran out is not a wrong guess",
  );
});

Deno.test("a used code says so and costs no attempt", async () => {
  const { linking } = makeLinking({
    row: {
      used_at: new Date(1_800_000_000_000).toISOString(),
      expires_at: new Date(1_800_000_600_000).toISOString(),
    },
  });
  const outcome = await linking.redeem({
    telegramUserId: TELEGRAM_USER_ID,
    chatId: CHAT_ID,
    code: "A2B3C4",
  });
  assertEquals(outcome, { kind: "used" });
});

Deno.test("a wrong code counts an attempt and says how many are left", async () => {
  const { linking, calls } = makeLinking({ failures: 2 });
  const outcome = await linking.redeem({
    telegramUserId: TELEGRAM_USER_ID,
    chatId: CHAT_ID,
    code: "A2B3C4",
  });
  assertEquals(outcome, { kind: "unknown", remaining: MAX_CODE_FAILURES - 3 });
  const write = calls.find((call) =>
    call.method === "POST" && call.url.includes("/telegram_code_attempts")
  );
  assert(write, "the failure is recorded so a restart does not reset it");
  assertEquals(write!.body.failures, 3);
});

Deno.test("a locked chat is refused before any code is even looked at", async () => {
  const { linking, calls } = makeLinking({ lockedMinutes: 7 });
  const outcome = await linking.redeem({
    telegramUserId: TELEGRAM_USER_ID,
    chatId: CHAT_ID,
    code: "A2B3C4",
  });
  assertEquals(outcome, { kind: "locked", minutes: 7 });
  assertEquals(
    calls.some((call) => call.method === "PATCH"),
    false,
    "no claim is attempted while the chat is locked",
  );
});
