# Skill catalog

Every skill that came out of the Studio source, with where it came from and whether the agent can
call it today. Generated from `registry.ts` (`skillCatalog()`), so this table cannot drift from the
code: re-run `deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts`.

Registered (test passed): **127**. Blocked by the gate: **0**. Catalogued but not wired: **4**.

| # | skill | family | runner | status | state | Studio source | needs |
|---|-------|--------|--------|--------|-------|----------------|-------|
| 1 | `writing.translate` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#translate` | — |
| 2 | `writing.proofread` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#proofread` | — |
| 3 | `writing.tashkeel` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#tashkeel` | — |
| 4 | `writing.formal_email` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#formal_email` | — |
| 5 | `writing.social_post` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#social_post` | — |
| 6 | `writing.ad_copy` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#ad_copy` | — |
| 7 | `writing.cover_letter` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#cover_letter` | — |
| 8 | `writing.official_request` | writing | model | ported | live | `supabase/functions/agent/chat_tools_core.ts#official_request` | — |
| 9 | `writing.application` | writing | model | ported | live | `supabase/functions/agent/chat_tools_writing.ts#application` | — |
| 10 | `writing.content_ideas` | writing | model | ported | live | `supabase/functions/agent/chat_tools_writing.ts#content_ideas` | — |
| 11 | `document.word` | documents | docgen | ported | live | `supabase/functions/agent/docx.ts#buildDocx + services/tools/word.js` | — |
| 12 | `document.excel` | documents | docgen | ported | live | `supabase/functions/research/xlsx.ts#buildXlsx + services/tools/excel.js` | — |
| 13 | `document.presentation` | documents | docgen | ported | live | `supabase/functions/documents/deck.ts#buildRichPptx + services/tools/presentation.js` | — |
| 14 | `document.pdf` | documents | docgen | ported | live | `supabase/functions/documents/pdf.ts#buildPdf + services/tools/pdf.js` | network:fonts (Amiri/Naskh fetched from google/fonts at first use) |
| 15 | `reading.link_summary` | reading | llm | ported | live | `supabase/functions/link-summary/index.ts` | — |
| 16 | `reading.pdf_text` | reading | llm | ported | live | `supabase/functions/pdf-chat/index.ts (text path only)` | — |
| 17 | `reading.ocr` | reading | llm | ported_needs_key | live | `supabase/functions/ocr/index.ts` | a vision-capable model in the platform pool (image content parts) |
| 18 | `reading.invoice_extract` | reading | llm | ported_needs_key | live | `supabase/functions/invoice-extract/index.ts` | VERYFI_* API keys (Studio used Veryfi OCR + the site-wide monthly cap) |
| 19 | `cv.write` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_write` | — |
| 20 | `cv.match` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_match` | — |
| 21 | `cv.tailor` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_tailor` | — |
| 22 | `study.summary` | study | llm | ported | live | `supabase/functions/study/index.ts (summary mode)` | — |
| 23 | `study.flashcards` | study | llm | ported | live | `supabase/functions/study/index.ts (flashcards mode)` | — |
| 24 | `study.quiz` | study | llm | ported | live | `supabase/functions/study/index.ts (quiz mode)` | — |
| 25 | `study.explain` | study | llm | ported | live | `supabase/functions/study/index.ts (explain mode)` | — |
| 26 | `study.plan` | study | llm | ported | live | `supabase/functions/study/index.ts (plan mode)` | — |
| 27 | `research.deep_search` | research | llm | ported_needs_key | live | `supabase/functions/deep-search/index.ts + research/index.ts` | TAVILY_API_KEY in the function secrets |
| 28 | `voice.meeting_notes` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=meeting) + chat_tools_study_voice.ts` | — |
| 29 | `voice.voice_summary` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=summarize) + chat_tools_study_voice.ts` | — |
| 30 | `voice.notes` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=notes)` | — |
| 31 | `voice.interview` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=interview)` | — |
| 32 | `design.image_prompt` | design | llm | ported | live | `supabase/functions/image-prompt/index.ts + services/tools/image-prompt.js` | — |
| 33 | `design.infographic` | design | llm | ported | live | `services/tools/infographic.js (JSON contract and validator) + studio/design/infographic.ts (server renderer, written for this project)` | — |
| 34 | `design.logo_svg` | design | llm | ported | live | `services/tools/logo_svg.js (prompt) + studio/design/logo.ts (server-side sanitiser, written for this project)` | — |
| 35 | `montage.plan` | montage | docgen | ported | live | `supabase/functions/montage/index.ts (quote validation)` | — |
| 36 | `content.write_post` | content | llm | native | live | `written for this platform: supabase/functions/ai-router/skills/families/content.ts` | — |
| 37 | `content.post_variants` | content | llm | native | live | `written for this platform: supabase/functions/ai-router/skills/families/content.ts` | — |
| 38 | `content.hashtags` | content | llm | native | live | `written for this platform: supabase/functions/ai-router/skills/families/content.ts` | — |
| 39 | `content.image_brief` | content | llm | native | live | `written for this platform: supabase/functions/ai-router/skills/families/content.ts` | — |
| 40 | `content.carousel_outline` | content | llm | native | live | `written for this platform: supabase/functions/ai-router/skills/families/content.ts` | — |
| 41 | `site.build_page` | site | llm | ported | live | `supabase/functions/ai-router/skills/families/site.ts (new) + studio/site/sanitise.ts (new)` | — |
| 42 | `site.build_site` | site | llm | ported | live | `supabase/functions/ai-router/skills/families/site.ts (new) + studio/site/sanitise.ts (new)` | — |
| 43 | `github.search_repos` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 44 | `github.read_file` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 45 | `github.list_issues` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 46 | `github.list_pull_requests` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 47 | `github.search_code` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 48 | `github.list_branches` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 49 | `github.list_releases` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 50 | `github.list_workflow_runs` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 51 | `github.pr_diff` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 52 | `github.whoami` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 53 | `github.get_issue` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 54 | `github.list_commits` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 55 | `github.issue_comments` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 56 | `github.open_issue` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 57 | `github.comment` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 58 | `github.commit_file` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 59 | `github.open_pull_request` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github` | a connected GitHub account |
| 60 | `github.merge_pr` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (merge is deliberately absent)` | a connected GitHub account to find the pull request |
| 61 | `github.create_release` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (releases are deliberately absent)` | a connected GitHub account to find the repository |
| 62 | `github.fork_repo` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (forks are deliberately absent)` | a connected GitHub account to find the repository |
| 63 | `github.delete_branch` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (no branch-delete slug exists)` | a connected GitHub account to find the repository |
| 64 | `github.change_repo_settings` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (repo settings are deliberately absent)` | a connected GitHub account to find the repository |
| 65 | `github.manage_collaborators` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (collaborator changes are deliberately absent)` | a connected GitHub account to find the repository |
| 66 | `github.manage_secrets` | github | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.github (secrets are deliberately absent)` | a connected GitHub account to find the repository |
| 67 | `gmail.search` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 68 | `gmail.read_thread` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 69 | `gmail.list_attachments` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 70 | `gmail.download_attachment` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 71 | `gmail.create_draft` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 72 | `gmail.reply_in_thread` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 73 | `gmail.send_message` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 74 | `gmail.label_message` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 75 | `gmail.mark_read` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 76 | `gmail.mark_unread` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 77 | `gmail.forward_as_draft` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 78 | `gmail.unread` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 79 | `gmail.from_sender` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 80 | `gmail.with_attachments` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 81 | `gmail.find` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 82 | `gmail.read_message` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 83 | `gmail.list_labels` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 84 | `gmail.list_threads` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 85 | `gmail.get_draft` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 86 | `gmail.list_drafts` | gmail | job | ported_needs_key | live | `skills/gmail/skills.ts` | a connected Gmail account to find the mailbox |
| 87 | `gmail.forward_and_delegate` | gmail | llm | ported_needs_key | live | `skills/gmail/family.ts (forwarding, filters and delegates have no skill and no slug here)` | a connected Gmail account to find the mailbox |
| 88 | `gmail.delete_permanently` | gmail | llm | ported_needs_key | live | `skills/gmail/family.ts (permanent delete has no skill and no slug here)` | a connected Gmail account to find the mailbox |
| 89 | `calendar.list_events` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 90 | `calendar.search_events` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 91 | `calendar.availability` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 92 | `calendar.propose_event` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 93 | `calendar.create_event` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 94 | `calendar.update_event` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 95 | `calendar.delete_event` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 96 | `calendar.share_calendar` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googlecalendar (the ACL tools are deliberately absent)` | a connected Google Calendar account to find the calendar |
| 97 | `calendar.recurring_events` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 98 | `calendar.delete_calendar` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googlecalendar (calendar lifecycle is deliberately absent)` | a connected Google Calendar account to find the calendar |
| 99 | `calendar.free_busy` | calendar | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 100 | `drive.search` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 101 | `drive.read_file` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 102 | `drive.download` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 103 | `drive.share_file` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googledrive (the sharing tools are deliberately absent)` | a connected Google Drive account to find the file |
| 104 | `drive.search_content` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 105 | `drive.delete_file` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googledrive (delete is deliberately absent)` | a connected Google Drive account to find the file |
| 106 | `drive.folder_tree` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 107 | `drive.file_metadata` | drive | llm | ported_needs_key | live | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 108 | `vault.list` | vault | llm | native | live | `native: supabase/migrations/20261209170000_user_secret_vault.sql` | vault migrations applied |
| 109 | `vault.request_secret` | vault | llm | native | live | `native: supabase/migrations/20261209170000_user_secret_vault.sql` | vault migrations applied |
| 110 | `vault.request_permission` | vault | llm | native | live | `native: supabase/migrations/20261209173000_user_vault_permissions.sql` | vault migrations applied |
| 111 | `media.image_generate` | media | docgen | native | live | `supabase/functions/image-generator/index.ts + services/image-edit.js (Studio) — provider call rebuilt in _shared/media_generation.ts` | AGNES_API_KEY |
| 112 | `media.image_edit` | media | docgen | native | live | `supabase/functions/image-generator/index.ts + services/image-edit.js (Studio)` | AGNES_API_KEY |
| 113 | `media.text_to_speech` | media | docgen | native | live | `supabase/functions/voice/index.ts (action=tts) — provider call rebuilt in _shared/media_generation.ts` | SPEECHIFY_API_KEY |
| 114 | `media.transcribe` | media | docgen | native | live | `supabase/functions/voice/index.ts (action=stt) — provider call rebuilt in _shared/media_generation.ts` | GROQ_API_KEY |
| 115 | `task.create` | tasks | llm | native | live | `native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql` | user tasks migration applied |
| 116 | `task.list` | tasks | llm | native | live | `native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql` | user tasks migration applied |
| 117 | `task.set_state` | tasks | llm | native | live | `native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql` | user tasks migration applied |
| 118 | `task.run_now` | tasks | llm | native | live | `native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql` | user tasks migration applied |
| 119 | `device.list` | device | docgen | native | live | `supabase/functions/_shared/device_bridge/core.mjs` | — |
| 120 | `device.read_file` | device | docgen | native | live | `supabase/functions/_shared/device_bridge/core.mjs` | — |
| 121 | `device.info` | device | docgen | native | live | `supabase/functions/_shared/device_bridge/core.mjs` | — |
| 122 | `goals.list` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 123 | `goals.create` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 124 | `goals.update` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 125 | `goals.checkin` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 126 | `persona.get` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 127 | `persona.set` | goals | llm | native | live | `native: supabase/migrations/20261213020000_goals_and_agent_persona.sql` | goals migration applied |
| 128 | `design.website` | design | job | needs_adaptation | catalog_only | `supabase/functions/site-builder/index.ts (975 lines) + agent/bridge.ts#build_website` | site_builder_jobs table; preview + publish storage paths; the consent-and-price gate in bridge.ts |
| 129 | `montage.render` | montage | job | needs_adaptation | catalog_only | `supabase/functions/montage/index.ts + montage-worker/index.ts + _shared/montage/*` | DAYTONA_API_KEY for the account that holds the suly-montage-v1 snapshot (Polt's account today); a montage_jobs queue on this project's credit model (Studio used profiles.credit_balance); the montage + montage-worker functions deployed |
| 130 | `site.publish` | site | job | needs_adaptation | catalog_only | `not built: needs a public storage path, a domain and a confirmation naming the address` | public bucket path for published pages; domain or subdomain mapping; an approval that names the exact address |
| 131 | `media.video_generate` | media | job | needs_adaptation | catalog_only | `supabase/functions/generation-worker/index.ts (Studio video path)` | a video provider account and a budget per render, chosen by the owner; a queue for renders of a minute or more, so a chat turn never waits on one |
