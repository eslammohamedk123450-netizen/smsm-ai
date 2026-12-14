import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  candidatesFromListing,
  contentHash,
  contributionDescription,
  contributionName,
  contributionRow,
  draftStoredLine,
  firstHeading,
  looksLikeSkillFile,
  readContributionLink,
} from "../_shared/contributions_draft.ts";

Deno.test("a file link is read as a raw file, and the address fetched is one this module built", () => {
  const verdict = readContributionLink("https://github.com/owner/repo/blob/main/skills/contracts.md");
  assert(verdict.ok);
  if (!verdict.ok) return;
  assertEquals(verdict.link.kind, "file");
  assertEquals(verdict.link.ref, "owner/repo@main");
  assertEquals(verdict.link.path, "skills/contracts.md");
  assertEquals(verdict.link.fetchUrl, "https://raw.githubusercontent.com/owner/repo/main/skills/contracts.md");
});

Deno.test("a repo link and a folder link are listings, not skills", () => {
  const repo = readContributionLink("https://github.com/owner/repo");
  assert(repo.ok);
  if (repo.ok) {
    assertEquals(repo.link.kind, "repo");
    assertEquals(repo.link.fetchUrl, "https://api.github.com/repos/owner/repo/contents");
  }
  const folder = readContributionLink("https://github.com/owner/repo/tree/main/skills");
  assert(folder.ok);
  if (folder.ok) {
    assertEquals(folder.link.kind, "folder");
    assertEquals(folder.link.path, "skills");
    assert(folder.link.fetchUrl.includes("/contents/skills?ref=main"));
  }
});

Deno.test("a link that is not GitHub over https is refused before anything is fetched", () => {
  for (const [link, code] of [
    ["", "not_a_link"],
    ["not a link at all", "not_a_link"],
    ["http://github.com/owner/repo", "not_https"],
    ["https://example.com/owner/repo", "not_github"],
    ["https://169.254.169.254/latest/meta-data", "not_github"],
    ["https://github.com/owner", "unreadable"],
  ] as const) {
    const verdict = readContributionLink(link);
    assertEquals(verdict.ok, false, link);
    if (!verdict.ok) assertEquals(verdict.code, code, link);
  }
});

Deno.test("a listing offers only the files that can carry a playbook", () => {
  const candidates = candidatesFromListing({
    slug: "owner/repo",
    branch: "main",
    entries: [
      { type: "file", path: "SKILL.md" },
      { type: "file", path: "skills/other.md" },
      { type: "file", path: "image.png" },
      { type: "dir", path: "skills" },
    ],
  });
  assertEquals(candidates.length, 2);
  assertEquals(candidates[0].url, "https://github.com/owner/repo/blob/main/SKILL.md");
  assertEquals(looksLikeSkillFile("a/b/c.txt"), true);
  assertEquals(looksLikeSkillFile("a/b/c.png"), false);
});

Deno.test("the name is his, or the file's own heading, and never an invented title", () => {
  assertEquals(contributionName("مراجعة عقود", "x/y.md", "# تلخيص عقد"), "مراجعة عقود");
  assertEquals(contributionName("", "x/y.md", "# تلخيص عقد"), "تلخيص عقد");
  assertEquals(contributionName(undefined, "skills/contract-summary.md", null), "contract summary");
});

Deno.test("the description is the file's own first paragraph, not a summary of it", () => {
  const content = "# عنوان\n\nالسطر الأول من الوصف.\nوسطر تاني معاه.\n\nفقرة تانية مش هتاخد مكانها.\n";
  assertEquals(contributionDescription(content), "السطر الأول من الوصف. وسطر تاني معاه.");
  assertEquals(contributionDescription("# بس عنوان\n"), "", "a heading alone is not a description");
  assertEquals(firstHeading(content), "عنوان");
});

Deno.test("the row carries the state the schema means and no steps it did not read", async () => {
  const verdict = readContributionLink("https://github.com/owner/repo/blob/main/SKILL.md");
  assert(verdict.ok);
  if (!verdict.ok) return;
  const hash = await contentHash(new TextEncoder().encode("# مهارة\n\nتوصف بكذا.\n"));
  assertEquals(hash.length, 64);
  assertEquals(/^[a-f0-9]{64}$/.test(hash), true, "the column's own format is lowercase hex");
  const row = contributionRow({
    userId: "00000000-0000-4000-8000-000000000001",
    link: verdict.link,
    name: "مراجعة عقود",
    description: "توصف بكذا.",
    contentHash: hash,
    bytes: 24,
  });
  assertEquals(row.state, "drafted");
  assertEquals(row.steps, [], "the extractor is not in this tree, so nothing is claimed here");
  assertEquals(row.source_kind, "file");
  assertEquals(row.source_sha, "", "no git sha was read, so none is written");
  assertEquals(row.visibility, "community");
  assertEquals(row.user_id, "00000000-0000-4000-8000-000000000001");
});

Deno.test("what the person reads says saved and not proven, and never done", () => {
  const line = draftStoredLine("مراجعة عقود", 1200);
  assert(line.includes("مراجعة عقود"));
  assert(line.includes("لسه ما اتجرّبتش"), line);
  assertEquals(line.includes("تم"), false, "the sentence must not read as done");
});
