// supabase/functions/ai-router/agent/review_verdict.ts
//
// The reviewer's verdict, and what happens when there is not one.
//
// A reviewer that answers prose, or JSON of the wrong shape, leaves the draft unreviewed. The draft
// still ships - a person waiting for an answer should not be left with nothing because a second
// model broke format - but the answer says it was not independently checked. Before this, the turn
// recorded an attempt failure and the answer claimed nothing at all.
//
// The verdict is read wherever it appears in the reply, not only when the reply is nothing but the
// object. A model that writes one sentence and then the JSON is answering the same contract, and
// rejecting it cost a whole review call plus a key strike for a preamble. The last object wins,
// because a model that reasons first and concludes last puts its verdict at the end.

export type ReviewerVerdict = { verdict: "approved" | "retry" | "rejected"; feedback: string };

function verdictFrom(parsed: unknown): ReviewerVerdict | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const verdict = record.verdict;
  if (verdict !== "approved" && verdict !== "retry" && verdict !== "rejected") return null;
  return { verdict, feedback: typeof record.feedback === "string" ? record.feedback : "" };
}

/** Every complete JSON object in the text, in the order they appear. Braces inside strings are not counted. */
function jsonObjectsIn(text: string): unknown[] {
  const objects: unknown[] = [];
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const character = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          end = index;
          break;
        }
      }
    }
    if (end === -1) continue;
    try {
      objects.push(JSON.parse(text.slice(start, end + 1)));
    } catch {
      // A brace pair that is not JSON is skipped, not fatal: the reply may hold both prose and one object.
    }
    start = end;
  }
  return objects;
}

/** Read the reviewer's reply, or null when it holds no verdict object at all. */
export function parseReviewerVerdict(raw: string): ReviewerVerdict | null {
  const text = raw.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "");
  try {
    const direct = verdictFrom(JSON.parse(text));
    if (direct) return direct;
  } catch {
    // Not a bare object; the scan below reads one out of the surrounding text.
  }
  const objects = jsonObjectsIn(text);
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const verdict = verdictFrom(objects[index]);
    if (verdict) return verdict;
  }
  return null;
}
