# Skill catalog

Every skill that came out of the Studio source, with where it came from and whether the agent can
call it today. Generated from `registry.ts` (`skillCatalog()`), so this table cannot drift from the
code: re-run `deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts`.

Callable today: **50**. Catalogued but not wired: **2**.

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
| 36 | `calendar.list_events` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 37 | `calendar.search_events` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 38 | `calendar.availability` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 39 | `calendar.propose_event` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 40 | `calendar.create_event` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 41 | `calendar.update_event` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 42 | `calendar.delete_event` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 43 | `calendar.recurring_events` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 44 | `calendar.free_busy` | calendar | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar` | a connected Google Calendar account |
| 45 | `drive.search` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 46 | `drive.read_file` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 47 | `drive.download` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 48 | `drive.search_content` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 49 | `drive.folder_tree` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 50 | `drive.file_metadata` | drive | llm | ported_needs_key | `supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive` | a connected Google Drive account |
| 51 | `design.website` | design | job | needs_adaptation | `supabase/functions/site-builder/index.ts (975 lines) + agent/bridge.ts#build_website` | site_builder_jobs table; preview + publish storage paths; the consent-and-price gate in bridge.ts |
| 52 | `montage.render` | montage | job | needs_adaptation | `supabase/functions/montage/index.ts + montage-worker/index.ts + _shared/montage/*` | DAYTONA_API_KEY for the account that holds the suly-montage-v1 snapshot (Polt's account today); a montage_jobs queue on this project's credit model (Studio used profiles.credit_balance); the montage + montage-worker functions deployed |
