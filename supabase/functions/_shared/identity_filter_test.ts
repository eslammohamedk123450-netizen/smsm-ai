import { filterModelMentions, mentionsModelOrProvider } from "./identity_filter.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("a reply that names its own model is still cut", () => {
  const out = filterModelMentions("أنا شغال على gemini flash وده أسرع موديل عندي. أقدر أساعدك في الكتابة والبحث.", "أنا سولينا.");
  assert(out.removed, "the model sentence must be removed");
  assert(!out.text.includes("gemini"), "the name must not survive");
  assert(out.text.includes("أقدر أساعدك"), "the rest of the reply survives");
});

Deno.test("a name that came out of the tool evidence is kept", () => {
  const evidence = JSON.stringify({ ok: true, text: "الخزنة فيها 35 سر: - «openai»: مسموح استخدامه في read. - «gemini»: مسموح استخدامه في read." });
  const out = filterModelMentions("الخزنة فيها 35 سر، منها «openai» و«gemini».", "أنا سولينا.", { evidence });
  assert(out.text.includes("openai"), "his own key name stays");
  assert(out.text.includes("gemini"), "and so does the other one he stored");
  assert(!out.text.includes("سولينا"), "the identity fallback must not replace his listing");
});

Deno.test("without evidence the same sentence is still cut", () => {
  const out = filterModelMentions("الخزنة فيها «openai» و«gemini».", "أنا سولينا.");
  assert(out.removed, "a name with no evidence behind it is still removed");
});

Deno.test("a model name the evidence does not contain is still cut", () => {
  const evidence = JSON.stringify({ ok: true, text: "الخزنة فيها «openai» فقط." });
  const out = filterModelMentions("الخزنة فيها مفتاح «openai» محفوظ ومستخدم قبل كده. وأنا شغال على claude sonnet.", "أنا سولينا.", { evidence });
  assert(!out.text.includes("claude"), "a name that is not in his data is removed even when other names are");
  assert(out.text.includes("openai"), "the sourced sentence stays");
});

Deno.test("mentionsModelOrProvider still detects the plain cases", () => {
  assert(mentionsModelOrProvider("أنا مبني على GPT-4"), "gpt must be detected");
  assert(!mentionsModelOrProvider("الخزنة فيها 35 سر"), "a plain sentence is clean");
});
