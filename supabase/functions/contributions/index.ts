// POST /functions/v1/contributions
//
//   {action:"draft", link, name?}  fetch the link, validate the playbook, keep it as a draft
//   {action:"prove", id}           run the proof; only a passing proof creates the skill
//
// The page never talks to GitHub and never writes a skill. It asks this function to read a link,
// shows the draft it gets back, and asks for the proof. The learned skill row that a turn can
// retrieve is written here, as `pending`, and flipped to `active` only after the proof passed, so
// a playbook that did not pass has nothing in the table retrieval reads.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { draftFromLink, proveDraft } from "../_shared/contributions/flow.ts";
import { learnedSkillFromDraft } from "../_shared/contributions/proof.ts";
import type { ContributionRow, SkillDraft } from "../_shared/contributions/types.ts";
import { SKILL_GATE } from "../ai-router/skills/registry-gate.ts";

const ALLOWED_METHODS = "GET, POST, OPTIONS";
const MAX_NAME = 120;
const MAX_DESCRIPTION = 1200;

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return withCors(
    req,
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    }),
    Deno.env.get("WEB_CORS_ORIGIN") ?? "",
    ALLOWED_METHODS,
  );
}

/** The agent's own tools, which are not skills. `ai-router/agent/tool_registry.ts` is their source
 *  of truth; the names are declared here because importing that module pulls the document
 *  libraries into this function for five strings. The table below wins when it is reachable. */
const AGENT_TOOL_NAMES = ["connected_app.status", "connected_app.read", "connected_app.read_multiple", "connected_app.write", "web.search"];

/** Every tool a contributed playbook may compose: the registered skills and the agent's own tools.
 *  The skills come from the gate the runner wrote, so this list cannot drift from what the planner
 *  is given. */
async function toolSurface(service: any): Promise<Set<string>> {
  const names = new Set<string>();
  for (const entry of SKILL_GATE.verified) names.add(entry.id);
  for (const name of AGENT_TOOL_NAMES) names.add(name);
  try {
    const { data } = await service.from("agent_tool_registry").select("name").eq("enabled", true);
    for (const row of Array.isArray(data) ? data : []) {
      if (typeof row?.name === "string" && row.name) names.add(row.name);
    }
  } catch {
    // A missing table is not a reason to refuse a playbook that composes a skill.
  }
  return names;
}

async function callerId(req: Request): Promise<{ service: any; userId: string } | null> {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return null;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  try {
    const service = createClient(url, key, { auth: { persistSession: false } });
    const { data } = await service.auth.getUser(token);
    const userId = data?.user?.id ?? null;
    return userId ? { service, userId } : null;
  } catch {
    return null;
  }
}

function rowFromDraft(draft: SkillDraft, userId: string, id: string): ContributionRow {
  const now = new Date().toISOString();
  return {
    id,
    user_id: userId,
    name: draft.name.slice(0, MAX_NAME),
    description: draft.description.slice(0, MAX_DESCRIPTION),
    when_to_use: draft.whenToUse,
    trigger_example: draft.triggerExample,
    steps: draft.steps,
    tools: draft.tools,
    source_kind: draft.source.kind,
    source_url: draft.source.url,
    source_ref: draft.source.ref,
    source_path: draft.source.path,
    source_sha: draft.source.sha,
    content_hash: draft.source.contentHash,
    bytes: draft.source.bytes,
    state: "drafted",
    refusal_code: null,
    refusal_detail: null,
    proof: null,
    learned_skill_id: null,
    visibility: "community",
    created_at: now,
    updated_at: now,
  };
}

function draftFromRow(row: Record<string, unknown>): SkillDraft {
  return {
    name: String(row.name ?? ""),
    description: String(row.description ?? ""),
    whenToUse: String(row.when_to_use ?? ""),
    triggerExample: String(row.trigger_example ?? ""),
    steps: Array.isArray(row.steps) ? row.steps.map(String) : [],
    tools: Array.isArray(row.tools) ? row.tools.map(String) : [],
    warnings: [],
    source: {
      kind: String(row.source_kind ?? "file") as SkillDraft["source"]["kind"],
      url: String(row.source_url ?? ""),
      owner: "",
      repo: "",
      ref: String(row.source_ref ?? ""),
      path: String(row.source_path ?? ""),
      sha: String(row.source_sha ?? ""),
      bytes: Number(row.bytes ?? 0),
      text: "",
      contentHash: String(row.content_hash ?? ""),
    },
  };
}

/** What the page shows before anything is proven. The file itself is not sent back. */
function preview(row: ContributionRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    when_to_use: row.when_to_use,
    trigger_example: row.trigger_example,
    steps: row.steps,
    tools: row.tools,
    source_kind: row.source_kind,
    source_url: row.source_url,
    source_ref: row.source_ref,
    source_path: row.source_path,
    state: row.state,
  };
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req, Deno.env.get("WEB_CORS_ORIGIN") ?? "", ALLOWED_METHODS);
  if (preflight) return preflight;
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);

  const caller = await callerId(req);
  if (!caller) return jsonResponse(req, { ok: false, error: "unauthorized" }, 401);
  const { service, userId } = caller;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");

  if (action === "draft") {
    const result = await draftFromLink({
      link: String(body.link ?? ""),
      name: typeof body.name === "string" ? body.name : undefined,
      registeredTools: await toolSurface(service),
    });
    if (!result.ok) return jsonResponse(req, { ok: false, refusal: result.refusal });
    const row = rowFromDraft(result.draft, userId, crypto.randomUUID());
    const { error } = await service.from("skill_contributions").insert(row);
    if (error) {
      if (error.code === "23505") {
        return jsonResponse(req, { ok: false, refusal: { code: "duplicate", message: "المهارة دي مضافة عندك قبل كده." } });
      }
      return jsonResponse(req, { ok: false, error: error.message }, 500);
    }
    return jsonResponse(req, { ok: true, contribution: preview(row), warnings: result.draft.warnings });
  }

  if (action === "prove") {
    const id = String(body.id ?? "");
    const { data, error } = await service.from("skill_contributions").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
    if (error) return jsonResponse(req, { ok: false, error: error.message }, 500);
    if (!data) return jsonResponse(req, { ok: false, error: "not_found" }, 404);

    const draftRow = draftFromRow(data as Record<string, unknown>);
    const proof = await proveDraft(draftRow, { userId, registeredTools: await toolSurface(service) });

    if (!proof.passed) {
      await service.from("skill_contributions")
        .update({ state: "failed", proof, refusal_code: proof.code, refusal_detail: proof.detail })
        .eq("id", id).eq("user_id", userId);
      return jsonResponse(req, { ok: false, state: "failed", proof, contribution: preview({ ...(data as ContributionRow), state: "failed" }) });
    }

    // The proof decided. The skill is written as pending first and activated second, so an
    // interrupted run leaves a row retrieval never reads rather than a half-live skill.
    const skill = learnedSkillFromDraft(draftRow);
    const description = skill.description.slice(0, MAX_DESCRIPTION);
    const inserted = await service.from("user_learned_skills").insert({
      user_id: userId,
      name: skill.name.slice(0, MAX_NAME),
      description,
      trigger_examples: skill.triggerExamples,
      steps: skill.steps,
      source_kind: "contribution",
      source_ref: null,
      content_hash: String(data.content_hash ?? ""),
      confidence: 0.8,
      status: "pending",
    }).select("id").maybeSingle();

    let learnedId = typeof inserted.data?.id === "string" ? inserted.data.id : "";
    if (inserted.error?.code === "23505") {
      const existing = await service.from("user_learned_skills")
        .select("id").eq("user_id", userId).eq("content_hash", String(data.content_hash ?? "")).maybeSingle();
      learnedId = typeof existing.data?.id === "string" ? existing.data.id : "";
    } else if (inserted.error) {
      return jsonResponse(req, { ok: false, error: inserted.error.message }, 500);
    }
    if (!learnedId) return jsonResponse(req, { ok: false, error: "skill_not_written" }, 500);

    await service.from("user_learned_skills").update({ status: "active" }).eq("id", learnedId).eq("user_id", userId);
    await service.from("skill_contributions")
      .update({ state: "proven", proof, learned_skill_id: learnedId, refusal_code: null, refusal_detail: null })
      .eq("id", id).eq("user_id", userId);
    return jsonResponse(req, { ok: true, state: "proven", proof, contribution: preview({ ...(data as ContributionRow), state: "proven" }) });
  }

  return jsonResponse(req, { ok: false, error: "unknown_action" }, 400);
});
