/**
 * The page a person reads when a team finishes.
 *
 * Everything on it is in their words: no job keys, no model names, no words
 * about how the product is built. The footer says what the page is, not where
 * it came from.
 */
import type { Team, TeamRunResult } from "../supabase/functions/_shared/agent_team/types.ts";

export type Step = { at: number; who: string; what: string };

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderTeamPage(input: {
  team: Team;
  task: string;
  result: TeamRunResult;
  steps: Step[];
  /** What the finished page is, in one line. */
  artifact: string;
}): string {
  const { team, task, result, steps, artifact } = input;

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
  .people { display: flex; gap: 10px; flex-wrap: wrap; margin: 0 0 22px; }
  .person { border: 1px solid #e6e3da; border-radius: 999px; padding: 6px 12px; font-size: 13px; }
  .person b { font-weight: 700; }
  .person span { color: #6b6a63; }
  h2 { font-size: 14px; margin: 0 0 10px; color: #6b6a63; font-weight: 600; }
  .deliverable { font-size: 17px; line-height: 2; white-space: pre-wrap; margin: 0 0 22px;
                 padding: 18px 20px; background: #fbfaf7; border: 1px solid #eeebe2; border-radius: 12px; }
  .review { font-size: 14px; padding: 10px 14px; border-radius: 10px; margin: 0 0 20px; }
  .ok { background: #eef5ec; color: #2f5a2b; }
  .fix { background: #fdf1e6; color: #7a4a17; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  td { padding: 7px 0; border-bottom: 1px solid #f0eee7; vertical-align: top; }
  td.t { color: #9b988f; width: 68px; font-variant-numeric: tabular-nums; }
  td.w { width: 90px; font-weight: 600; }
  .foot { color: #9b988f; font-size: 12px; margin-top: 18px; }
</style>
</head>
<body>
<div class="card">
  <h1>${esc(team.name)}</h1>
  <p class="task">${esc(task)}</p>
  <div class="people">
    ${team.members.map((member) => `<div class="person"><b>${esc(member.name)}</b> <span>${esc(member.jobLabel ?? member.job)}</span></div>`).join("")}
  </div>
  <h2>النتيجة</h2>
  <div class="deliverable">${esc(result.joined.body)}</div>
  ${result.joined.reviewLine
    ? `<div class="review ${result.reviews.at(-1)?.verdict === "approve" ? "ok" : "fix"}">${esc(result.joined.reviewLine)}</div>`
    : ""}
  <h2>مين عمل إيه</h2>
  <table>
    ${steps.map((step) => `<tr><td class="t">${step.at}ms</td><td class="w">${esc(step.who)}</td><td>${esc(step.what)}</td></tr>`).join("")}
  </table>
  <p class="foot">${esc(artifact)}</p>
</div>
</body>
</html>`;
}
