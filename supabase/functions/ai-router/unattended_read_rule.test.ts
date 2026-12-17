// His rule, 17 December: a scheduled task has nobody present, so it may not open a connected
// account. These tests hold the two halves - which tools count as his accounts, and the refusal a
// name gets when it reaches execution anyway - and then hold the wiring, because a rule that is
// correct and not called is the failure this whole day was about.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CONNECTED_ACCOUNT_TOOLKITS,
  isConnectedAccountTool,
  UNATTENDED_CONNECTED_ACCOUNT_REFUSAL,
  unattendedConnectedAccountRefusal,
  withoutConnectedAccountTools,
} from "./unattended_read_rule.ts";

Deno.test("every door into his accounts is recognised", () => {
  for (const name of [
    "gmail.search",
    "gmail.send_message",
    "googledrive.search",
    "drive.list",
    "googlecalendar.list_events",
    "calendar.create_event",
    "github.search_code",
    "connected_app.read",
    "connected_app.read_multiple",
    "connected_app.write",
  ]) {
    assert(isConnectedAccountTool(name), `${name} reaches a connected account and was not recognised`);
  }
});

Deno.test("what is not an account of his stays available to a scheduled task", () => {
  for (const name of [
    "web.search",
    "connected_app.status",
    "document.part",
    "image.generate",
    "gmailx.fake",
    "reference.lookup",
    "",
  ]) {
    assertEquals(isConnectedAccountTool(name), false, `${name} was treated as a connected account`);
  }
});

Deno.test("the surface a scheduled task sees has none of them, and keeps the rest in order", () => {
  const surface = [
    { name: "web.search" },
    { name: "gmail.search" },
    { name: "document.part" },
    { name: "connected_app.read" },
    { name: "github.create_issue" },
    { name: "connected_app.status" },
  ];
  const unattended = withoutConnectedAccountTools(surface).map((tool) => tool.name);
  assertEquals(unattended, ["web.search", "document.part", "connected_app.status"]);
  // The attended surface is untouched: the rule is about nobody being present, not about the tool.
  assertEquals(withoutConnectedAccountTools([]), []);
});

Deno.test("a name that reaches execution unattended is refused, and the same name attended is not", () => {
  assertEquals(unattendedConnectedAccountRefusal("gmail.search", true), UNATTENDED_CONNECTED_ACCOUNT_REFUSAL);
  assertEquals(unattendedConnectedAccountRefusal("connected_app.read", true), UNATTENDED_CONNECTED_ACCOUNT_REFUSAL);
  assertEquals(unattendedConnectedAccountRefusal("gmail.search", false), null);
  assertEquals(unattendedConnectedAccountRefusal("web.search", true), null);
});

Deno.test("the sentence tells him what happened and that it is waiting for him", () => {
  assert(UNATTENDED_CONNECTED_ACCOUNT_REFUSAL.includes("الشيدويلر"), "it does not say where the task came from");
  assert(UNATTENDED_CONNECTED_ACCOUNT_REFUSAL.includes("هستنى"), "it does not say it is waiting for him");
  for (const value of ["sk-", "sbp_", "Bearer "]) {
    assertEquals(UNATTENDED_CONNECTED_ACCOUNT_REFUSAL.includes(value), false, "the refusal must carry no credential");
  }
});

Deno.test("the rule is wired where it can bite, not only written", async () => {
  let source = "";
  for (const path of ["supabase/functions/ai-router/index.ts", "/tmp/fix/supabase/functions/ai-router/index.ts"]) {
    try {
      const text = await Deno.readTextFile(path);
      if (text.includes("executeToolImplementation")) {
        source = text;
        break;
      }
    } catch {
      // try the next path
    }
  }
  assert(source.length > 0, "could not read index.ts, so this guard would prove nothing");
  assert(
    source.includes("return internalBrainCall ? withoutConnectedAccountTools(gated) : gated;"),
    "an unattended surface is no longer built without his accounts",
  );
  assert(
    source.includes("unattendedConnectedAccountRefusal(tool, internalBrainCall)"),
    "execution no longer refuses a connected-account tool for an unattended run",
  );
  assert(CONNECTED_ACCOUNT_TOOLKITS.length >= 4, "the four apps are the floor, not the whole list");
});
