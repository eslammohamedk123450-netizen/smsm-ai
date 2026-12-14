import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isSingleAddress, sendMail } from "./email_send.ts";

const noEnv = { get: () => undefined };

function vault(keys: Record<string, string>) {
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (fn === "suly_service_vault_list") {
        return Promise.resolve({
          data: Object.keys(keys).map((slot) => ({
            slot_key: slot,
            label: `${slot} — owner@example.com`,
            allowed_actions: ["read"],
            max_uses: 100,
            uses_count: 0,
            has_value: true,
            created_at: "2026-12-13T00:00:00Z",
            updated_at: "2026-12-13T00:00:00Z",
            last_used_at: null,
            description: null,
          })),
          error: null,
        });
      }
      const slot = String(args.p_slot_key);
      return Promise.resolve(keys[slot] ? { data: keys[slot], error: null } : { data: null, error: { message: "secret_missing" } });
    },
  };
}

const message = {
  to: "owner@example.com",
  subject: "تقرير",
  text: "ده التقرير اللي طلبته.",
};

Deno.test("mail: one plain address is a recipient, anything else is not", () => {
  assertEquals(isSingleAddress("a@b.co"), true);
  assertEquals(isSingleAddress("a@b.co, c@d.co"), false);
  assertEquals(isSingleAddress("a@b.co\nbcc@evil.co"), false);
  assertEquals(isSingleAddress("not-an-address"), false);
  assertEquals(isSingleAddress(""), false);
});

Deno.test("mail: one message, one recipient, and the key stays in the request", async () => {
  const seen: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const result = await sendMail({
    client: vault({ resend: "re-key" }),
    userId: "user-1",
    ...message,
    env: noEnv,
    fetchImpl: (input, init) => {
      seen.push({
        url: String(input),
        auth: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return Promise.resolve(new Response(JSON.stringify({ id: "mail-1" }), { status: 200 }));
    },
  });

  assertEquals(result, { ok: true, id: "mail-1" });
  assertEquals(seen.length, 1);
  assertEquals(seen[0].url, "https://api.resend.com/emails");
  assertEquals(seen[0].auth, "Bearer re-key");
  assertEquals(seen[0].body.to, ["owner@example.com"]);
  assertEquals(seen[0].body.from, "Solina <solina@send.solina.suly.cloud>");
  assertEquals(JSON.stringify(seen[0].body).includes("re-key"), false);
});

Deno.test("mail: no key is a configuration answer, not a send", async () => {
  let called = 0;
  const result = await sendMail({
    client: vault({}),
    userId: "user-1",
    ...message,
    env: noEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });
  assertEquals(result, { ok: false, code: "key_missing" });
  assertEquals(called, 0);
});

Deno.test("mail: an unverified domain is reported as itself, not as a broken key", async () => {
  const result = await sendMail({
    client: vault({ resend: "re-key" }),
    userId: "user-1",
    ...message,
    env: noEnv,
    fetchImpl: () =>
      Promise.resolve(new Response(JSON.stringify({ message: "The domain is not verified" }), { status: 403 })),
  });
  // The provider's own words name the domain, so the answer is the domain, not a dead key.
  assertEquals(result, { ok: false, code: "domain_unverified" });
});

Deno.test("mail: a provider refusal of the domain on a valid key is its own code", async () => {
  const result = await sendMail({
    client: vault({ resend: "re-key" }),
    userId: "user-1",
    ...message,
    env: noEnv,
    fetchImpl: () =>
      Promise.resolve(new Response(JSON.stringify({ message: "Domain is not verified" }), { status: 422 })),
  });
  assertEquals(result, { ok: false, code: "domain_unverified" });
});

Deno.test("mail: a message with no body is refused before any request", async () => {
  let called = 0;
  const result = await sendMail({
    client: vault({ resend: "re-key" }),
    userId: "user-1",
    to: "owner@example.com",
    subject: "بدون نص",
    env: noEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });
  assertEquals(result, { ok: false, code: "invalid_message" });
  assertEquals(called, 0);
});

Deno.test("mail: two recipients in one string are refused, so nothing becomes a mailing", async () => {
  const result = await sendMail({
    client: vault({ resend: "re-key" }),
    userId: "user-1",
    to: "a@b.co, c@d.co",
    subject: "مرحبا",
    text: "نص",
    env: noEnv,
  });
  assertEquals(result, { ok: false, code: "invalid_message" });
});
