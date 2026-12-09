# Skills

One capability per entry, callable by the agent loop as a tool.

```
skills/
  types.ts        the SkillSpec contract (runner, effect, props, provenance, status)
  registry.ts     merges the families, validates at load, exposes the planner's tool surface
  runner.ts       one dispatcher; the two no-invention rules every text skill inherits
  families/       one file per family: writing, documents, reading, cv, study, research, voice, design, montage, github
  lib/            llm (this platform's model pool), storage (private bucket + signed link), documents (file builders), web (page reading, search), github_api (his connected GitHub account)
  studio/         the Studio source, copied verbatim - see PROVENANCE.md
  CATALOG.md      every skill, its source and whether it is callable (generated)
  skills_verify.ts  end-to-end check, no keys needed
```

## How a call flows

1. `agent/tool_registry.ts` merges `skillAgentTools()` into the tool list the planner reads, so the
   planner sees `document.word`, `reading.link_summary`, … beside `web.search` and the connector tools.
   A row in `agent_tool_registry` can switch a skill **off**; it can never invent one.
2. The planner returns `{action:"tool", tool:"document.word", input:{…}}`.
3. `ai-router` validates the input against the skill's schema, then calls `runSkill()` with a context
   holding this project's service client, the user id, the model pool and the uploader.
4. The result comes back as `{ok, text, files[]}`; the loop feeds `text` to the planner and the turn
   answers. A refusal is words, never a status code, and never a guessed figure.

## Adding a skill

Add one entry to the right family: `id`, `title`, `description` (written for disambiguation),
`props`, `required`, `priceKey`, `runner`, `run` (or `instruction` for a text skill), and `source`
naming the file it came from. A skill that reaches an outside system also declares its `tier`:
`act` (reads, runs alone), `approve` (writes into something the person owns, so the loop stops at a
preview first) or `hand_back` (runs nothing; it returns the exact steps for the person). A skill with
a `toolPath` must declare a tier, and a `hand_back` skill must not name a tool at all.
`assertSkillRegistry()` fails the module load if the entry cannot run.

## Verifying

```bash
deno run --node-modules-dir=auto --allow-env --allow-net --allow-read --allow-write \
  supabase/functions/ai-router/skills/skills_verify.ts
```

It builds a real .docx, .xlsx, .pptx and .pdf through the ported builders, runs a text skill against
a stub model, and drives the real agent loop through a real `document.word` call.
