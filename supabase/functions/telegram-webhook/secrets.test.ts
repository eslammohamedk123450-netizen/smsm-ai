import { resolveChannelSecrets } from "./secrets.ts";
import { readConfig } from "./config.ts";
import { assert, assertEquals } from "./test_support.ts";

const baseEnv = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
};

function recorder(payload: Record<string, string | null>) {
  const calls: { url: string; body: string }[] = [];
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: String(init?.body ?? "") });
    const name = JSON.parse(String(init?.body ?? "{}")).p_name as string;
    const value = payload[name];
    if (value === null || value === undefined) {
      return Promise.resolve(new Response("null", { status: 200 }));
    }
    return Promise.resolve(Response.json(value));
  };
  return { calls, fetchImpl };
}

Deno.test("both secrets are read from the vault when no env var is set", async () => {
  const { calls, fetchImpl } = recorder({
    "telegram-bot-token": "111:from-vault",
    "telegram-webhook-secret": "hook-from-vault",
    "telegram-owner-account":
      "f980820b-f59d-453c-9df8-2b9afc695c74|owner@example.com",
  });
  const { config, sources } = await resolveChannelSecrets(
    readConfig((key) => baseEnv[key as keyof typeof baseEnv]),
    { fetchImpl },
  );
  assertEquals(config.botToken, "111:from-vault");
  assertEquals(config.webhookSecret, "hook-from-vault");
  assertEquals(sources, {
    botToken: "vault",
    webhookSecret: "vault",
    ownerAccount: "vault",
  });
  assertEquals(calls.length, 3);
  assert(
    calls[0].url.endsWith("/rest/v1/rpc/telegram_channel_secret"),
    `unexpected url ${calls[0].url}`,
  );
  assertEquals(calls[0].body, '{"p_name":"telegram-bot-token"}');
});

Deno.test("an environment variable wins and the vault is not called for it", async () => {
  const { calls, fetchImpl } = recorder({
    "telegram-bot-token": "111:from-vault",
    "telegram-webhook-secret": "hook-from-vault",
    "telegram-owner-account":
      "f980820b-f59d-453c-9df8-2b9afc695c74|owner@example.com",
  });
  const { config, sources } = await resolveChannelSecrets(
    readConfig((key) =>
      ({
        ...baseEnv,
        TELEGRAM_BOT_TOKEN: "111:from-env",
      })[key as keyof typeof baseEnv | "TELEGRAM_BOT_TOKEN"]
    ),
    { fetchImpl },
  );
  assertEquals(config.botToken, "111:from-env");
  assertEquals(sources.botToken, "environment");
  assertEquals(sources.webhookSecret, "vault");
  assertEquals(calls.length, 2);
});

Deno.test("a vault that cannot be read leaves the channel unconfigured, not crashed", async () => {
  const lines: string[] = [];
  const { config, sources } = await resolveChannelSecrets(
    readConfig((key) => baseEnv[key as keyof typeof baseEnv]),
    {
      fetchImpl: () => Promise.resolve(new Response("boom", { status: 500 })),
      log: (line) => lines.push(line),
    },
  );
  assertEquals(config.botToken, null);
  assertEquals(config.webhookSecret, null);
  assertEquals(sources, {
    botToken: "missing",
    webhookSecret: "missing",
    ownerAccount: "missing",
  });
  assertEquals(lines.length, 3);
  assertEquals(lines[0].includes("boom"), true);
});
