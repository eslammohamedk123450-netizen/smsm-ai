// supabase/functions/ai-router/turn_guards_test.ts
//
// The router cannot be run in a test: it is a Deno.serve entry that talks to Supabase, a dozen
// providers and the network. So the only way to know a guard is in the path is to read the path, the
// way agent/loop_wiring_test.ts does for the review loop. Each assertion below is one of the two
// defects this file exists for, and each one is a regression a green unit test would not catch on its
// own: a guard that is correct and never called is a guard that is not there.
//
// Run with: deno test --allow-read supabase/functions/ai-router/turn_guards_test.ts

import { OWNED_SENTENCES, showsPressure } from "../_shared/turn_failure.ts";

const ROUTER = new URL("./index.ts", import.meta.url);

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function source(): Promise<string> {
  return await Deno.readTextFile(ROUTER);
}

Deno.test("wiring: admission is read from the profile row and refused before any work", async () => {
  // The three identity reads moved into agent/identity_gate.ts on 22 Dec so they could be issued
  // together. What this test holds is unchanged: the profile row is read for admitted_at, the
  // predicate is applied to it, the refusal travels as admission_required, and the whole thing runs
  // before the request is claimed. It reads both files now, because the guard and its call site no
  // longer live in one.
  const text = await source();
  const gate = await Deno.readTextFile(new URL("./agent/identity_gate.ts", import.meta.url));
  // The column has to be read at all, or the predicate has nothing to look at.
  // The lookup may grow columns; what it may never do is stop reading admitted_at.
  const profileSelect = gate.match(/\.select\("is_banned, full_name[^"]*"\)/)?.[0] ?? "";
  check(
    profileSelect.includes("admitted_at"),
    "the profile lookup does not read admitted_at, so the admission guard can only ever pass",
  );
  check(gate.includes("if (!isAdmittedProfile("), "an account that was never invited is not refused");
  check(
    gate.includes('code: "admission_required"'),
    "the refusal does not travel as admission_required, so the app and the bot cannot say it in words",
  );
  check(gate.includes("status: 403"), "the admission refusal is not a 403");
  // The refusal has to be acted on, not merely computed: the router returns it and stops.
  const guard = text.indexOf("const refusal = identityRefusal(identity);");
  check(guard > 0, "the router never asks whether the caller may be served");
  check(text.includes("if (refusal)"), "the refusal is computed and then ignored");
  // Order matters: the wall has to come before the claim, before any model is picked, and before a
  // single token is spent on the owner's keys.
  const claim = text.indexOf('supabase.rpc("suly_claim_ai_request"');
  const modelWork = text.indexOf("const mind = classifyIntent(latestUserMessage);");
  check(claim > 0 && modelWork > 0, "the claim or the intent step moved; this test can no longer see the order");
  check(guard < claim, "the admission guard runs after the request is claimed");
  check(guard < modelWork, "the admission guard runs after the turn has started working");
});

Deno.test("wiring: the daily cap is spent once per fresh turn, after the claim", async () => {
  const text = await source();
  // The call may sit behind the test-conversation exemption, so the shape checked here is the call
  // itself, not the line it starts on. What must never happen is the call disappearing.
  check(
    text.includes("await consumeDailyQuota("),
    "suly_consume_daily_quota is never called, so free means unlimited and it spends his keys",
  );
  // The exemption is only allowed to exist because a column says the conversation is a test one.
  if (text.includes("conversationIsTest")) {
    check(
      text.includes('.from("suly_conversations").select("id,is_test")'),
      "the quota is skipped for a conversation nothing checked, so every conversation could be free",
    );
  }
  const claim = text.indexOf('supabase.rpc("suly_claim_ai_request"');
  const quota = text.indexOf("await consumeDailyQuota(");
  const modelWork = text.indexOf("const mind = classifyIntent(latestUserMessage);");
  check(claim > 0 && quota > claim, "the cap is spent before the request is claimed, so a replay spends it twice");
  check(quota < modelWork, "the cap is checked after the turn has started working, so a refused turn still costs");
  // The kind is a message here: the image counter is spent where an image is generated.
  check(text.includes('"message",'), "the quota call does not name the kind it spends");
});

Deno.test("wiring: an image spends the image allowance where the picture is made", async () => {
  // Two doors produce a picture: the studio calls image-generator, the chat calls the router's own
  // media skill. Both have to spend the same counter, or one of them is unlimited.
  const generator = await Deno.readTextFile(
    new URL("../image-generator/index.ts", import.meta.url),
  );
  const studioCall = generator.indexOf("await consumeDailyQuota(");
  check(studioCall > 0, "the studio's image endpoint spends no image allowance");
  check(
    generator.slice(studioCall, studioCall + 400).includes('"image"'),
    "the studio spends a kind that is not the image allowance",
  );
  const existingAsset = generator.indexOf('if (existingAsset) {');
  check(
    existingAsset > 0 && studioCall > existingAsset,
    "the studio spends an image before checking whether this request already produced one",
  );
  check(
    generator.includes('"daily_image_quota_exceeded"'),
    "the studio's refusal does not name the image allowance, so the person reads a generic failure",
  );

  const text = await source();
  const chatImage = text.indexOf("const imageQuota = await consumeDailyQuota(");
  check(chatImage > 0, "a picture asked for in chat spends no image allowance");
  // It sits in the skill execution now, not in the pre-route's picture branch: the model chooses
  // media.image_generate, so the cap has to be where the call happens.
  check(
    text.slice(Math.max(0, chatImage - 300), chatImage).includes('skill.id === "media.image_generate"'),
    "the chat's image allowance is not tied to the picture skill",
  );
  check(
    text.slice(chatImage, chatImage + 500).includes('"image"'),
    "the chat spends a kind that is not the image allowance",
  );
  const ran = text.indexOf("const result = await skillRunner.runSkill(tool, input");
  const ranFallback = text.indexOf("await executeToolImplementation(tool, input)");
  const skillRuns = ran > 0 ? ran : ranFallback;
  check(skillRuns > 0 && chatImage < skillRuns, "the chat spends the image after the picture has been made");
  check(
    Boolean(OWNED_SENTENCES.daily_image_quota_exceeded),
    "the app and the bot have no sentence for a spent image allowance",
  );
});

Deno.test("wiring: a spent allowance keeps its own words, and an unreadable one is a failure", async () => {  const text = await source();
  // Both branches have to be the live conditions, not a placeholder that reads the same.
  check(
    text.includes('if (!quota.ok && quota.reason === "unavailable") {'),
    "an unreadable quota no longer stops the turn, so a failure of ours would spend on a cap nobody read",
  );
  check(
    text.includes("if (!quota.ok) {"),
    "a spent allowance no longer stops the turn, so the cap is a counter and not a cap",
  );
  check(
    text.includes('"daily_quota_exceeded"'),
    "a spent allowance is not named, so the person reads the pressure sentence for their own limit",
  );
  check(
    text.includes('"daily_quota_unavailable"'),
    "a quota that could not be read is not named as a failure, so the turn would go on and spend",
  );
  check(
    !showsPressure("daily_quota_exceeded"),
    "the spent-allowance code shows the pressure sentence instead of telling the person what happened",
  );
  check(
    showsPressure("daily_quota_unavailable"),
    "the unreadable-quota code speaks for itself, so a service failure would be blamed on the person",
  );
  check(
    Boolean(OWNED_SENTENCES.daily_quota_exceeded),
    "the app and the bot have no sentence for a spent allowance",
  );
  check(
    Boolean(OWNED_SENTENCES.admission_required),
    "the app and the bot have no sentence for an account that was never invited",
  );
});

Deno.test("wiring: a test conversation is exempt from the hourly allowance on the same narrow rule", async () => {
  const text = await source();
  // The exemption must be attached to the flag read from that conversation's own row.
  check(
    text.includes('.from("suly_conversations").select("id,is_test")'),
    "nothing reads is_test, so a test conversation cannot be told from his own",
  );
  const budget = text.indexOf('supabase.rpc("suly_service_user_request_budget"');
  check(budget > 0, "the hourly allowance is not checked at all, so one person can spend every key");
  const guardLine = text.slice(text.lastIndexOf("if (", budget), budget);
  check(
    guardLine.includes("!conversationIsTest"),
    "the hourly allowance does not exempt a test conversation, so the harness locks him out of his own bot",
  );
  const flag = text.indexOf("conversationIsTest = ");
  check(flag > 0 && flag < budget, "the test flag is read after the allowance is spent, so the exemption can never apply");
});

Deno.test("wiring: no card answers before the connector detection, because no card answers at all", async () => {
  const text = await source();
  // The two tests here used to hold gates in the right order: the product card and the identity card
  // had to check !detectedToolkitRequest so a connector request was run rather than described. Both
  // cards are out of the chat path now, so the property is that neither exists to swallow anything.
  for (const card of ["getSulyProductAnswer(", "getIdentityAnswer("]) {
    check(!text.includes(card), `${card} answers a turn again, so a connector request can be described instead of run`);
  }
  const detection = text.indexOf("const detectedConnectorRequest = ");
  check(detection > 0, "the connector detection is gone, so a request for work has no intent at all");
});
