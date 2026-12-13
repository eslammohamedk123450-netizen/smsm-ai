// The path a pasted link walks: link -> file -> playbook -> tool check -> proof.
//
// Every step either returns a draft that can be shown to the person, or a refusal that names what
// stopped it. Nothing is stored as a skill on the way through.
import { fetchSource, listSkillCandidates, resolveDefaultBranch, type FetchDeps } from "./fetch.ts";
import { parseSourceLink } from "./link.ts";
import { parseSkillFile } from "./parse.ts";
import { proveSkill, type ProofDeps } from "./proof.ts";
import { checkToolSurface } from "./tools.ts";
import type { DraftResult, Proof, SkillDraft } from "./types.ts";

export interface DraftInput {
  link: string;
  /** The name typed on the page. The file's own name wins when it has one. */
  name?: string;
  /** Registered tool ids. A playbook may compose these and nothing else. */
  registeredTools: Set<string>;
  deps?: FetchDeps;
}

/** A repo or a folder that did not give us a playbook may still hold several. Offer them. */
async function offerSkillFiles(
  link: { kind: string; owner: string; repo: string; url: string; path: string; ref: string | null },
  ref: string,
  deps: FetchDeps,
  cause: string,
): Promise<DraftResult | null> {
  if (link.kind !== "repo" && link.kind !== "folder") return null;
  const candidates = await listSkillCandidates({ ...link, kind: link.kind as "repo" | "folder", host: "github.com" }, ref, deps);
  if (!candidates.length) return null;
  return {
    ok: false,
    refusal: {
      code: "pick_one",
      message: "المستودع ده فيه مهارات جاهزة جواه. اختار واحدة وأنا أقراها.",
      detail: cause,
      candidates,
    },
  };
}

export async function draftFromLink(input: DraftInput): Promise<DraftResult> {
  const parsed = parseSourceLink(input.link);
  if (!parsed.ok) return parsed;

  const deps = input.deps ?? {};
  const fetched = await fetchSource(parsed.link, deps);
  if (!fetched.ok) {
    // The repo root may have no SKILL.md and no README at all, but skill files deeper inside.
    if (fetched.refusal.code === "no_skill_file") {
      const ref = parsed.link.ref ?? await resolveDefaultBranch(parsed.link, deps);
      if (ref) {
        const offered = await offerSkillFiles(parsed.link, ref, deps, fetched.refusal.code);
        if (offered) return offered;
      }
    }
    return fetched;
  }

  const parsedSkill = parseSkillFile({
    text: fetched.source.text,
    path: fetched.source.path,
    fallbackName: input.name ?? parsed.link.repo,
  });
  if (!parsedSkill.ok) {
    // A README that is not a playbook is the usual case for a repo root: point at the real ones.
    const offered = await offerSkillFiles(parsed.link, fetched.source.ref, deps, parsedSkill.refusal.code);
    if (offered) return offered;
    return parsedSkill;
  }

  const refusal = checkToolSurface(parsedSkill.parsed.tools, input.registeredTools);
  if (refusal) return { ok: false, refusal };

  const draft: SkillDraft = { ...parsedSkill.parsed, source: fetched.source };
  return { ok: true, draft };
}

export async function proveDraft(draft: SkillDraft, deps: ProofDeps): Promise<Proof> {
  return await proveSkill(draft, deps);
}
