import { claimsUntestedPermission, githubAccessAnswer } from "./github_access_answer.ts";

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("a read that succeeded is access, whatever any field says", () => {
  const answer = githubAccessAnswer({ kind: "read_succeeded", repository: "suly-plus" });
  if (!answer.includes("أقدر أقرا suly-plus")) throw new Error(answer);
  if (answer.includes("صلاحية")) throw new Error("a succeeded read must not talk about permissions");
});

Deno.test("a read that was never attempted is untested, not refused", () => {
  const answer = githubAccessAnswer({ kind: "not_attempted", repository: "suly-plus", why: "no token" });
  if (!answer.includes("لسه ما جربتش")) throw new Error(answer);
  if (answer.includes("معاكش")) throw new Error("untested must never read as no access");
});

Deno.test("a refusal repeats what the provider said and does not guess", () => {
  const answer = githubAccessAnswer({ kind: "read_refused", repository: "suly-plus", reason: "404 Not Found" });
  if (!answer.includes("404 Not Found")) throw new Error(answer);
  if (!answer.includes("مش هخمّن")) throw new Error(answer);
});

Deno.test("a repository outside the installation names what is covered", () => {
  const answer = githubAccessAnswer({ kind: "not_in_installation", repository: "other", covered: ["suly-plus"] });
  if (!answer.includes("suly-plus")) throw new Error(answer);
  if (!answer.includes("مش ضمن")) throw new Error(answer);
});

Deno.test("the sentence she said tonight is refused when nothing was attempted", () => {
  assertEquals(claimsUntestedPermission("معاكش صلاحية للقراءة على ريبو suly-plus", false), true);
  assertEquals(claimsUntestedPermission("عندك صلاحية على الريبو", false), true);
  assertEquals(claimsUntestedPermission("معاكش صلاحية للقراءة على ريبو suly-plus", true), false);
});
