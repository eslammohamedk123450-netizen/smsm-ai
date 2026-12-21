// supabase/functions/_shared/turn_failure.ts
//
// One sentence for every failure, and a row for every sentence.
//
// The person reads one calm line: the service is under pressure, try again in a moment. It names no
// step, no provider, no model, no quota, no code and no count; it promises no time and no fix, and
// it never blames the person's connection. The cause is written down instead, so the sentence is
// always answerable afterwards: a failure that shows the sentence and leaves no cause is a defect.
//
// Not every refusal is a failure. A plan limit, a permission refusal, a request that is already
// running, and an honest "I could not check the live sources" answer all tell the person something
// true that they can act on, so they keep their own words. KEPT_CODES lists them, so a reader can
// see the line was drawn on purpose rather than by omission.

/**
 * What a person reads when a turn ends without an answer.
 *
 * It used to be one sentence for everything: «في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.» That
 * sentence told him our problem was his to wait out, and on 13 Dec it was shown for a turn where
 * nothing was under pressure at all: the planner asked for a tool the turn had not offered it. So the
 * sentence now says what actually happened, in his dialect, and stops: it never blames the service,
 * the connection or him, and it does not ask whether he wants another attempt. A retry question on a
 * failure a retry cannot fix is a promise, and if he wants another attempt he asks in his own words.
 */
import { questionTopic } from "./question_topic.ts";

export const PRESSURE_ANSWER = "الطلب ما اتنفذش، ومش هديك جواب مش متأكد منه.";

/**
 * The same rule, per cause. A person who reads «مفيش رد جه في الوقت المتاح» knows what happened; a
 * person who reads "the service is under pressure" learns to stop asking. Every entry states its own
 * fact and ends there - the same eight words of retry on the end of all of them is the template a
 * person learns to feel, and it is gone from all sixteen.
 */
export const FAILURE_SENTENCES: Readonly<Record<string, string>> = {
  // The tool the task needed was not in the surface the turn offered its planner.
  unknown_tool: "المهمة دي محتاجة أداة مش كانت متاحة في اللحظة دي، فمش هديك جواب من غير ما أنفّذها.",
  // Rewritten 19 Dec, owner's decision: the old line («الطلب ما وصلش لخطوة تنفيذ سليمة») told the
  // person their request was the thing that fell short, when it was the router that could not arrange
  // it. The new one names what happened, keeps the blame off the person, and offers a next step.
  invalid_decision: "فهمت الطلب، بس مقدرتش أرتّبه في خطوة أنفّذها، فمش هبعتلك رد من غير تنفيذ. جرّب تقوله بطريقة تانية أو قسّمه لخطوتين.",
  planner_failed: "ما قدرتش أرتّب خطوات الطلب، فمش هديك جواب من غير تنفيذ.",
  agent_incomplete: "الطلب ما اكتملش، فمش هديك جواب ناقص.",
  turn_deadline: "الطلب خد وقت أطول من المتاح، فوقفت قبل ما يبقى معايا رد كامل أبعتهولك.",
  model_no_response: "مفيش رد جه في الوقت المتاح، فمفيش جواب أقدر أديه.",
  model_timeout: "الرد اتأخر أكتر من الوقت المتاح، فمش هبعتلك نص ناقص.",
  stream_error: "الرد اتقطع وأنا بكتبه، فمش هبعتلك نص ناقص.",
  stream_incomplete: "الرد اتقطع وأنا بكتبه، فمش هبعتلك نص ناقص.",
  stream_finalize_error: "الرد اتقطع وأنا ببعته، فمش هبعتلك نص ناقص.",
  // The reviewer passed the draft and the claim guard still withheld it: a sentence claimed an act
  // with nothing behind it, and taking that sentence out left nothing. Its own sentence, because the
  // reviewer did not refuse this reply - saying it did is the row lying about its own cause.
  claim_stripped_unrepaired: "الرد ده كان فيه كلام عن حاجة عملتها ومفيش حاجة تثبته، ولما شلته مبقاش فاضل رد أبعته.",
  answer_leaked_identifier: "اللي اتكتب كان فيه حاجة من حسابك مش المفروض تظهر، فمش هبعته.",
  repeated_tool: "لقيت نفسي بعيد نفس الخطوة من غير ما أتقدّم، فوقفت.",
  // A tool that needs the content itself arrived without it. Nothing was attempted, so the person is
  // told what was missing and what to send, instead of reading that the turn went round in a circle.
  missing_required_input: "الطلب محتاج المحتوى نفسه (نص أو ملف) ووصلني من غير محتوى، فمش هنفّذ حاجة ناقصة. ابعته في رسالة واحدة.",
  max_steps: "الطلب طلع أطول من الخطوات المسموح بيها، فوقفت عند آخر خطوة.",
  // The turn ran out of wall clock. Its own reason, because the fix is a different one: max_steps is
  // the model taking too many steps, this is the turn taking too long. Measured 19 Dec: a turn whose
  // third planner call never returned left the person on a typing indicator with no row anywhere.
};

/**
 * The endings that can follow a search which came back with nothing usable.
 *
 * The turn that asks for a live fact runs its searches, and then one of these ends it. Any of them,
 * for this question, means the same thing to the person: we could not get the live answer, so tell him
 * where the answer lives. Measured 13 Dec: the train turn ended as repeated_tool and the mapping fired,
 * and then the serve gate relabelled the ending answer_denied_held_evidence and replaced the sentence
 * with a refusal — which is why the list is here, complete, with a test per label.
 */
export const LIVE_SOURCE_ENDING_CODES: ReadonlySet<string> = new Set([
  // The loop itself stopping
  "repeated_tool",
  "max_steps",
  "invalid_decision",
  "unknown_tool",
  "planner_failed",
  "agent_incomplete",
  // The answer stage refusing what was written
  "claim_stripped_unrepaired",
  "answer_leaked_identifier",
  "answer_denied_held_evidence",
  "evidence_denial",
  // A rejected draft ends a live-fact turn the same way: the answer needed a source and did not get
  // one it could stand on. It speaks in its own words and is still an ending here.
  "review_rejected",
  // The model or the stream giving out
  "model_no_response",
  "model_timeout",
  "stream_error",
  "stream_incomplete",
  "stream_finalize_error",
  "all_workers_failed",
]);

/** True when this ending, after a search that found nothing, is a live-source ending. */
export function isLiveSourceEnding(code: string | null | undefined): boolean {
  return LIVE_SOURCE_ENDING_CODES.has(String(code ?? "").trim());
}

/**
 * The one resolution every door uses.
 *
 * A cause speaks in exactly one table, and both doors read the same table through this function: the
 * server's failure exit and the client's code-to-sentence map. They used to read different tables, so
 * `turn_deadline` said one thing to the router and another to the app, and `review_rejected`'s sentence
 * was written and never read. The person sees one reply, so there is one answer.
 *
 * `completedWork` is the one exception and it stays where it was: a turn that finished part of the work
 * before it ran out of time has its own variant, and it is chosen here so the client cannot lose it.
 */
function resolveSentence(
  code: string | null | undefined,
  options: { completedWork?: boolean } = {},
): string {
  const key = String(code ?? "").trim();
  if (options.completedWork === true && COMPLETED_WORK_SENTENCES[key]) return COMPLETED_WORK_SENTENCES[key];
  return OWNED_SENTENCES[key] ?? FAILURE_SENTENCES[key] ?? PRESSURE_ANSWER;
}

/** The sentence for a failure code, or the one sentence when the cause has none of its own. */
/**
 * The sentence for a turn that failed after it had already done part of the work.
 *
 * Measured 20 Dec on turn 93e75aee: the turn ended in turn_deadline and the person read «فوقفت قبل ما
 * يبقى معايا رد كامل», while the same turn's task.create had succeeded and user_tasks held the
 * reminder (d238d04b, run_at 2026-12-21T07:00Z). A sentence that says the work was not done sends the
 * person back to ask again for something that already exists, which is worse than saying less. The
 * sentence is attributed to what happened: steps ran, then the turn stopped.
 */
export const COMPLETED_WORK_SENTENCES: Readonly<Record<string, string>> = {
  turn_deadline: "الطلب خد وقت أطول من المتاح، بس نفّذت جزء منه قبل ما أقف. لو الباقي لسه مطلوب، قوللي وأنا كمّله.",
  // Measured 21 Dec on v679, request e54cb5e3 at 20:44: «اقرا آخر إيميل جالي، وقوللي المهام اللي عندي،
  // وقوللي الدولار بكام النهاردة» ran gmail.unread and task.list, repeated a step, and the person read
  // «لقيت نفسي بعيد نفس الخطوة من غير ما أتقدّم، فوقفت» - with two finished results in hand and none
  // of the three answers delivered. The plain sentence is right about the loop and wrong about the
  // work: a turn that holds a finished result may not end saying nothing happened.
  repeated_tool: "نفّذت جزء من طلبك، ووقفت لما لقيت نفسي بعيد خطوة من غير ما أتقدّم. اللي خلص موجود عندي، والباقي محتاج مني جولة تانية — قوللي الباقي وأنا كمّله.",
  max_steps: "الطلب طلع أطول من الخطوات المسموح بيها، بس نفّذت جزء منه قبل ما أقف. الباقي محتاج مني جولة تانية — قوللي وأنا كمّله.",
  // The other two ways the loop can end after tools have already run. Same rule, same reason: the
  // loop's own failure is a fact about the loop, and the work it finished is a fact about the turn.
  // `missing_required_input` is not here: the second empty call ends as a question that names the
  // field, which is already the person's next step and not a failure to report.
  unknown_tool: "نفّذت جزء من طلبك، وبعدها احتجت أداة مش كانت متاحة في اللحظة دي. اللي خلص موجود، والباقي محتاج مني أداة تانية — قوللي وأنا كمّله.",
  invalid_decision: "نفّذت جزء من طلبك، وبعدها مقدرتش أرتّب الخطوة اللي بعدها. اللي خلص موجود، والباقي محتاج مني ترتيب تاني — قوللي وأنا كمّله.",
};

export function failureSentenceFor(
  code: string | null | undefined,
  options: { completedWork?: boolean } = {},
): string {
  return resolveSentence(code, options);
}

/**
 * The failures that show the sentence. Each one is a failure of the turn itself: nothing the person
 * did or chose, and nothing they could act on if we named it.
 */
export const PRESSURE_CODES: ReadonlySet<string> = new Set([
  // A code that has a sentence of its own is not here. Both doors resolve a cause through
  // resolveSentence, so the sentence is what a person reads for it, and `showsPressure` is defined
  // against that same function. The 21 Dec prune removed fifteen codes that had a sentence written
  // for them and were listed here as if they did not: the sentence existed and was never read, which
  // is worse than no sentence at all.
  // The turn ran out of its own wall clock (agent/turn_budget.ts). It belongs here and not in
  // OWNED_CODES: OWNED_CODES is the table the client mirrors word for word, and the app is no longer
  // in this repo, so adding a code there would claim a client carries a sentence no client has. This
  // is a failure of the turn itself, and the person can do nothing about it but send the message
  // again - which is exactly what this list is for. Its own sentence still comes from
  // FAILURE_SENTENCES above, because failureSentenceFor reads that table first.
  // A search that returned only refused pages is a failure of the search, not of the execution: the
  // turn did what it was asked and the pages were not trustworthy. Classifying it as an execution
  // failure makes the health counters lie about which part broke.
  "model_catalog_unavailable",
  "model_health_unavailable",
  "suly_profile_unavailable",
  "profile_context_unavailable",
  "chat_route_unavailable",
  // It speaks through failureSentenceFor, which has a second variant for a turn that completed part of
  // the work; the classification here is what makes that ending a known one.
  // A search that returned only refused pages is a failure of the search, not of the execution: the
  // turn did what it was asked and the pages were not trustworthy. It speaks through
  // UNTRUSTED_SOURCES_ANSWER at the ending and stays here so the health counters read it as a search.
  "search_no_trusted_source",
  // A tool arrived without the content it needs. Nothing was attempted, so the sentence says what was
  // missing and offers the retry; the loop stops after naming the field once instead of re-firing it.
  // A draft the reviewer approved, withheld because a claim in it had nothing behind it and the claim
  // took the whole reply. Same reason as review_rejected for the sentence: nothing the person did.
  // A withheld draft that carried an account identifier or a credential. It shows the sentence for the
  // same reason a rejected review does: nothing the person did, and nothing they could act on if we
  // named it. The cause is written to the row instead.
  "staged_turn_error",
  "unhandled_router_error",
  "chat_provider_unavailable",
  "all_workers_failed",
  // The claim gate: a request that could not be claimed used to answer in English and write nothing.
  "request_claim_unavailable",
  "request_id_conflict",
  // The daily cap could not be read. That is our side failing, not the person's allowance, so it shows
  // the one sentence and writes a cause: naming the cap here would send him to wait for a reset that
  // is not the reason.
  "daily_quota_unavailable",
  // The agent loop's own failure reasons, which reach the person as codes. `repeated_tool` was the
  // one that mattered: two turns showed the sentence on the morning of Dec 10 while the code sat
  // outside this list, so every count taken from the list was short by exactly the turns people saw.
  // A list that decides what the person reads has to name everything that reads it.
]);

/**
 * The rule behind this table, so nobody collapses it back:
 *
 * Name the real cause only when it truly is the cause, and only when he can act on it. The balance
 * is named in `insufficient_credits` because there his balance really is why the request cannot go
 * through, and the sentence carries no number and no price. It is never named when the failure was
 * our own hold (`credit_reservation_unavailable`, `credit_reservation_rejected`): there the money is
 * not the reason, and pointing at it would send him to top up for nothing.
 *
 * Everything with nothing to distinguish it reads the one sentence instead.
 */
/**
 * The refusals that keep their own words, and the words. Each one says something true the person can
 * act on: a balance that cannot cover the request, a pick that is not available, a request that is
 * already running, a level that does not include the capability, a request that is too big for one
 * go. None of them names a provider, a quota, a price or a count.
 *
 * The app carries the same sentences in `apps/mobile/src/lib/errors/failure-sentences.ts`, and a test
 * fails if the two ever disagree.
 */
// The appointments sentence («مش قادرة أشوف المواعيد الحية») lived here and is gone: 20 Dec, after the
// owner found it answering a price question and an email request. Nothing produces it any more - the
// live-source sentence is chosen by the question in liveSourceAnswer below - so the constant went with
// the paths, rather than staying exported for the next caller to reach for.

/**
 * The same answer for the one question that has a named official source: trains.
 *
 * Moved out of the branch on 19 Dec at the owner's instruction, with the text unchanged byte for byte:
 * a sentence the service says on its own belongs in the table every canned sentence is read from
 * (docs/voice/canned-lines.md), not inside the function that picks it. Moving it and rewording it in
 * one step would have made "is this the same behaviour?" a question with no answer.
 */
export const TRAIN_SOURCE_ANSWER =
  "مش قادرة أشوف مواعيد القطارات الحية دلوقتي، ومش هخترعلك ميعاد. المواعيد الرسمية على موقع هيئة السكك الحديدية المصرية: https://www.enr.gov.eg/En/TrainSchedule.aspx — تختار محطة القيام والوصول والتاريخ، وتشوف الأوقات المتاحة. ولو بعتلي صورة الجدول أو اللينك، أقراه وألخصهولك.";

/**
 * The same answer, with the place the answer actually lives named for the question asked.
 *
 * He asked for a train time three times on 13 Dec and got a sentence about her own limits. A refusal
 * that names the official page is something he can act on; a refusal alone is a wall. Only sources
 * checked against the live site are named here, and a question with no named source falls back to the
 * sentence above rather than inventing one.
 */
/**
 * The same answer for a question whose answer is a number someone acts on.
 *
 * Measured 20 Dec on a fresh account with no memory: «سعر آيفون ١٧ برو كام النهاردة؟» ran two searches
 * with the right queries, the turn ended as a live-source ending, and the person read «مش قادرة أشوف
 * المواعيد الحية» - an answer about appointment times to a question about a price. The topic was lost
 * at the end of the turn, not in the search.
 */
export const PRICE_SOURCE_ANSWER =
  "مش قادرة أوصل لسعر موثوق للسؤال ده دلوقتي، ومش هألف رقم. لو بعتلي لينك أو صفحة فيها السعر، أقراها وأقولك اللي فيها.";

/**
 * The same answer for a question that named no topic of its own.
 *
 * It names no appointments, no price and no number, because it does not know which of them the person
 * asked about - a sentence that guesses is the defect this function exists to stop.
 */
export const NEUTRAL_SOURCE_ANSWER =
  "مش قادرة أوصل لمصدر موثوق للسؤال ده دلوقتي، ومش هخترع إجابة. أقدر أقولك المصادر الرسمية اللي تتأكد منها، أو ابعتلي لينك أو ملف وأنا أقراه وألخصهولك.";

/**
 * The answer when the search ran and every page it returned was refused by the source policy.
 *
 * Owner's wording, 21 Dec, from the reviewer's own sentence: the general pressure line says the request
 * was not carried out, and that is false here - the search ran and returned pages, they were just not
 * trustworthy. A sentence that says the wrong thing is not vague, it is untrue. And it ends with
 * something the person can do, because a line that only says "I could not" leaves them standing.
 */
export const UNTRUSTED_SOURCES_ANSWER =
  "البحث رجع صفحات مش موثوقة، ومش هبني جواب عليها. لو معاك لينك أو ملف، ابعتهولي.";

export function liveSourceAnswer(question: string): string {
  const asked = String(question ?? "");
  // «القطر» is how the train is said in Egyptian, beside «قطار»; the definite form only, because
  // «قطر» on its own is also the country and a width.
  if (/قطار|قطارات|القطر|سكة\s*حديد|سكه\s*حديد|محطة|محطه|train/i.test(asked)) {
    return TRAIN_SOURCE_ANSWER;
  }
  // The question picks the sentence, the way it picks the withheld line: an answer about appointments
  // to a price question is the same defect as a price sentence on a reminder.
  if (questionTopic(asked) === "price") return PRICE_SOURCE_ANSWER;
  return NEUTRAL_SOURCE_ANSWER;
}

export const OWNED_SENTENCES: Readonly<Record<string, string>> = {
  insufficient_credits: "رصيدك مش كافي للطلب ده.",
  credit_reservation_rejected: "حصلت مشكلة وأنا بجهّز الطلب ده، فمقدرتش أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_unavailable: "حصلت مشكلة وأنا بجهّز الطلب ده، فمقدرتش أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_invalid: "الطلب ده كبير أكتر من إني أنفذه مرة واحدة، قسّمه لأجزاء أصغر وجرّب تاني.",
  legacy_credit_hold_conflict: "الطلب ده بيتنفذ بالفعل.",
  model_restricted: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  no_eligible_model: "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.",
  manual_model_unavailable: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  suly_profile_disabled: "المستوى اللي اخترته مش مفعّل دلوقتي، اختار مستوى تاني.",
  profile_capability_unavailable: "المستوى اللي عندك مش شامل الحاجة دي، اختار مستوى أعلى أو غيّر طلبك.",
  request_in_progress: "الطلب ده بيتنفذ بالفعل.",
  request_already_ended: "الطلب ده خلص خلاص، ابعت طلب جديد.",
  // An account that signed in with Google but was never invited is not a failure of the service: it
  // is a door that has not been opened yet, and the sentence says how it opens. It read as an error
  // for nobody before, because nothing asked the question outside the app shell.
  admission_required: "الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها هيفتح لك كل حاجة.",
  // The free-launch cap. It names the reset and no number: the number is a setting the owner changes
  // without a rebuild, so a sentence that carried it would go stale the day he changes it.
  daily_quota_exceeded: "وصلت لحد الرسايل المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // The same cap, counted apart because a picture costs what fifty messages do not.
  daily_image_quota_exceeded: "وصلت لحد الصور المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // A person stopping their own turn is not a failure of the service, so it never reads the sentence
  // and writes no cause row: there is nothing to record about a turn somebody chose to end. It used to
  // be an exception inside the failure path, which is how it ended up one edit away from telling
  // someone the server was under pressure because they pressed stop. It is a code with its own words
  // now, in the same table as the other honest endings.
  client_cancelled: "الطلب اتوقف بناءً على طلبك.",
  // The eight causes `suly_turn_failures` recorded on 21 Dec. Each says what happened and the one
  // thing he can do about it. `turn_deadline` keeps the wording this table already used for it and
  // gains the half it was missing.
  review_rejected:
    "اللي اتكتب مكنش مبني على حاجة أتأكد منها، فمش هبعته. اسألني عن جزء أصغر وأنا أجاوبك من اللي أتأكدت منه.",
  reviewer_no_verdict:
    "الرد اتكتب، بس التأكيد اللي محتاجه مارجعش، فمش هبعته وأنا مش متأكدة منه. اسألني تاني وأنا أجاوبك من حاجة أتأكدت منها.",
  figure_unsupported:
    "الرد كان فيه رقم مالقيتش له مصدر أقدر أتأكد منه، فمش هبعته برقم مش متأكدة منه. ابعتلي اللينك أو المصدر وأنا أقولك الرقم اللي فيه.",
  asked_for_secrets:
    "مش هبعتلك كلمة سر ولا مفتاح في الرسالة دي، لأن أي حد يشوفها يقدر يستخدمه. سيبها في الخزنة وأنا أستخدمها من هناك.",
  review_skipped_freshness_retry:
    "اللي كان هيتكتب ممكن يكون قديم، فوقفت قبل ما أبعته. اسألني تاني وأنا أجاوبك من أحدث حاجة أقدر أوصلها.",
};

/** The codes that speak for themselves instead of showing the one sentence. */
export const OWNED_CODES: ReadonlySet<string> = new Set(Object.keys(OWNED_SENTENCES));

/** True when this failure shows the sentence instead of its own words. */
export function showsPressure(code: string | null | undefined): boolean {
  const clean = String(code ?? "").trim();
  if (!clean) return false;
  // Defined against the resolver rather than against one list, so the list and the sentence cannot
  // drift: a code shows the sentence exactly when the sentence is what it resolves to.
  return resolveSentence(clean) === PRESSURE_ANSWER;
}

/** The sentence a code speaks in its own words, when it has one. */
export function ownedSentence(code: string | null | undefined): string | null {
  return OWNED_SENTENCES[String(code ?? "").trim()] ?? null;
}

/**
 * The sentence for a failure code, the way the app picks it: its own words when it has them, the one
 * sentence otherwise. Every server surface that answers a person uses this, so the bot and the app
 * cannot say two different things about the same failure.
 */
export function sentenceForCode(code: string | null | undefined): string {
  // The same function the server door calls. A code cannot say one sentence in the router and another
  // in the app.
  return resolveSentence(code);
}

export interface TurnFailure {
  /** The client's request id, the same one the request row carries. */
  requestId: string | null;
  /** The stage that failed: understand, plan, act, verify, report, serve, stream. */
  step: string;
  /**
   * The model that was serving, when the turn had reached one.
   *
   * Left unset when the turn failed before any model was chosen, and the row then says `unknown`
   * rather than nothing: the rule asks for a model on every row, and a blank column cannot be told
   * apart from a row nobody finished writing.
   */
  modelIdentifier?: string | null;
  /** The failure as the system names it, for whoever reads the log. */
  reason: string;
  /** What the error itself said, redacted and cut. */
  detail?: string | null;
  /** The first part of whatever the model actually returned, redacted and cut. */
  rawExcerpt?: string | null;
}

const MAX_DETAIL = 300;
const MAX_RAW = 400;

/**
 * What may be written to a log column: never a credential, never a link the person was given. The
 * same redaction the request log already uses, so a cause row cannot become a leak.
 */
export function redactForLog(value: unknown, maxLength: number): string | null {
  const text = String(value ?? "");
  if (!text.trim()) return null;
  return text
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/(api[_ -]?key|token|secret|password|passwd)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|sb_[A-Za-z0-9_-]{20,})\b/g, "[credential-redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url-redacted]")
    .slice(0, maxLength);
}

/**
 * The row written whenever the sentence is shown: enough to identify the cause without reproducing it.
 *
 * The keys are the table's own column names, `reason` and `detail`. They were `error_summary` and
 * `error_detail`, which the table does not have, so every insert was rejected for a missing NOT NULL
 * `reason` and nothing but a console line said so: the table stayed empty while every withheld turn
 * in the product believed it had left a cause behind. The test below reads the migration and fails if
 * this object and the table ever disagree again.
 */
/**
 * The conversation column is a uuid in the table and the id arrives from the request untyped, so an
 * id that is not one is dropped rather than allowed to fail the whole row. A missing conversation is
 * a smaller loss than a missing cause.
 */
export const TURN_FAILURE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The model column: the identifier when there is one, `unknown` when there truly is not. */
function modelIdentifierOrUnknown(value: string | null | undefined): string {
  const identifier = String(value ?? "").trim();
  return identifier ? identifier.slice(0, 200) : "unknown";
}

export function turnFailureRow(input: TurnFailure): {
  request_id: string | null;
  step: string;
  model_identifier: string;
  reason: string;
  detail: string | null;
  raw_excerpt: string | null;
} {
  return {
    request_id: input.requestId ? String(input.requestId).slice(0, 120) : null,
    step: String(input.step || "turn").slice(0, 40),
    // Never null. The rule names a model on every row, and a null reads exactly like a column nobody
    // wrote: on the morning of Dec 10 every row in this table had it null while the request row
    // beside it knew the model, so the field the rule asks for was never once filled. `unknown` is a
    // fact about the row (this failure happened before a model was chosen), and it is countable.
    model_identifier: modelIdentifierOrUnknown(input.modelIdentifier),
    reason: String(input.reason || "unknown").slice(0, 100),
    detail: redactForLog(input.detail, MAX_DETAIL),
    raw_excerpt: redactForLog(input.rawExcerpt, MAX_RAW),
  };
}

/**
 * The row actually inserted: the cause, who it belongs to, and whether the turn was a test.
 *
 * `is_test` is here because on 14 Dec two `unrun_action_claim` rows were read as "she promised him
 * something and it never ran". Neither was his: one request had no conversation, the other belonged
 * to a conversation flagged is_test, and both were a guard catching a probe. The row could not say
 * so. A cause row that cannot tell a test turn from a person's turn is a row that will be misread
 * again by whoever finds it next, and the reading costs more than the column does.
 */
export function turnFailureInsertRow(
  ctx: { userId: string | null; conversationId: string | null; isTest?: boolean | null },
  failure: TurnFailure,
): ReturnType<typeof turnFailureRow> & {
  user_id: string | null;
  conversation_id: string | null;
  is_test: boolean;
} {
  return {
    ...turnFailureRow(failure),
    user_id: ctx.userId,
    conversation_id: ctx.conversationId && TURN_FAILURE_UUID.test(ctx.conversationId) ? ctx.conversationId : null,
    is_test: ctx.isTest === true,
  };
}
