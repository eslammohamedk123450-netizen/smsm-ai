// The path a pasted link walks: link -> file -> playbook -> tool check -> proof.
//
// Every step either returns a draft that can be shown to the person, or a refusal that names what
// stopped it. Nothing is stored as a skill on the way through.
import { fetchSource, type FetchDeps } from "./fetch.ts";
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

export async function draftFromLink(input: DraftInput): Promise<DraftResult> {
  const parsed = parseSourceLink(input.link);
  if (!parsed.ok) return parsed;

  const fetched = await fetchSource(parsed.link, input.deps ?? {});
  if (!fetched.ok) return fetched;

  const parsedSkill = parseSkillFile({
    text: fetched.source.text,
    path: fetched.source.path,
    fallbackName: input.name ?? parsed.link.repo,
  });
  if (!parsedSkill.ok) return parsedSkill;

  const refusal = checkToolSurface(parsedSkill.parsed.tools, input.registeredTools);
  if (refusal) return { ok: false, refusal };

  const draft: SkillDraft = { ...parsedSkill.parsed, source: fetched.source };
  return { ok: true, draft };
}

export async function proveDraft(draft: SkillDraft, deps: ProofDeps): Promise<Proof> {
  return await proveSkill(draft, deps);
}
