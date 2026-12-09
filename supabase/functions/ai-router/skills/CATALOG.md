# Skill catalog

Every skill that came out of the Studio source, with where it came from and whether the agent can
call it today. Generated from `registry.ts` (`skillCatalog()`), so this table cannot drift from the
code: re-run `deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts`.

Registered (test passed): **34**. Blocked by the gate: **1**. Catalogued but not wired: **2**.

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
| 13 | `document.pdf` | documents | docgen | ported | live | `supabase/functions/documents/pdf.ts#buildPdf + services/tools/pdf.js` | network:fonts (Amiri/Naskh fetched from google/fonts at first use) |
| 14 | `reading.link_summary` | reading | llm | ported | live | `supabase/functions/link-summary/index.ts` | — |
| 15 | `reading.pdf_text` | reading | llm | ported | live | `supabase/functions/pdf-chat/index.ts (text path only)` | — |
| 16 | `reading.ocr` | reading | llm | ported_needs_key | live | `supabase/functions/ocr/index.ts` | a vision-capable model in the platform pool (image content parts) |
| 17 | `reading.invoice_extract` | reading | llm | ported_needs_key | live | `supabase/functions/invoice-extract/index.ts` | VERYFI_* API keys (Studio used Veryfi OCR + the site-wide monthly cap) |
| 18 | `cv.write` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_write` | — |
| 19 | `cv.match` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_match` | — |
| 20 | `cv.tailor` | cv | llm | ported | live | `supabase/functions/creative-docs/index.ts#cv_tailor` | — |
| 21 | `study.summary` | study | llm | ported | live | `supabase/functions/study/index.ts (summary mode)` | — |
| 22 | `study.flashcards` | study | llm | ported | live | `supabase/functions/study/index.ts (flashcards mode)` | — |
| 23 | `study.quiz` | study | llm | ported | live | `supabase/functions/study/index.ts (quiz mode)` | — |
| 24 | `study.explain` | study | llm | ported | live | `supabase/functions/study/index.ts (explain mode)` | — |
| 25 | `study.plan` | study | llm | ported | live | `supabase/functions/study/index.ts (plan mode)` | — |
| 26 | `research.deep_search` | research | llm | ported_needs_key | live | `supabase/functions/deep-search/index.ts + research/index.ts` | TAVILY_API_KEY in the function secrets |
| 27 | `voice.meeting_notes` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=meeting) + chat_tools_study_voice.ts` | — |
| 28 | `voice.voice_summary` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=summarize) + chat_tools_study_voice.ts` | — |
| 29 | `voice.notes` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=notes)` | — |
| 30 | `voice.interview` | voice | llm | ported | live | `supabase/functions/voice/index.ts (action=interview)` | — |
| 31 | `design.image_prompt` | design | llm | ported | live | `supabase/functions/image-prompt/index.ts + services/tools/image-prompt.js` | — |
| 32 | `design.infographic` | design | llm | ported | live | `services/tools/infographic.js (JSON contract and validator) + studio/design/infographic.ts (server renderer, written for this project)` | — |
| 33 | `design.logo_svg` | design | llm | ported | live | `services/tools/logo_svg.js (prompt) + studio/design/logo.ts (server-side sanitiser, written for this project)` | — |
| 34 | `montage.plan` | montage | docgen | ported | live | `supabase/functions/montage/index.ts (quote validation)` | — |
| 35 | `document.presentation` | documents | docgen | ported | blocked | `supabase/functions/documents/deck.ts#buildRichPptx + services/tools/presentation.js` | — |
| 36 | `design.website` | design | job | needs_adaptation | catalog_only | `supabase/functions/site-builder/index.ts (975 lines) + agent/bridge.ts#build_website` | site_builder_jobs table; preview + publish storage paths; the consent-and-price gate in bridge.ts |
| 37 | `montage.render` | montage | job | needs_adaptation | catalog_only | `supabase/functions/montage/index.ts + montage-worker/index.ts + _shared/montage/*` | DAYTONA_API_KEY for the account that holds the suly-montage-v1 snapshot (Polt's account today); a montage_jobs queue on this project's credit model (Studio used profiles.credit_balance); the montage + montage-worker functions deployed |
