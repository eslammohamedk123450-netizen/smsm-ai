// The connect link a turn hands back, tested at the one place that mints it.
// Only the network is faked: no request reaches the provider.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { connectReply, freshConnectLink, notConnectedTurnReply } from "./connect_link.ts";

type Stub = (url: string, body: Record<string, unknown> | null) => Response | Promise<Response>;

function withFetch(stub: Stub, run: () => Promise<void>) {
  const realFetch = globalThis.fetch;
  const seen: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    seen.push({ url, body });
    return Promise.resolve(stub(url, body));
  }) as typeof fetch;
  return run().finally(() => { globalThis.fetch = realFetch; }).then(() => seen);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// A fresh Response each time: a body can only be read once.
const authConfigs = () => json({ items: [{ id: "ac_1", is_composio_managed: true, status: "ACTIVE", toolkit: { slug: "gmail" } }] });

Deno.test("freshConnectLink: hands back the provider's own https sign-in link for this user", async () => {
  const seen = await withFetch(
    (url, body) => {
      if (url.includes("/auth_configs")) return authConfigs();
      if (url.includes("/connected_accounts/link")) {
        assertEquals(body?.user_id, "user-1");
        return json({ redirect_url: "https://backend.composio.dev/api/v3/s/link-abc", connected_account_id: "ca_9" });
      }
      return json({}, 404);
    },
    async () => {
      const url = await freshConnectLink("ck_test", "gmail", "user-1");
      assertEquals(url, "https://backend.composio.dev/api/v3/s/link-abc");
    },
  );
  assert(seen.some((call) => call.url.includes("/connected_accounts/link")), "the link is minted per call, not cached");
});

Deno.test("freshConnectLink: mints a separate link per user and never reuses one", async () => {
  let n = 0;
  const links: string[] = [];
  const seen = await withFetch(
    (url, body) => {
      if (url.includes("/auth_configs")) return authConfigs();
      if (url.includes("/connected_accounts/link")) {
        n += 1;
        links.push(String(body?.user_id));
        return json({ redirect_url: `https://backend.composio.dev/api/v3/s/link-${n}` });
      }
      return json({}, 404);
    },
    async () => {
      assertEquals(await freshConnectLink("ck_test", "gmail", "user-1"), "https://backend.composio.dev/api/v3/s/link-1");
      assertEquals(await freshConnectLink("ck_test", "gmail", "user-2"), "https://backend.composio.dev/api/v3/s/link-2");
    },
  );
  assertEquals(links, ["user-1", "user-2"]);
  assertEquals(seen.filter((call) => call.url.includes("/connected_accounts/link")).length, 2);
});

Deno.test("freshConnectLink: no link at all when the provider fails or answers with a foreign host", async () => {
  await withFetch(
    (url) => (url.includes("/auth_configs") ? authConfigs() : json({ error: "boom" }, 500)),
    async () => {
      assertEquals(await freshConnectLink("ck_test", "gmail", "user-1"), null);
    },
  );
  await withFetch(
    (url) => (url.includes("/auth_configs") ? authConfigs() : json({ redirect_url: "https://not-the-provider.example/x" })),
    async () => {
      assertEquals(await freshConnectLink("ck_test", "gmail", "user-1"), null);
    },
  );
  assertEquals(await freshConnectLink("", "gmail", "user-1"), null);
  assertEquals(await freshConnectLink("ck_test", "gmail", "  "), null);
});

Deno.test("connectReply: says it is not linked, carries the link only when there is one", () => {
  const withLink = connectReply("https://backend.composio.dev/api/v3/s/link-abc");
  assert(withLink.includes("https://backend.composio.dev/api/v3/s/link-abc"));
  assert(withLink.includes("مش مربوط"));
  assert(withLink.includes("تسجيل الدخول"));
  const without = connectReply(null);
  assert(!without.includes("http"), "a failed link must not put a placeholder in the reply");
  assert(without.includes("مش مربوط"));
  assert(without.includes("التطبيقات المتصلة"));
  // Nothing a person reads names the app, the provider or an internal id. The link is the
  // provider's own address, so the wording is checked with the url taken out.
  for (const text of [withLink, without]) {
    assert(!/gmail|composio|toolkit|auth_config/i.test(text.replace(/https?:\/\/\S+/g, "")), text);
  }
});

Deno.test("notConnectedTurnReply: the turn sends the skill's own sentence, so a paraphrase cannot drop the link", () => {
  const skillText = connectReply("https://backend.composio.dev/api/v3/s/link-abc");
  // Only the skill result reaches this function, never the planner's wording, and it is sent as is.
  assertEquals(notConnectedTurnReply("gmail_not_connected", skillText), skillText);
  assert(notConnectedTurnReply("gmail_not_connected", skillText)!.includes("https://backend.composio.dev/api/v3/s/link-abc"));
  // A skill that could not mint a link still gets the finished plain sentence, never a half one.
  const plain = notConnectedTurnReply("gmail_not_connected", "No mailbox is linked for this user.");
  assert(plain !== null && !plain.includes("http"), String(plain));
  assert(plain!.includes("التطبيقات المتصلة"));
  // Anything that is not a missing-app refusal keeps the normal path.
  assertEquals(notConnectedTurnReply("tool_failed", skillText), null);
  assertEquals(notConnectedTurnReply(undefined, skillText), null);
  // The same rule for another app: one mechanism, not a Gmail special case.
  assertEquals(notConnectedTurnReply("github_not_connected", skillText), skillText);
});
