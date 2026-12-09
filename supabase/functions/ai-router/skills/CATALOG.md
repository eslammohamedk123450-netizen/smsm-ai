# Skill catalog

Every skill that came out of the Studio source, with where it came from and whether the agent can
call it today. Generated from `registry.ts` (`skillCatalog()`), so this table cannot drift from the
code: re-run `deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts`.

Callable today: **59**. Catalogued but not wired: **2**.

| # | skill | family | runner | status | Studio source | needs |
|---|-------|--------|--------|--------|----------------|-------|
| 1 | `writing.translate` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#translate` | — |
| 2 | `writing.proofread` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#proofread` | — |
| 3 | `writing.tashkeel` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#tashkeel` | — |
| 4 | `writing.formal_email` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#formal_email` | — |
| 5 | `writing.social_post` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#social_post` | — |
| 6 | `writing.ad_copy` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#ad_copy` | — |
| 7 | `writing.cover_letter` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#cover_letter` | — |
| 8 | `writing.official_request` | writing | model | ported | `supabase/functions/agent/chat_tools_core.ts#official_request` | — |
| 9 | `writing.application` | writing | model | ported | `supabase/functions/agent/chat_tools_writing.ts#application` | — |
| 10 | `writing.content_ideas` | writing | model | ported | `supabase/functions/agent/chat_tools_writing.ts#content_ideas` | — |
| 11 | `document.word` | documents | docgen | ported | `supabase/functions/agent/docx.ts#buildDocx + services/tools/word.js` | — |
| 12 | `document.excel` | documents | docgen | ported | `supabase/functions/research/xlsx.ts#buildXlsx + services/tools/excel.js` | — |
| 13 | `document.presentation` | documents | docgen | ported | `supabase/functions/documents/deck.ts#buildRichPptx + services/tools/presentation.js` | — |
| 14 | `document.pdf` | documents | docgen | ported | `supabase/functions/documents/pdf.ts#buildPdf + services/tools/pdf.js` | network:fonts (Amiri/Naskh fetched from google/fonts at first use) |
| 15 | `reading.link_summary` | reading | llm | ported | `supabase/functions/link-summary/index.ts` | — |
| 16 | `reading.pdf_text` | reading | llm | ported | `supabase/functions/pdf-chat/index.ts (text path only)` | — |
| 17 | `reading.ocr` | reading | llm | ported_needs_key | `supabase/functions/ocr/index.ts` | a vision-capable model in the platform pool (image content parts) |
| 18 | `reading.invoice_extract` | reading | llm | ported_needs_key | `supabase/functions/invoice-extract/index.ts` | VERYFI_* API keys (Studio used Veryfi OCR + the site-wide monthly cap) |
| 19 | `cv.write` | cv | llm | ported | `supabase/functions/creative-docs/index.ts#cv_write` | — |
| 20 | `cv.match` | cv | llm | ported | `supabase/functions/creative-docs/index.ts#cv_match` | — |
| 21 | `cv.tailor` | cv | llm | ported | `supabase/functions/creative-docs/index.ts#cv_tailor` | — |
| 22 | `study.summary` | study | llm | ported | `supabase/functions/study/index.ts (summary mode)` | — |
| 23 | `study.flashcards` | study | llm | ported | `supabase/functions/study/index.ts (flashcards mode)` | — |
| 24 | `study.quiz` | study | llm | ported | `supabase/functions/study/index.ts (quiz mode)` | — |
| 25 | `study.explain` | study | llm | ported | `supabase/functions/study/index.ts (explain mode)` | — |
| 26 | `study.plan` | study | llm | ported | `supabase/functions/study/index.ts (plan mode)` | — |
| 27 | `research.deep_search` | research | llm | ported_needs_key | `supabase/functions/deep-search/index.ts + research/index.ts` | TAVILY_API_KEY in the function secrets |
| 28 | `voice.meeting_notes` | voice | llm | ported | `supabase/functions/voice/index.ts (action=meeting) + chat_tools_study_voice.ts` | — |
| 29 | `voice.voice_summary` | voice | llm | ported | `supabase/functions/voice/index.ts (action=summarize) + chat_tools_study_voice.ts` | — |
| 30 | `voice.notes` | voice | llm | ported | `supabase/functions/voice/index.ts (action=notes)` | — |
| 31 | `voice.interview` | voice | llm | ported | `supabase/functions/voice/index.ts (action=interview)` | — |
| 32 | `design.image_prompt` | design | llm | ported | `supabase/functions/image-prompt/index.ts + services/tools/image-prompt.js` | — |
| 33 | `design.infographic` | design | llm | ported | `services/tools/infographic.js (JSON contract and validator) + studio/design/infographic.ts (server renderer, written for this project)` | — |
| 34 | `design.logo_svg` | design | llm | ported | `services/tools/logo_svg.js (prompt) + studio/design/logo.ts (server-side sanitiser, written for this project)` | — |
| 35 | `montage.plan` | montage | docgen | ported | `supabase/functions/montage/index.ts (quote validation)` | — |
| 36 | `github.search_repos` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 37 | `github.read_file` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 38 | `github.list_issues` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 39 | `github.list_pull_requests` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 40 | `github.search_code` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 41 | `github.list_branches` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 42 | `github.list_releases` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 43 | `github.list_workflow_runs` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 44 | `github.pr_diff` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 45 | `github.whoami` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 46 | `github.get_issue` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 47 | `github.list_commits` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 48 | `github.issue_comments` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 49 | `github.open_issue` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 50 | `github.comment` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 51 | `github.commit_file` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 52 | `github.open_pull_request` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 53 | `github.merge_pr` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (merge is deliberately absent)` | a connected GitHub account to find the pull request |
| 54 | `github.create_release` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (releases are deliberately absent)` | a connected GitHub account to find the repository |
| 55 | `github.fork_repo` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (forks are deliberately absent)` | a connected GitHub account to find the repository |
| 56 | `github.delete_branch` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (no branch-delete slug exists)` | a connected GitHub account to find the repository |
| 57 | `github.change_repo_settings` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (repo settings are deliberately absent)` | a connected GitHub account to find the repository |
| 58 | `github.manage_collaborators` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (collaborator changes are deliberately absent)` | a connected GitHub account to find the repository |
| 59 | `github.manage_secrets` | github | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (secrets are deliberately absent)` | a connected GitHub account to find the repository |
| 60 | `design.website` | design | job | needs_adaptation | `supabase/functions/site-builder/index.ts (975 lines) + agent/bridge.ts#build_website` | site_builder_jobs table; preview + publish storage paths; the consent-and-price gate in bridge.ts |
| 61 | `montage.render` | montage | job | needs_adaptation | `supabase/functions/montage/index.ts + montage-worker/index.ts + _shared/montage/*` | DAYTONA_API_KEY for the account that holds the suly-montage-v1 snapshot (Polt's account today); a montage_jobs queue on this project's credit model (Studio used profiles.credit_balance); the montage + montage-worker functions deployed |
