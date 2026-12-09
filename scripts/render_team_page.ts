/**
 * The page a person reads when a team finishes.
 *
 * The joined job is at the top, the review bar right under it, and then one
 * folded line per person: five people are five lines, twenty are twenty, and
 * nobody has to scroll through twenty essays to find the result. A person who
 * wants to see what someone actually wrote opens their line.
 *
 * Everything here is in the person's words: no job keys, no model names, no
 * words about how the product is built.
 */
import type { Team, TeamMember, TeamRunResult } from "../supabase/functions/_shared/agent_team/types.ts";

export type Step = { at: number; who: string; what: string };

const esc = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Row = {
  member: TeamMember;
  state: "done" | "failed" | "note";
  line: string;
  detail: string;
  at: number | null;
};

function rowsFor(team: Team, result: TeamRunResult, steps: Step[]): Row[] {
  return team.members.map((member) => {
    const step = steps.find((candidate) => candidate.who === member.name) ?? null;
    const outcome = result.outcomes.find((candidate) => candidate.memberId === member.id) ?? null;

    if (member.role === "coordinator") {
      return {
        member,
        state: "note" as const,
        line: step ? "قسمت الشغل" : "ما قسمش",
        detail: step?.what ?? "",
        at: step?.at ?? null,
      };
    }
    if (member.role === "reviewer") {
      const verdict = result.reviews.at(-1)?.verdict;
      return {
        member,
        state: "note" as const,
        line: verdict === "approve" ? "قبلت الشغل" : verdict === "revise" ? "رفضت الشغل" : "ما راجعتش",
        detail: step?.what ?? "",
        at: step?.at ?? null,
      };
    }
    if (!outcome || outcome.status === "failed" || outcome.status === "skipped") {
      return {
        member,
        state: "failed" as const,
        line: "ما خلصش شغله",
        detail: outcome?.error ?? "مفيش رد",
        at: step?.at ?? null,
      };
    }
    return {
      member,
      state: "done" as const,
      line: outcome.content.split("\n")[0]?.slice(0, 70) ?? "",
      detail: outcome.content,
      at: step?.at ?? null,
    };
  });
}

export function renderTeamPage(input: {
  team: Team;
  task: string;
  result: TeamRunResult;
  steps: Step[];
  /** What the finished page is, in one line. */
  artifact: string;
}): string {
  const { team, task, result, steps, artifact } = input;
  const rows = rowsFor(team, result, steps);
  const approved = result.reviews.at(-1)?.verdict === "approve";
  const missing = rows.filter((row) => row.state === "failed");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${esc(team.name)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 32px 24px 48px; background: #f6f5f1; color: #1b1b18;
         font-family: "Noto Naskh Arabic", "Amiri", "Segoe UI", Tahoma, sans-serif; }
  .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e6e3da;
          border-radius: 18px; padding: 28px 28px 24px; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
  h1 { font-size: 20px; margin: 0 0 6px; font-weight: 700; }
  .task { color: #6b6a63; font-size: 14px; line-height: 1.8; margin: 0 0 20px; }
  h2 { font-size: 14px; margin: 0 0 10px; color: #6b6a63; font-weight: 600; }
  .deliverable { font-size: 17px; line-height: 2; white-space: pre-wrap; margin: 0 0 18px;
                 padding: 18px 20px; background: #fbfaf7; border: 1px solid #eeebe2; border-radius: 12px; }
  .review { font-size: 14px; padding: 10px 14px; border-radius: 10px; margin: 0 0 12px; }
  .ok { background: #eef5ec; color: #2f5a2b; }
  .fix { background: #fdf1e6; color: #7a4a17; }
  .short { font-size: 13px; padding: 10px 14px; border-radius: 10px; margin: 0 0 12px;
           background: #fdf1e6; color: #7a4a17; }
  .team { margin: 22px 0 0; border-top: 1px solid #f0eee7; }
  details.p { border-bottom: 1px solid #f0eee7; }
  details.p summary { list-style: none; cursor: pointer; display: flex; gap: 10px; align-items: baseline;
                      padding: 9px 0; font-size: 13px; }
  details.p summary::-webkit-details-marker { display: none; }
  details.p summary .w { font-weight: 700; width: 74px; }
  details.p summary .job { color: #6b6a63; width: 96px; }
  details.p summary .st { color: #3f3d38; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  details.p summary .t { color: #9b988f; font-variant-numeric: tabular-nums; }
  details.p.bad summary .st { color: #a4471c; }
  details.p .body { font-size: 13px; line-height: 1.9; color: #3f3d38; padding: 0 0 12px 0;
                    white-space: pre-wrap; }
  .foot { color: #9b988f; font-size: 12px; margin-top: 18px; }
</style>
</head>
<body>
<div class="card">
  <h1>${esc(team.name)}</h1>
  <p class="task">${esc(task)}</p>
  <h2>النتيجة</h2>
  <div class="deliverable">${esc(result.joined.body)}</div>
  ${result.joined.reviewLine
    ? `<div class="review ${approved ? "ok" : "fix"}">${esc(result.joined.reviewLine)}</div>`
    : ""}
  ${missing.length
    ? `<div class="short">الشغل ناقص: ${esc(missing.map((row) => row.member.name).join("، "))} ما خلصش. باقي الشغل تحت.</div>`
    : ""}
  <h2>مين عمل إيه</h2>
  <div class="team">
    ${rows.map((row) => `<details class="p ${row.state === "failed" ? "bad" : ""}">
      <summary><span class="w">${esc(row.member.name)}</span><span class="job">${esc(row.member.jobLabel ?? "")}</span><span class="st">${esc(row.line)}</span><span class="t">${row.at === null ? "" : `${row.at}ms`}</span></summary>
      <div class="body">${esc(row.detail)}</div>
    </details>`).join("")}
  </div>
  <p class="foot">${esc(artifact)}</p>
</div>
</body>
</html>`;
}
