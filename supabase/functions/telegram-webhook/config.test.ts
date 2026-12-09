import { bootStatus, readConfig, readiness } from "./config.ts";
import { assertEquals } from "./test_support.ts";

const env = (values: Record<string, string>) => (key: string) => values[key];

const wired = {
  SUPABASE_URL: "https://project.supabase.co/",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "  service-role-key  ",
  TELEGRAM_BOT_TOKEN: "123:token",
  TELEGRAM_WEBHOOK_SECRET: "secret",
};

Deno.test("the service role key comes from the function's own environment", () => {
  const config = readConfig(env(wired));
  // A deployed function is handed both of these by the platform; nothing is
  // fetched from a vault at runtime.
  assertEquals(config.supabaseUrl, "https://project.supabase.co");
  assertEquals(config.serviceRoleKey, "service-role-key");
});

Deno.test("readiness answers in booleans and never repeats a value", () => {
  const checks = readiness(readConfig(env(wired)));
  assertEquals(checks, {
    supabase_url: true,
    anon_key: true,
    service_role_key: true,
    bot_token: true,
    webhook_secret: true,
  });
  const text = JSON.stringify(checks);
  assertEquals(text.includes("service-role-key"), false);
  assertEquals(text.includes("123:token"), false);
});

Deno.test("a missing service role key is named at boot, not at the first message", () => {
  const { SUPABASE_SERVICE_ROLE_KEY: _omitted, ...rest } = wired;
  const status = bootStatus(readConfig(env(rest)));
  assertEquals(status.configured, false);
  assertEquals(status.missing, ["SUPABASE_SERVICE_ROLE_KEY"]);
  assertEquals(readiness(readConfig(env(rest))).service_role_key, false);
});

Deno.test("without a bot token the server side is still complete", () => {
  const { TELEGRAM_BOT_TOKEN: _omitted, ...rest } = wired;
  const config = readConfig(env(rest));
  const status = bootStatus(config);
  assertEquals(status.missing, ["TELEGRAM_BOT_TOKEN"]);
  assertEquals(readiness(config).service_role_key, true);
});
