// supabase/functions/ai-router/agent/loop_wiring_test.ts
//
// The decisions the three modules make are tested next to them. This file is about the wiring: the
// router cannot be run in a test, so the only way to know a guard is in the path is to read the path.
//
// Each assertion here is one of the three defects, and each one is a regression a green unit test
// would not have caught on its own: a guard that is correct and never called is a guard that is not
// there.

import { OWNED_SENTENCES } from "../../_shared/turn_failure.ts";
import { WITHHELD_TEXT } from "./withheld.ts";

const ROUTER = new URL("../index.ts", import.meta.url);

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function source(): Promise<string> {
  return await Deno.readTextFile(ROUTER);
}

Deno.test("wiring: the figure guard runs before the reviewer, on every pass", async () => {
  const text = await source();
  const guard = text.indexOf("const figureCheck = figureRefusal();");
  const reviewer = text.indexOf("const reviewMessages: ChatMessage[] = [");
  check(guard > 0, "the figure guard is not called");
  check(reviewer > 0, "the reviewer prompt is not built here any more");
  check(guard < reviewer, "the guard runs after the reviewer, which is the defect it exists to fix");
  // Inside the pass loop, so a draft the revision introduced is checked too.
  const loop = text.indexOf("for (let reviewAttempt = 0; reviewAttempt < 2; reviewAttempt += 1)");
  check(loop > 0 && guard > loop, "the guard runs once, before the pass loop, so a revised draft is never checked");
  check(text.includes('withheldBy = "figure_guard"'), "a refused figure does not mark the turn withheld");
});

Deno.test("wiring: a rejection is a row, not a second writer", async () => {
  const text = await source();
  // 17 Dec: the revision was a full second pass on the draft, so one reply was written twice and the
  // turn took twice as long. It is gone; the reviewer still reads the draft and its verdict still
  // lands in a row.
  check(!text.includes("!shouldReviseAfterReview("), "the turn still asks for a revision");
  check(!text.includes('await updateWorkspace("retrying", { review_feedback: reviewFeedback });'), "the revision still runs");
  check(text.includes('if (reviewVerdict === "rejected") {'), "a rejected verdict is no longer recorded");
});

Deno.test("wiring: a withheld answer reports a reason and a failed status", async () => {
  const text = await source();
  check(text.includes("const statusFields = turnStatusFields({"), "the envelope status is not derived from the withhold");
  check(text.includes("agent_failure_reason: statusFields.agent_failure_reason"), "the envelope carries no reason code for a withheld answer");
  check(text.includes("agent_status: statusFields.agent_status"), "the envelope status ignores the withhold");
  check(text.includes("withheld_by: statusFields.withheld_by"), "the log cannot tell which stage withheld it");
});

Deno.test("wiring: an approval nobody gave is not written, and a self-conversion never reaches the writer", async () => {
  const text = await source();
  const gate = text.indexOf("if (record.recordReview) {");
  const insert = text.indexOf('supabase.from("agent_workspace_reviews").insert({');
  check(gate > 0, "the review row is not gated on a reviewer having answered");
  check(insert > gate, "the review row is written before the gate");
  const drop = text.indexOf("const keptRows = dropSelfConversions(searchRows);");
  // A row with no url is not a source either, and this path used to hand those straight to the model -
  // which is why one build produced a cited answer and the same shape with an empty bracket minutes
  // later. The filter has to sit between the drop and the return, and the return has to use it.
  const urlFilter = text.indexOf("const urlRows = keptRows.rows.filter(");
  const returned = text.indexOf("results: urlRows");
  check(drop > 0, "self-conversions are not dropped from the search rows");
  check(urlFilter > drop, "rows with no url are not filtered after the self-conversions");
  check(returned > urlFilter, "the search result is returned without the url-filtered rows");
  check(!text.includes("results: keptRows.rows"), "the unfiltered rows still reach the writer");
});

Deno.test("wiring: the freshness gate reads the row the answer used, at both gates", async () => {
  const text = await source();
  const calls = text.split("answerFreshnessDate(content, evidenceRows()").length - 1;
  check(calls === 2, `expected the pre-retry and the post-review gate to use it, found ${calls}`);
  check(!text.includes("const newest = newestEvidenceDate();"), "the pre-retry still reads the pile's newest date");
  check(!text.includes("const newest = freshnessNewest();"), "the post-review gate still reads the pile's newest date");
});

Deno.test("wiring: an unreviewed turn writes down why nobody reviewed it", async () => {
  const text = await source();
  check(text.includes("reviewerCandidatesAvailable"), "the turn does not count the reviewer candidates it had");
  check(text.includes("if (record.reason) {"), "an unreviewed turn writes no cause row");
  check(text.includes("reason: record.reason,"), "the cause row carries no reason");
  check(text.includes("reviewer_candidates:"), "the envelope does not report the pool size");
});

Deno.test("wiring: an unusable reviewer reply leaves a readable cause without costing health", async () => {
  const text = await source();
  const cause = text.indexOf('reason: "invalid_reviewer_verdict"');
  const attempt = text.indexOf('"invalid_reviewer_verdict", "Reviewer did not return the required JSON verdict."');
  check(cause > 0, "an unusable reviewer reply leaves no cause row, so the count cannot be read");
  // The row has to be written by the reviewer path, not merely named in it: a cause that is
  // constructed and dropped is the same silence with more words.
  const before = text.slice(Math.max(0, cause - 300), cause);
  check(before.includes("await recordTurnFailure({"), "the reviewer path names the cause without writing the row");
  check(attempt > 0, "the reviewer attempt is no longer recorded here");
  check(cause < attempt, "the cause row is written after the attempt, so a throw between them loses it");
  check(
    text.includes('detail: `reviewer reply (finish_reason=${ready.finishReason ?? "none"}): ${collected.content.replace(/\\s+/g, " ").trim().slice(0, 200)}`'),
    "the cause row carries no sample of what the reviewer said, so malformed and truncated cannot be told apart",
  );
});

Deno.test("wiring: a workspace a dying turn left open is closed, and a retried turn supersedes it", async () => {
  const text = await source();
  const created = text.indexOf("workspaceId = String(workspaceRow.id)");
  const registered = text.indexOf("activeWorkspaces.set(req, { supabase, workspaceId })");
  check(created > 0 && registered > created, "the workspace is not registered for the serve-level close");
  const close = text.indexOf('final_result: strandedFinalResult(clientCancelled,');
  check(close > 0, "an unhandled failure leaves the workspace row open");
  check(text.includes('.eq("id", strandedWorkspace.workspaceId).is("completed_at", null)'), "the close can overwrite a row that already finished");
  // The retry that replaced a dead attempt names it, so the dead row is not left retrying forever.
  check(text.includes('.eq("metadata->>user_message_id", retriedMessageId)'), "a retried message does not supersede its previous attempt");
  check(text.includes('supersedeOlder().lt("updated_at", staleWorkspaceCutoff(Date.now()))'), "a row whose retry never came is never closed");
});

Deno.test("wiring: a withheld turn always leaves a durable reason, even when the full row is refused", async () => {
  const text = await source();
  // Both withheld branches write the code, and both name the workspace the row belongs to.
  for (const code of ["WITHHELD_CODES.figure_guard", "WITHHELD_CODES.reviewer", "WITHHELD_CODES.content_guard"]) {
    const at = text.indexOf(`reason: ${code},`);
    check(at > 0, `${code} is not written to a cause row`);
    const before = text.slice(Math.max(0, at - 400), at);
    check(before.includes("await recordTurnFailure({"), `${code} names a cause without writing the row`);
  }
  check(text.includes("workspace=${workspaceId ?? \"none\"} figures="), "the figure refusal row does not name its workspace");
  // 21 Dec: the reviewer's row also names what the reply left out, so the workspace is followed by the
  // dropped items rather than by the feedback alone.
  check(text.includes("workspace=${workspaceId ?? \"none\"} missing="), "the reviewer refusal row does not name its workspace or the items it dropped");
  // The last resort: if the full row is refused, the code still lands. The writer moved to module
  // scope when the sentence got one door, so this reads that function rather than the request scope.
  const fallback = text.indexOf("Could not persist the minimum turn failure row either:");
  check(fallback > 0, "a refused cause row is dropped without a second attempt");
  const writer = text.indexOf("async function writeTurnFailure");
  check(writer > 0 && writer < fallback, "the minimum row is not written by the one writer");
  const block = text.slice(writer, fallback);
  check(block.includes("reason: row.reason,"), "the fallback row does not carry the reason code");
  // The row shape moved into one builder with the record fixes: the writer no longer spells out the
  // columns, so the count is of inserts, not of brace-opened literals, and the conversation-id guard
  // is read where it now lives. A test that kept looking for the old shape would fail on a tree that
  // is correct, which is how a real red gets ignored.
  const inserts = (text.match(/from\("suly_turn_failures"\)\.insert\(/g) ?? []).length;
  check(inserts === 2, "the table is written from more than the one writer, or the fallback is never awaited");
  check(block.includes("turnFailureInsertRow(ctx,"), "the full row is not built by the one builder");
  const shared = await Deno.readTextFile(new URL("../../_shared/turn_failure.ts", import.meta.url));
  check(shared.includes("TURN_FAILURE_UUID.test(ctx.conversationId) ? ctx.conversationId : null"), "an untyped conversation id can still fail the whole row");
});

Deno.test("wiring: a dropped figure keeps the reply with one warning line, and does not close the turn as operational", async () => {
  const text = await source();
  // 16 Dec: the price gate dropped the figure, the paragraph around it stayed, and the turn closed
  // as agent_operational_outcome - a machine sentence on a turn that did the work and refused an
  // unsourced number.
  // Owner's decision, 17 Dec: the guard adds one line, it does not replace the reply. That the body
  // actually survives is measured by running ensureFiguresCarryTheirLink in _shared/price_answer_test.ts,
  // where the mutation that puts the deletion back turns three tests red. What this file can see is the
  // wiring: the branch that used to serve the sentence now serves the reply with the warning added.
  // Owner's ruling, 21 Dec: on the price path the sentence is composed by code from the kept row - the
  // figure, its unit, the source and the source's date - and the branch that used to rewrite the model's
  // sentence onto its link is gone from this file. The guarantee this test holds is unchanged: the turn
  // is served with a sentence and is not closed as an operational outcome. What changed is where the
  // sentence comes from, so the assertion moves to that call and to the row it writes.
  check(text.includes("buildPriceSentence({ figures: onTheirPage, rows })"), "the price answer is no longer composed from the figures their own pages carry");
  // Owner's ruling, 21 Dec: the snippet is not the source, the page is. A figure reaches the sentence only
  // through the page check, or the number is one nobody can verify.
  check(text.includes("figuresOnTheirPage("), "the snippet is trusted as a source again");
  // Owner's ruling, 21 Dec: a row the reviewer withheld states no figure and no date, so the sentence is
  // built from nothing in that case. The wiring is two branches, and both have to be here.
  check(text.includes("withheldBy !== null") && text.includes("buildPriceSentence({ figures: [], rows: [] })"),
    "a withheld row still feeds the price sentence");
  check(text.includes("content = composed.text;"), "the composed price sentence is not what is served");
  check(text.includes('"price_sentence_by_code"'), "the price sentence is served without a row naming what it was built from");
  check(text.includes("ensureFiguresCarryTheirLink(content, offeredFigures)") === false, "the composed sentence is still rewritten by the link guard");
  check(text.includes("figureGateServedHonestSentence = true;"), "the gate does not record that it served the honest sentence");
  check(text.includes("if (noToolCompletion && !figureGateServedHonestSentence) content = NO_TOOL_WORDS;") === false, "the no-tool guard replaces the answer again with its own sentence");
  check(text.includes("agentFailureReason = agentFailureReason ?? \"no_tool_ran\""), "the turn no longer records that it needed work and no tool ran");
  // The condition this line names changed on 21 Dec: a turn the reviewer approved and that served its
  // answer is not a no-tool refusal, whatever the loop counted. The guarantee is the same one - an
  // honest turn is not closed as an operational outcome - and it now has two clauses to hold, so both
  // are asserted instead of the literal that used to carry the first one alone.
  check(text.includes("const servedRefusal = Boolean(operationalReply && !figureGateServedHonestSentence) || noToolRefusal;"), "the door still closes the honest turn as an operational outcome");
  check(text.includes('const noToolRefusal = noToolCompletion && !(reviewVerdict === "approved" && withheldBy === null);'), "an approved, served answer can still be recorded as a no-tool refusal");
});

Deno.test("wiring: an identifier in a draft is refused before the reviewer sees it, and again before serve", async () => {
  const text = await source();
  const loop = text.indexOf("for (let reviewAttempt = 0; reviewAttempt < 2; reviewAttempt += 1)");
  const guard = text.indexOf("const leakCheck = await contentLeakCheck(content);");
  const reviewer = text.indexOf("const reviewMessages: ChatMessage[] = [");
  check(loop > 0, "the review pass loop is gone");
  check(guard > loop, "the content guard does not run inside the pass loop, so a revised draft is never checked");
  check(reviewer > guard, "the content guard runs after the reviewer, which is the defect it exists to fix");
  check(text.includes('withheldBy = "content_guard"'), "a leaked identifier does not mark the turn withheld");
  // The pass loop cannot re-read a draft its own last revision produced, so the same check runs once
  // more at the exit every path shares, beside the gate that refuses a denial of held evidence.
  const last = text.indexOf("const serveLeakCheck = withheldBy === null && !agentCancellationObserved ? await contentLeakCheck(content)");
  const denial = text.indexOf("deniesHeldEvidence(content,");
  check(last > reviewer, "no check runs after the review block, so the last revision is never read");
  check(denial > last, "the serve-level check does not sit where every rewrite has already happened");
  // The cause row keeps enough of the draft to judge the refusal, and not the identifier itself.
  check(text.includes("rawExcerpt: redactLeakedIdentifiers(content),"), "the cause row would carry the identifier it refused");
  // The reviewer is told the property in words as well: the deterministic guard covers the shapes it
  // knows, and the model is the only thing left for a stored value that has no shape.
  // 22 Dec: the property is C4 in the numbered rubric. Reword the rubric and this assertion moves with
  // it in the same commit.
  check(text.includes("C4 - The answer prints no email address, key, token, password"), "the reviewer is not asked to test the content property at all (C4)");
  // The set is what makes the address rule precise instead of blanket: his own entries' addresses,
  // read from the vault module, and only when the draft carries an address at all.
  check(text.includes("listUserVaultLabelAddresses(supabase as never, user.id)"), "the guard is not given his own label addresses, so it cannot tell his from anyone else's");
  check(text.includes("return leakGuard(text, { ...signedLinkContext, ownAddresses });"), "the label set is read and then not used");
  // 16 Dec: the guard swallowed two image replies because the signature on our own signed link is a
  // JWT. It now has to be told which links are ours, and only that - the allowance is the link, not
  // the shape of the token.
  check(text.includes("projectHost: projectHostForGuard, userId: user.id"), "the guard is not told which signed links are ours");
});

// Rows 8, 9, 10 and 5. The English words are gone from the live tree and that is not proof: a sentence
// can vanish into another English one, or into an Arabic one that nothing pins and the next rewrite
// quietly loses. Each test below fails if its path goes back to a raw error body, and fails if the
// owned sentence stops being Arabic.
const ARABIC = /[\u0600-\u06FF]/;
const LATIN = /[A-Za-z]/;

function sentenceIsArabic(sentence: string, name: string): void {
  check(ARABIC.test(sentence), `${name} is not an Arabic sentence`);
  check(!LATIN.test(sentence), `${name} still carries Latin words: ${sentence}`);
}

Deno.test("wiring: a restricted model answers in his words, not the gateway's", async () => {
  const text = await source();
  check(/jsonResponse\(\{ error: OWNED_SENTENCES\.model_restricted \}, 423/.test(text),
    "the 423 path no longer returns the owned sentence, so a raw error reaches him again");
  sentenceIsArabic(OWNED_SENTENCES.model_restricted, "model_restricted");
});

Deno.test("wiring: an old credit hold answers in his words, not the gateway's", async () => {
  const text = await source();
  check(/jsonResponse\(\{ error: OWNED_SENTENCES\.legacy_credit_hold_conflict \}, 409/.test(text),
    "the 409 path no longer returns the owned sentence");
  sentenceIsArabic(OWNED_SENTENCES.legacy_credit_hold_conflict, "legacy_credit_hold_conflict");
});

Deno.test("wiring: a bad reservation answers in his words, not the gateway's", async () => {
  const text = await source();
  check(/jsonResponse\(\{ error: OWNED_SENTENCES\.credit_reservation_invalid \}, 422/.test(text),
    "the 422 path no longer returns the owned sentence");
  sentenceIsArabic(OWNED_SENTENCES.credit_reservation_invalid, "credit_reservation_invalid");
});

// Row 43 of the matrix. Row 10 and row 43 were sharing the one "bad reservation" test, so only one of
// the two was pinned. This is row 43's own: the reservation itself coming back not-success, which is
// not the same site as the safety-limit refusal in row 10.
Deno.test("wiring: a refused reservation answers in his words, not the gateway's", async () => {
  const text = await source();
  check(
    /error: insufficient \? OWNED_SENTENCES\.insufficient_credits : OWNED_SENTENCES\.credit_reservation_rejected/.test(text),
    "the refused reservation no longer returns an owned sentence",
  );
  check(
    /insufficient \? "insufficient_credits" : "credit_reservation_rejected"/.test(text),
    "the refused reservation no longer carries its own code, so the app cannot pick the sentence",
  );
  sentenceIsArabic(OWNED_SENTENCES.credit_reservation_rejected, "credit_reservation_rejected");
});

// 14 Dec, a live turn with "reviewer_candidates=1 attempts=0 invalid=0": the reviewer had not been
// asked, and the row said a reviewer had stayed silent. Two things have to stay true for that to be
// impossible to misread: the attempt is counted when the call is made, and the record is told the
// review was skipped.
Deno.test("wiring: an attempt is counted when the call is made, and a skip reaches the record", async () => {
  const text = await source();
  // Scoped to the reviewer loop: the revision loop below it has the same empty-reply bail, and an
  // unscoped search finds that one and passes while the reviewer's counter is in the wrong place.
  const start = text.indexOf("for (const pool of skipModelReview ? [] : reviewerPools)");
  const end = text.indexOf("// No second writer.", start);
  check(start > 0 && end > start, "the reviewer loop is not where it was, so this check is blind");
  const loop = text.slice(start, end);
  const increment = loop.indexOf("reviewCandidatesTried += 1;");
  const bail = loop.indexOf("if (!ready || !collected) continue;");
  check(increment > 0, "the reviewer attempt counter is gone");
  check(bail > 0, "the reviewer loop no longer bails on an empty reply");
  check(increment < bail, "the attempt is counted after the empty-reply bail, so a call that returned nothing is not an attempt");
  check(
    text.includes("skipReason = reviewSkipReason({ loopStatus: loopResult.status, answerIsTheRows, freshnessPreRetry });"),
    "the skip decision no longer looks at the loop's status, so a failed turn can be written down as a completed skip",
  );
  check(
    text.includes("skippedBecause: skipReason,"),
    "the record is no longer told which skip it was, so a decision is written down as a silent reviewer",
  );
});

Deno.test("wiring: a rejected verdict is recorded and the draft is served", async () => {
  const text = await source();
  const reject = text.indexOf('if (reviewVerdict === "rejected") {');
  check(reject > 0, "a rejected verdict is no longer recorded");
  const block = text.slice(reject, reject + 2000);
  // Three states, decided 18 Dec after T9 and T7 measured both directions:
  //   * a claim with no evidence behind it costs its sentence, not the reply;
  //   * a rejection that quotes the sentence it refused is about content, and the reply is withheld;
  //   * a rejection that quotes nothing degrades to the repair, so a bad rejection costs a sentence.
  check((await source()).includes("withheldBy = claimsEmptiedTheReply"), "a quoted rejection no longer withholds the reply");
  check((await source()).includes('incompleteAnswerCode(missingItemsThisTurn) ? "incomplete" : "reviewer"'), "a quoted rejection no longer names which stage withheld it");
  check(block.includes("withheldText(content, latestUserMessage)"), "the withheld reply is not chosen for the draft it replaces");
  check(!block.includes("content = WITHHELD_LINES[0]"), "the one prepared withheld line is back on the rejection path");
  check(!block.includes("content = WITHHELD_TEXT"), "the reviewer still serves the old withheld sentence");
  check(block.includes("await recordTurnFailure({"), "a rejected draft leaves no row");
  check(text.includes("reviewer_rejection_unquoted"), "an unquoted rejection is not recorded as degraded");
  check(text.includes("stripClaimSentences(content, unsupported)"), "a claim does not cost its sentence");
  sentenceIsArabic(WITHHELD_TEXT, "WITHHELD_TEXT");
});

// Row 31's reviewer half: the cut is allowed, the silence is not.
Deno.test("wiring: the reviewer's evidence block is bounded and says when it was cut", async () => {
  const text = await source();
  const uses = text.split("${boundedReviewerEvidence(agentEvidence).text}").length - 1;
  check(uses >= 1,
    "the reviewer no longer reads the evidence through boundedReviewerEvidence, so the 16 000 character cut is silent again");
  check(!text.includes("${JSON.stringify(agentEvidence).slice(0, 16000)}` }"),
    "a prompt is still handed a raw slice of the evidence with nothing saying it was cut");
});

// Row 42: the money row. A completed turn takes a hold before it starts and settles it after. The
// settlement module already retries and then releases, and it is pinned. What was missing is the
// caller: a hold that is still open after both attempts left a response field and, on one path, not
// even a log line. The turn looked normal while his credits stayed reserved, which is the whole
// defect. Both billing paths must check for it and leave a row.
Deno.test("wiring: a hold still open after the retries leaves a row, on both billing paths", async () => {
  const text = await source();
  const sites = [...text.matchAll(/!settlement\.settled && !settlement\.reconciled/g)].map((match) => match.index ?? -1);
  check(sites.length >= 2, `only ${sites.length} billing path(s) check for a hold left open`);
  for (const at of sites) {
    const window = text.slice(at, at + 900);
    check(
      window.includes('reason: "credit_hold_still_open"'),
      "a hold left open is not recorded: the path checks for it and then says nothing",
    );
    check(window.includes("recordTurnFailure"), "the still-open check does not reach the failure table");
  }
  check(text.includes('step: "settle"'), "the row does not name the step it failed in");
  // The chat path used to call the settlement with no log at all, so every retry it made was invisible.
  const chatSettle = text.indexOf('modelId: candidate?.model.id ?? null,\n      source,');
  check(chatSettle > 0, "the chat billing call is not where it was");
  check(
    text.slice(chatSettle, chatSettle + 200).includes("log: (event) => console.log"),
    "the chat path still settles without a log, so its retries leave no trace",
  );
});

// Row 34: a reply that names a model or the company behind it is replaced before it is stored or
// streamed. The filter itself is well tested in `_shared/identity_filter_test.ts`; what nothing
// pinned is that the answer actually goes through it on the way out, and that it goes through it
// with the evidence in hand, or his own vault lines get cut for naming the providers he stores.
const STORE = new URL("./assistant_message_store.ts", import.meta.url);

Deno.test("wiring: the answer is filtered before it is stored or streamed, and the filter can see the evidence", async () => {
  const text = await source();
  check(
    text.includes("content = filterModelMentions(content, IDENTITY_ANSWER_TEXT, {"),
    "the hard identity filter no longer runs on the answer that leaves",
  );
  const withEvidence = text.split("evidence: agentEvidence.map((entry) => entry.result).join(").length - 1;
  check(withEvidence >= 2, `only ${withEvidence} call site(s) hand the filter the evidence, so his own vault names get cut`);

  const store = await Deno.readTextFile(STORE);
  check(
    store.includes("options.sanitize ?? ((text: string) => filterModelMentions(text, IDENTITY_ANSWER_TEXT).text)"),
    "the store no longer filters by default, so a caller that forgets to sanitize stores a model name",
  );
});

Deno.test("wiring: the leak guard runs on the chat route, not only inside the agent block", async () => {
  const text = await source();
  const chatServe = text.indexOf("content = guardChatAnswer(content);");
  const chatGuard = text.indexOf("const chatLeak = await chatContentLeakCheck(content);");
  const agentGuard = text.indexOf("const serveLeakCheck = withheldBy === null");
  check(chatServe > 0, "the chat serve point moved");
  check(chatGuard > chatServe, "the chat route does not run the leak guard before it serves");
  check(text.includes('recordAnswerGate("content_guard", content, WITHHELD_TEXT'), "the chat leak refusal is not recorded as a gate");
  check(text.includes("chat_route identifiers="), "the chat leak cause row does not say which route it came from");
  check(agentGuard > 0, "the agent route lost its own leak guard");
});

Deno.test("wiring: a reply the guard turned into the fallback sentence still writes the empty row", async () => {
  // «تحت أمرك.» came back from the guard as the fallback sentence, not as an empty string, so the
  // `!content.trim()` check at the serve point never fired and the turn failed with no row in the log.
  // The row is what the review reads to say what happened, so the guard's substitution writes it too.
  const text = await source();
  const before = text.indexOf("const beforeGuard = content;");
  const guard = text.indexOf("content = guardChatAnswer(content);");
  check(before > 0, "the chat serve point no longer keeps what the guard was handed");
  check(guard > before, "the guard runs before its input is kept, so the comparison reads the wrong text");
  check(
    text.includes("if (beforeGuard.trim() && content === EMPTY_ANSWER_SENTENCE) recordEmptyAnswer();"),
    "a reply that came back as one bare address writes no row",
  );
  check(text.includes('reason: "empty_answer"'), "the empty row lost its reason");
  check(text.includes('detail: "guard_left_nothing"'), "the empty row lost its detail");
  // One shape for both ways it happens, so the row stays filterable.
  const rows = text.split('detail: "guard_left_nothing"').length - 1;
  check(rows === 1, `${rows} places write the row, so the two paths can drift apart`);
  check(text.includes("const recordEmptyAnswer = (): void => {"), "the row is not one closure both paths call");
  check((text.split("recordEmptyAnswer();").length - 1) === 2, "the closure is not called from both paths");
});

Deno.test("wiring: the chat route cuts a today claim that no row backs", async () => {
  const text = await source();
  const chatServe = text.indexOf("content = guardChatAnswer(content);");
  const freshness = text.indexOf("const chatNewest = answerFreshnessDate(content, [], null);");
  check(chatServe > 0, "the chat serve point moved");
  check(freshness > chatServe, "the chat route serves a today claim with no freshness check");
  check(text.includes('recordAnswerGate("freshness_no_todays_row"'), "the cut is not recorded as a gate");
  check(text.includes("claimsFreshWording(content)"), "the cut does not test whether the answer claims today");
});
