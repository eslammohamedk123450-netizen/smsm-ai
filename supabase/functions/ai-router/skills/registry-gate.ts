// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-13T10:38:42.434Z",
  "runMs": 7468,
  "deno": "2.9.9",
  "verified": [
    {
      "id": "writing.translate",
      "fingerprint": "d07787142fc8b1f17e921a9ae608c57bcbf19eb4db1f269b94907546d8240f50",
      "tests": [
        "writing.translate: the dialect and Arabizi rules are in the instruction",
        "writing.translate: carries its instruction, the no-invention rule and the user's text",
        "writing.translate: tells the model the target language it was given",
        "writing.translate: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/batch_a_arabic_and_copy.test.ts",
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.proofread",
      "fingerprint": "f44585a58e69c5941938f0cfd45612c1b4cc4e9d15ee88419a94958f167b2abf",
      "tests": [
        "writing.proofread: carries its instruction, the no-invention rule and the user's text",
        "writing.proofread: an empty body is refused in words, never written from nothing",
        "writing.proofread: an over-long body is refused instead of silently cut"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.tashkeel",
      "fingerprint": "3aac1d14a3ca1eebee3bf2cb2d756dc9efb070156d45440ca574db0c7df647c0",
      "tests": [
        "writing.tashkeel: carries its instruction, the no-invention rule and the user's text",
        "writing.tashkeel: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.formal_email",
      "fingerprint": "dcfa43648ecb4eea96edf913aaf37d69bcfcdc5e27012b016e591b781270369f",
      "tests": [
        "writing.formal_email: carries its instruction, the no-invention rule and the user's text",
        "writing.formal_email: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.social_post",
      "fingerprint": "cd0b3d85fb347626ca7f74e6a877437b223df1c2f60f2bc93657ec447946a715",
      "tests": [
        "writing.social_post: carries its instruction, the no-invention rule and the user's text",
        "writing.social_post: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.ad_copy",
      "fingerprint": "8ef9fa9841a3014f7a6d62cb582e588bec3ef97a0361a04109f7f5340b6a96aa",
      "tests": [
        "writing.ad_copy: carries its instruction, the no-invention rule and the user's text",
        "writing.ad_copy: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.cover_letter",
      "fingerprint": "a9c6ee7d696e7d5cb0a61fe0f48d9dcee9cf58e0b88ff4b87f16ff05e1e5704d",
      "tests": [
        "writing.cover_letter: carries its instruction, the no-invention rule and the user's text",
        "writing.cover_letter: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.official_request",
      "fingerprint": "44b865a4c58abdb151a79b788c945f2d73c07ee8acb40b1b27e1f8221159b7a6",
      "tests": [
        "writing.official_request: carries its instruction, the no-invention rule and the user's text",
        "writing.official_request: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.application",
      "fingerprint": "aa5af309681b78aef63a61aba9232ebf8e7f703593fc36267145ccac1a2ce239",
      "tests": [
        "writing.application: carries its instruction, the no-invention rule and the user's text",
        "writing.application: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.content_ideas",
      "fingerprint": "df3d1b2db918c800ddf872725b821706b8bdfda3e46b03e08ec71705be5cacff",
      "tests": [
        "writing.content_ideas: carries its instruction, the no-invention rule and the user's text",
        "writing.content_ideas: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "tests/writing.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.arabic_grammar",
      "fingerprint": "c47b6721f4a2834a54c186ac1d6eff96bc34015afdc4514b0fa09dd115ab3fd9",
      "tests": [
        "writing.arabic_grammar: corrects with a reason table and refuses an empty text"
      ],
      "files": [
        "tests/batch_a_arabic_and_copy.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.arabic_copy",
      "fingerprint": "724f3bf694781d7f6f979f089f584dbc7d94096fb95bfcc5a01ae6a1b0011bf7",
      "tests": [
        "writing.arabic_copy: MSA by default, dialect only with a reason, and no invented claims"
      ],
      "files": [
        "tests/batch_a_arabic_and_copy.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "document.word",
      "fingerprint": "862bee19ac35e443badb5718a74da46ca408ec79fc0c66e5ab5e85baecfdcebb",
      "tests": [
        "document.word: US Letter reaches the page size",
        "document.word: landscape turns the page and says so",
        "document.word: a table of contents is a real field Word can fill",
        "document.word: builds a real docx and returns one link",
        "document.word: empty content is refused, not built"
      ],
      "files": [
        "tests/documents.test.ts",
        "tests/documents_word.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "document.excel",
      "fingerprint": "ec0427c4e02c5b25707f7d4b627627439dbc8217f99dcf05ff44e7e6c75f5ebc",
      "tests": [
        "document.excel: a cell that starts with = is a formula, not text",
        "document.excel: the formula, the width and the frozen header reach the sheet XML",
        "document.excel: builds a real xlsx with the user's rows",
        "document.excel: a sheet with no rows is refused"
      ],
      "files": [
        "tests/documents.test.ts",
        "tests/documents_excel.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "document.presentation",
      "fingerprint": "fef928e1ec2d3231ad55ee5050fd84c7bea51114da3312695643caaf633e54e5",
      "tests": [
        "document.presentation: every slide the user gave is in the deck",
        "document.presentation: a single point becomes a statement slide, not a dropped one",
        "document.presentation: no slides is refused"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "document.pdf",
      "fingerprint": "adf12ede68a45c769680ab25f7fced60eb06b055e48ecf5f7e685017d7788a09",
      "tests": [
        "document.pdf: builds a real PDF with the Arabic font embedded"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "document.pdf_edit",
      "fingerprint": "7a4a4af8ec7c0d8707146c2bc8323feee67800ca6588864cc8119c2e7aa087d9",
      "tests": [
        "document.pdf_edit: exists and only advertises what it can do",
        "document.pdf_edit: merging two one-page PDFs gives one file with two pages",
        "document.pdf_edit: rotating every page turns it 90 degrees and keeps the page count",
        "document.pdf_edit: metadata read reports the page count and never invents a title",
        "document.pdf_edit: the skill itself merges two files into one with two pages",
        "document.pdf_edit: the skill itself rotates the file it hands back",
        "document.pdf_edit: the skill refuses with its own codes, not with a crash"
      ],
      "files": [
        "tests/documents_pdf_edit.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "reading.link_summary",
      "fingerprint": "3f4cdcd5111493349a77a7ca5c4f50e2def9a9802e1d05f28df3e1aa66486e7f",
      "tests": [
        "reading.link_summary: a private address is refused before any fetch"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "reading.pdf_text",
      "fingerprint": "31b7655822b4ff436d9a1306152d9e7dadafcf221a9a32f66c6b67dd3f0bf5ec",
      "tests": [
        "reading.pdf_text: a private address is refused before any fetch"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "reading.ocr",
      "fingerprint": "4131f0981c194cffa8d7b07b3189a83bf0f44718dfbf5ccf1f4d98d484358e7a",
      "tests": [
        "reading.ocr: the picture goes to a model that can see it, as an image part",
        "reading.ocr: a pool with no vision model says so instead of guessing"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "reading.invoice_extract",
      "fingerprint": "72c6467d9dc6f3aaf6bf8f0803e9995847837627d4a15b7efbdc32602b62c82d",
      "tests": [
        "reading.invoice_extract: the vault key is used, and the five fields come back for an image and for a PDF",
        "reading.invoice_extract: without a key it refuses rather than reading figures off an image",
        "reading.invoice_extract: one vault entry holding the whole credential is read as it is",
        "reading.invoice_extract: a credential with no username refuses and says which part is missing",
        "reading.invoice_extract: a document with no figures comes back as a refusal, not as empty fields"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "cv.write",
      "fingerprint": "c42fd491ed92b830a04726e4e45a32f5fda5caede29443c170cecbfecca5b0e5",
      "tests": [
        "cv.write: writes the CV as a Word file and keeps the model's text in the turn",
        "cv.write: thin details are refused instead of padded out"
      ],
      "files": [
        "tests/cv.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "cv.match",
      "fingerprint": "8c9625581068221d48a88fe1db8a26c88a3d2313ad2a24e24d1e06c0640f8e54",
      "tests": [
        "cv.match: needs both texts, and answers in the turn with no file"
      ],
      "files": [
        "tests/cv.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "cv.tailor",
      "fingerprint": "4b65fb451531fa51f7fd28640dda29599913c7bcb413b77ed6daf3cef7987b75",
      "tests": [
        "cv.tailor: reorders the user's own CV into a file and lists what is missing"
      ],
      "files": [
        "tests/cv.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.summary",
      "fingerprint": "ade8edd241653c8a8e6ca3ae6a9f357e5267e1ba1e25a30ae7f172ab23231250",
      "tests": [
        "study.summary: summarises a real text and refuses a fragment"
      ],
      "files": [
        "tests/study.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.flashcards",
      "fingerprint": "ea93cee5339dd77bd88f08587cbedd2b915a47316ef711c49cd517122b75bbc1",
      "tests": [
        "study.flashcards: numbers the cards it parsed and refuses prose"
      ],
      "files": [
        "tests/study.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.quiz",
      "fingerprint": "97d456b0c5671b0d5462afc81489f399f37f7a205a10c9aa48599f9ae2e470b7",
      "tests": [
        "study.quiz: builds questions only from a long enough text"
      ],
      "files": [
        "tests/study.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.explain",
      "fingerprint": "1e715154573e0c657ba84632b82bee1d4f71d11584caf8b463cc25809bf06291",
      "tests": [
        "study.explain: explains an idea, and refuses an empty one"
      ],
      "files": [
        "tests/study.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.plan",
      "fingerprint": "5713edd4b8f06afbddbd359ea70be9bf0322da785094fc68523207ef42007627",
      "tests": [
        "study.plan: needs topics, and passes the days and hours it was given"
      ],
      "files": [
        "tests/study.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "study.exam_ready",
      "fingerprint": "c92e7ee9d3bb7c880dc73a2b417c2cc2a186aba9f8ed1bac6f9ef69f84abd7f0",
      "tests": [
        "study.exam_ready: no material is refused instead of answered from outside knowledge",
        "study.exam_ready: no syllabus is refused, so it covers exactly what is tested",
        "study.exam_ready: the per-topic shape and the no-outside-knowledge rule reach the model",
        "study.exam_ready: an MCQ exam is asked for the MCQ trick instead of a written answer"
      ],
      "files": [
        "tests/study_exam_ready.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "course.create",
      "fingerprint": "a28dbc26ff3462e642ce2f50d0e5ff456a572d04ad401f13a7915ca359d57099",
      "tests": [
        "course.create: stores the curriculum and the first lesson, and refuses a level it does not know",
        "course.create: refuses a new course once the shelf is full",
        "course.create: asks twice, then refuses a model that only writes prose",
        "course.create: the level wording people use maps to one level, and anything else is refused"
      ],
      "files": [
        "tests/courses.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "course.lesson",
      "fingerprint": "0db23099de4616d4c84bd2be9b74f9f25459230b817b8cd1034134c8f8280feb",
      "tests": [
        "course.lesson: continues the next unfinished lesson and keeps only the three real columns",
        "course.lesson: a person with no course is told to make one, not handed an empty lesson",
        "course.lesson: the vocabulary normaliser keeps only a sound written in Arabic letters"
      ],
      "files": [
        "tests/courses.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "course.progress",
      "fingerprint": "0b351803571d120df3f33bbc906be0c173b76950dc4e31b3a98f135e02a06643",
      "tests": [
        "course.progress: counts what is done and names the next lesson"
      ],
      "files": [
        "tests/courses.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "course.finish",
      "fingerprint": "63135f9eab68735d064575e6fcb16ccb1e5d0abe4e01fd991701858a5148bb13",
      "tests": [
        "course.finish: marks the current lesson done once and names the next"
      ],
      "files": [
        "tests/courses.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "research.deep_search",
      "fingerprint": "2197aa699359a373f53b8c319c165e518fccbe9ae981633621f9fb7af507f410",
      "tests": [
        "research.deep_search: an empty query is refused",
        "research.deep_search: without a search key it refuses and says no sources were invented",
        "research.deep_search: two pages that opened are the only links in the answer",
        "research.deep_search: a page that did not open is never cited, and one page is not enough",
        "research.deep_search: an answer that cites a source it did not read is refused",
        "research.deep_search: an answer that leans on one page is refused, not published as sourced",
        "research.deep_search: missing key, refused key and unreachable are three different sentences that name the service",
        "research.deep_search: through the dispatcher, a refused key is reported as refused, not as a missing key"
      ],
      "files": [
        "tests/research.test.ts",
        "tests/search_failure.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "voice.meeting_notes",
      "fingerprint": "31e8d4156384b89c24f2d8ec69ea41d4f0fa519e79c033d9b2f0cba9bab74512",
      "tests": [
        "voice.meeting_notes: turns a transcript into minutes, refuses a fragment"
      ],
      "files": [
        "tests/voice.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "voice.voice_summary",
      "fingerprint": "9ddbc1519ab580baf026fdb1f011b4cf9d732b690c171fdc15f83ffeec292b10",
      "tests": [
        "voice.voice_summary: summarises a real transcript, refuses a fragment"
      ],
      "files": [
        "tests/voice.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "voice.notes",
      "fingerprint": "65292fa75ad6c2157b34ca5007364b69637f1f6fa7f1e23c3a07f2f098eb3f06",
      "tests": [
        "voice.notes: lecture notes need a lecture-sized transcript"
      ],
      "files": [
        "tests/voice.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "voice.interview",
      "fingerprint": "38e5bcf2c6d82b939ee2f8b6c4d98ebe0061a187a18e9daeb7973401987f4372",
      "tests": [
        "voice.interview: needs the job, and carries the job and the answer into the turn"
      ],
      "files": [
        "tests/voice.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "design.image_prompt",
      "fingerprint": "9de87dc1f77ba1cae3bf4ae9a695423ee1fea548df285d0a5878c44db04752dd",
      "tests": [
        "design.image_prompt: turns a description into a prompt, refuses a one-word one"
      ],
      "files": [
        "tests/design.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "design.infographic",
      "fingerprint": "6dbd50c76b778ef9299d340d7ce8f5217cc3755439b0bfb5fa293e0bf2b9807a",
      "tests": [
        "design.infographic: the model is told how to choose a chart type",
        "design.infographic: the model is told the axis and sorting rules",
        "design.infographic: the skill hands the rules to the model and refuses an empty ask",
        "design.infographic: draws the user's own numbers into a real SVG",
        "design.infographic: refuses when the model returns no data to draw"
      ],
      "files": [
        "tests/design.test.ts",
        "tests/design_rules.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "design.logo_svg",
      "fingerprint": "c0589c203a2537b9ead0ce126d8f83ffd8ea109ec3e7d1fe6290f25652f0f1db",
      "tests": [
        "design.logo_svg: strips scripts, handlers and external references from the model's SVG",
        "design.logo_svg: refuses when the model returns no SVG at all"
      ],
      "files": [
        "tests/design.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "montage.plan",
      "fingerprint": "1ddc0313a567fb4c948130f327111652f19a1247a817ffdff4f59279b4300695",
      "tests": [
        "montage.plan: a caption that cannot be read in its shot is refused by name",
        "montage.plan: a caption with time to be read is accepted",
        "montage.plan: a plan that overruns its target length says so",
        "montage.plan: reports the real final duration of a plan it accepted",
        "montage.plan: refuses a plan over the engine's limits",
        "montage.plan: a clip with no duration is refused, not counted as zero"
      ],
      "files": [
        "tests/montage.test.ts",
        "tests/montage_lint.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "content.write_post",
      "fingerprint": "085cce487f061d30751712b4aca32fb454ea53028ea9fdc36b668c363b0ff8eb",
      "tests": [
        "content.write_post writes one post in the platform's shape and lists the blanks"
      ],
      "files": [
        "families/content.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "content.post_variants",
      "fingerprint": "eed060496e90e84170566709304d630e3980874eba30b2d6be2740a47b9a27b8",
      "tests": [
        "content.post_variants demands three different angles, not three rewordings"
      ],
      "files": [
        "families/content.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "content.hashtags",
      "fingerprint": "d2edbaf4beda4c1860164b4c515a3c464f1a42143f99b4785a3b3ee1f2bb64f9",
      "tests": [
        "content.hashtags mixes reach, bans filler, and explains the picks that carry the post"
      ],
      "files": [
        "families/content.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "content.image_brief",
      "fingerprint": "555061239d71609980ff49b9484659befe9a02df8c5da88b37c2887edf3b393d",
      "tests": [
        "content.image_brief carries every section a designer or an image model needs"
      ],
      "files": [
        "families/content.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "content.carousel_outline",
      "fingerprint": "c7b389c0de1edb60c35fd588189e61d4877a0783dae2cb129ffcb54ac9a82fa3",
      "tests": [
        "content.carousel_outline keeps one idea per slide and honours the slide count"
      ],
      "files": [
        "families/content.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.build_page",
      "fingerprint": "0335aaba42607917df31b71c70a418ce88eddb0502509053025086a29ba6fa46",
      "tests": [
        "site.build_page: a built page is stored clean, and the words say what was taken out",
        "site.build_page: a brief too thin to build from is refused before any model call",
        "site.build_page: a reply that is not a page is a refusal, and nothing is stored"
      ],
      "files": [
        "families/site_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.build_site",
      "fingerprint": "35dbe9d8a5617cb1f8041410c8ccb9a0f1fd8ed2c19bd2b13af5c9dccace7a68",
      "tests": [
        "site.build_site: a site is one file per page, and every page carries the same stylesheet",
        "site.build_site: one page failing is named, and the pages that worked are still stored",
        "site.build_site: a site where no page could be built is a refusal",
        "site.build_site: a plan that breaks the family's limits is refused, not trimmed"
      ],
      "files": [
        "families/site_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.search_repos",
      "fingerprint": "b6643b458a1be9bb7b3ba5897611e5b9ebfadad2cc5be387155804cc6d62eeec",
      "tests": [
        "github.search_repos sends the words and a bounded page through the named tool",
        "github.search_repos refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.read_file",
      "fingerprint": "3f609a47c6ff1c25895dc187fd0884189c6e3b7303905ee072ff9d2d8dc4b17c",
      "tests": [
        "github.read_file decodes the base64 GitHub answers with and returns the text",
        "github.read_file passes the branch it was asked for, and refuses a binary file"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_issues",
      "fingerprint": "7d99f04a8df4c35db0f3b0c21d51c0ff708dc0cb072aa6e1c1fff0ff6c23ef5a",
      "tests": [
        "github.list_issues drops pull requests, because GitHub returns them in the same list"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_pull_requests",
      "fingerprint": "3bd17a3b6a839f841f3a6941fc8dd0d20854a180e6342b9971a5357b9b1c2046",
      "tests": [
        "github.list_pull_requests asks for the state it was given"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.search_code",
      "fingerprint": "fd7216e30ec6445c4acebac937cadf4f09fb7755a28f2103bb8973395d1b86d5",
      "tests": [
        "github.search_code searches for the words he gave and keeps the file paths",
        "github.search_code refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_branches",
      "fingerprint": "c99b57867b06c311dc9f659e70d580a690e21b787aceceb8a7140a006f5abfb3",
      "tests": [
        "github.list_branches lists the branches and marks the protected ones",
        "github.list_branches refuses a repository name that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_releases",
      "fingerprint": "0d5087f9df4219ac3b99396b44f41a796338efb14a613719623b461e40af8114",
      "tests": [
        "github.list_releases lists the releases with their tags and draft state"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_workflow_runs",
      "fingerprint": "7bee486072a737ae74e5568cf22bd4ebe04df6767f44c9ce848d4c634f105d31",
      "tests": [
        "github.list_workflow_runs lists the runs and passes only a status GitHub accepts",
        "github.list_workflow_runs refuses a status GitHub would reject, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.pr_diff",
      "fingerprint": "eaa1d29ed47bd2866e6335c7dc102aee16f75472fc93e7d6828b02a95566243e",
      "tests": [
        "github.pr_diff reads the pull request first, then compares its base to its head",
        "github.pr_diff refuses rather than guessing when the pull request has no readable refs",
        "github.pr_diff caps a huge patch instead of pasting all of it"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.whoami",
      "fingerprint": "d46378a9ecdd821a278f7a1c55ed3dd8d1c3018c433f32f54990e684e76458f6",
      "tests": [
        "github.whoami names the account that is signed in, and needs no repository"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.get_issue",
      "fingerprint": "32401d59938ee68eb544bbadef1f3de16df692f8d188f8195c85819535a11933",
      "tests": [
        "github.get_issue reads one issue in full, with its labels and its state",
        "github.get_issue says when the number is a pull request, and points at the diff",
        "github.get_issue caps a huge issue body and says it was cut",
        "github.get_issue refuses a number that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.list_commits",
      "fingerprint": "c797232d9028f4ec78039735bbb25ecf9d73db0990f6592fa3bf3367a59e8491",
      "tests": [
        "github.list_commits asks for a page and filters by branch and file",
        "github.list_commits sends no filter he did not give, and reads the default branch"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.issue_comments",
      "fingerprint": "51bd25c7d62a51404a5123fd3cecbeb2caf9e28f80b349b334a860e7f692df69",
      "tests": [
        "github.issue_comments lists what people said, and says whose words they are",
        "github.issue_comments caps a long thread instead of pasting all of it",
        "github.issue_comments refuses without an issue number, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.open_issue",
      "fingerprint": "bd21d900f73dac4a7348a6733d1a6645f482517123af52b65addd2edfa3a42d3",
      "tests": [
        "github.open_issue creates the issue he described and assigns it to nobody",
        "github.open_issue refuses a title that is not there"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.comment",
      "fingerprint": "4bd8421f5a58ec2acc167e6d61073fd96103bef9dfcda59b0da024f75012a111",
      "tests": [
        "github.comment sends the issue number and the words, and nothing else",
        "github.comment refuses without an issue number"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.commit_file",
      "fingerprint": "06b7233a7306c35a3561eba6dd4d279ba0ae671fddae981f2596f2614dbfa5b9",
      "tests": [
        "github.commit_file refuses a commit with no branch named, and calls nothing",
        "github.commit_file refuses the repository's default branch after reading it, and writes nothing",
        "github.commit_file refuses when the default branch cannot be read, instead of guessing",
        "github.commit_file commits to the working branch and names it in the request"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.open_pull_request",
      "fingerprint": "562040686b33cd2f924ad3447efddf38d2fb5d1f1a46759d2d45cfe530d6ec3c",
      "tests": [
        "github.open_pull_request opens it between the two branches he named, and sends nothing else",
        "github.open_pull_request sends the draft flag only when he asked for a draft",
        "github.open_pull_request refuses a missing base, a missing head, the same branch twice, or no title, and calls nothing",
        "github.open_pull_request reads it back and never calls it done on branches he did not ask for"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.merge_pr",
      "fingerprint": "65a22dfc6ade5187c0a303463f6178e2dc04e8f5b2b3ec9983451b64a8c7fd42",
      "tests": [
        "github.merge_pr gives the pull request page and the exact command, and merges nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.create_release",
      "fingerprint": "95572aea4f7b3feea3c26bdf8c0d2eb981011376723897c383e1d26f4f540453",
      "tests": [
        "github.create_release: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.fork_repo",
      "fingerprint": "55e52b7a50fe8fe133d3bd764043f2def867cd89f51c331dc278ff6107fcec9a",
      "tests": [
        "github.fork_repo: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.delete_branch",
      "fingerprint": "257e230c7fd0276d530b7db62f343d8c834b90736dd180fae5ff16627fa64b1d",
      "tests": [
        "github.delete_branch warns that the commits do not come back"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.change_repo_settings",
      "fingerprint": "c88230ea7a249d221047f1df19cfbcacf056ff02b26fd5c98b95972a2bd51d84",
      "tests": [
        "github.change_repo_settings: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.manage_collaborators",
      "fingerprint": "c5575456733174c285597a9551d00ded7acffa8d875335657a440afcce8ad168",
      "tests": [
        "github.manage_collaborators: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "github.manage_secrets",
      "fingerprint": "8aa576f8b02f6cdebe14fc62e6f4cd4553197457f70aaef5b5703f0a04ce6851",
      "tests": [
        "github.manage_secrets never asks for the secret value and refuses a name that is not one"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.search",
      "fingerprint": "03c07cb6efae625b7a03fb64697030639d36a42c5c430497006f29b7f8a77a96",
      "tests": [
        "gmail.search: acts alone, for the signed-in user, with a capped result count",
        "gmail.search: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.read_thread",
      "fingerprint": "1e62536c2257dd4b7f92d540d3a893b5f27abb9dc2de97f8203f146a8f01d954",
      "tests": [
        "gmail.read_thread: reads one thread and labels the bodies as untrusted",
        "gmail.read_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.list_attachments",
      "fingerprint": "27361276a262d44484d7bf9e370cc965a9b94b65b5c815931286a7bcadf26811",
      "tests": [
        "gmail.list_attachments: lists names and ids, downloads nothing",
        "gmail.list_attachments: asks for the hydrated message and walks the MIME tree for the real ids",
        "gmail.list_attachments: says there are none only when the message itself came back readable",
        "gmail.list_attachments: still reads the flattened attachment list the metadata formats return",
        "gmail.list_attachments: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "gmail/shapes.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.download_attachment",
      "fingerprint": "4fbbe9852d2a2c198a8c3a451584c220003e85f0634a392e14d7cd5ea660574d",
      "tests": [
        "gmail.download_attachment: fetches one attachment and refuses a path in the file name",
        "gmail.download_attachment: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.create_draft",
      "fingerprint": "5316db8a28b8bd662a21f42ee717378db28212262e6ba2802a79220cf6542f57",
      "tests": [
        "gmail.create_draft: leaves a draft, never sends, and stops to ask the user",
        "gmail.create_draft: hands back the draft id the send skill needs",
        "gmail.create_draft: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "gmail/shapes.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.reply_in_thread",
      "fingerprint": "251372dba8c15af4149b1ee690c900ad079e612b71e95ef706e21fc2004c4a7b",
      "tests": [
        "gmail.reply_in_thread: drafts inside the thread and never sends",
        "gmail.reply_in_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.send_message",
      "fingerprint": "8b2a08464fc924cfde0846d37365a3110b45187ea0919a8103285a6a3e08b373",
      "tests": [
        "gmail.send_message: sends only a draft, only with a live approval bound to this request",
        "gmail.send_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.label_message",
      "fingerprint": "bd31fe837fc4a61b03ae14d97903bebeca9b2d0ca7164896b0da5a494a26f894",
      "tests": [
        "gmail.label_message: needs approval, then adds exactly the labels asked",
        "gmail.label_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.mark_read",
      "fingerprint": "8f909633efafbdd6aea1b2471d7a2a382040dda67c6d4f9d7cc24e452abba67b",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_read: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.mark_unread",
      "fingerprint": "01cdf332b9bd7f40e37711f5b31439478628063604cef2ecbd99aa4ab76b9f16",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.forward_as_draft",
      "fingerprint": "ef07a5c966a73070a2dbe8bb60cabc842092771708999747c9b3d6e239e8104d",
      "tests": [
        "gmail.forward_as_draft: builds the forward from the message's own headers and body",
        "gmail.forward_as_draft: reads an HTML-only message as text, not as markup",
        "gmail.forward_as_draft: drafts nothing when the message carries no readable text",
        "gmail.forward_as_draft: reads the message, saves a Fwd draft, never sends",
        "gmail.forward_as_draft: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/shapes.test.ts",
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.unread",
      "fingerprint": "babb01bd9d52742e2948710ff769fedfc4b91693713bb88825015cc61397dcf7",
      "tests": [
        "gmail.unread: lists unread inbox mail, acts alone, burns no approval",
        "gmail.unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.from_sender",
      "fingerprint": "ee431eba039c47fbbaf30dd930e0fd488af031ba8d9d3f53f29341718d143707",
      "tests": [
        "gmail.from_sender: builds a quoted from: filter and refuses operator smuggling",
        "gmail.from_sender: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.with_attachments",
      "fingerprint": "afa69c831936f46f6a1f193fd1c92d32eeea4c5adc5cb8de12e07726a2e9d057",
      "tests": [
        "gmail.with_attachments: only mail that has attachments, optionally from one sender and recent",
        "gmail.with_attachments: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.find",
      "fingerprint": "2c0e1ade844a4b820bd776d7c0e1926395ad4f9e593785f089114653c1d32e71",
      "tests": [
        "gmail.find: structured filters become one exact query; nothing to filter on is refused",
        "gmail.find: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.read_message",
      "fingerprint": "5c5e89a16cdf4f2c8611a7fc4e8377f2cef2766e8618de3abaf2157ba198cc71",
      "tests": [
        "gmail.read_message: reads one message in full and labels it untrusted",
        "gmail.read_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.list_labels",
      "fingerprint": "f7823fd65020b0d1271263592408506bf89b53e4f75989dc5761ac1b945e0981",
      "tests": [
        "gmail.list_labels: lists label names and ids, takes no input, never passes a user id",
        "gmail.list_labels: reads the id and the name however the list comes back",
        "gmail.list_labels: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "gmail/shapes.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.list_threads",
      "fingerprint": "61fddbab38888d56c166bd7bda31507a083d4ff3c0dfcb82ec5b51b2cf2a4d47",
      "tests": [
        "gmail.list_threads: lists conversations, bounded to the inbox unless filtered, no raw query",
        "gmail.list_threads: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.get_draft",
      "fingerprint": "29be87b332c83aff2b9892dcde4a081821c67b8badf8dfcc323152b033a7be45",
      "tests": [
        "gmail.get_draft: shows one draft in full so the user can see what a send would deliver",
        "gmail.get_draft: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.list_drafts",
      "fingerprint": "1f5c3e6b9955850a615da6bb9152ac0de21ac4a3efc6662afed33875186060aa",
      "tests": [
        "gmail.list_drafts: lists the user's own drafts, capped",
        "gmail.list_drafts: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.forward_and_delegate",
      "fingerprint": "a5e152d9133659225c9acf5b75c94161a70f4fb265813d7accc66c5537fb9930",
      "tests": [
        "gmail.forward_and_delegate: the spec's own run reaches its own tool",
        "gmail.forward_and_delegate: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/gmail_specs_drive.test.ts",
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "gmail.delete_permanently",
      "fingerprint": "3722766b38e67565cb6e373512f9f235ad8390e619131e04c0315f889ed95ca6",
      "tests": [
        "gmail.delete_permanently: the spec's own run reaches its own tool",
        "gmail.delete_permanently: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/gmail_specs_drive.test.ts",
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.list_events",
      "fingerprint": "0dc3d344078e35ad25290517040b30a6b2ba0137a6169c97edca0197fa5b7dbd",
      "tests": [
        "calendar.list_events asks his calendar for the window through the named tool"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.search_events",
      "fingerprint": "937ac7c58c7204c91aa399bfd3b3f5378c281bd1527fa9202b15e039227480d1",
      "tests": [
        "calendar.search_events sends the words as the tool query and keeps the window"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.availability",
      "fingerprint": "bd2b72878056e688b4ff961a528c10e7ee39b9d02365353fe6fdd67811aa99b7",
      "tests": [
        "calendar.availability turns the busy blocks into the free time in the window"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.propose_event",
      "fingerprint": "d418027ae1fd53489ec9e049158506ec2819d6f85183ec34dec09ddcbdbaae2b",
      "tests": [
        "calendar.propose_event proposes and never writes"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.create_event",
      "fingerprint": "9c662468e3fe230adfcc5d45b38bc87c6402ad7263df260fd68e711c2b60899d",
      "tests": [
        "calendar.create_event refuses guests the person never named, and sends nothing",
        "calendar.create_event creates the approved event without emailing anyone",
        "calendar.create_event invites the guests he named, and only when he approved them"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.update_event",
      "fingerprint": "a75a3573acf28b22ff3939310ab40beffe347b19e293ef317c8bd254dd3e9ad9",
      "tests": [
        "calendar.update_event replaces the whole event through the named tool",
        "calendar.update_event refuses to run without the event it is supposed to change"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.delete_event",
      "fingerprint": "7ed4e289a73b2729db2c2c453ee43bde6b5b2f4a487495a62c8e7b8d8dc06bab",
      "tests": [
        "calendar.delete_event deletes the named event without emailing guests"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.share_calendar",
      "fingerprint": "d692d88056af6f70b0c1506cf1c9071ea33238191f28fb3697bf3e5a4298a240",
      "tests": [
        "calendar.share_calendar: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.recurring_events",
      "fingerprint": "427fdc853ecf968c7e3decd24f9d2f30bdb5b9711ecf662bd947bec7ff52c8a0",
      "tests": [
        "calendar.recurring_events asks for the series itself, not one event per day"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.delete_calendar",
      "fingerprint": "9f83149859fe621152926a5ec638f8ff0a5d9204948c99a702d679544f9299fd",
      "tests": [
        "calendar.delete_calendar: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "calendar.free_busy",
      "fingerprint": "f1b7dfc21be121f25fb62739d79307f16543c017d4c0cd64918cfab79f8bba20",
      "tests": [
        "calendar.free_busy asks about every calendar he named, in one query",
        "calendar.free_busy refuses rather than quietly leaving a calendar out"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.search",
      "fingerprint": "6bc126472f001b4aa7a536ac7325673260fac23ed0c8a215832827d5d74307d6",
      "tests": [
        "drive.search asks his Drive for matching files only",
        "drive.search escapes a quote instead of sending a broken query"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.read_file",
      "fingerprint": "66a23b7d9469422cb2e0b53bccf646b05cc8ed3e4e09c4e0fbb84bff2f7648e5",
      "tests": [
        "drive.read_file exports a Google Doc as text",
        "drive.read_file refuses a binary file and points at the download skill"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.download",
      "fingerprint": "28b34f939351c32dcd751737a10b6fb065e55c0042a9cea95a6ffd6d456d2395",
      "tests": [
        "drive.download stores the bytes and returns a private link",
        "drive.download refuses in words when there is nowhere to store the file"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.share_file",
      "fingerprint": "b2053dbdb21643096a4f66a3e6866f3534f2eadb6feaa1b545d93374a365e149",
      "tests": [
        "drive.share_file: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.search_content",
      "fingerprint": "50cf95db642496d590e3c3125ac250b637703e0f9a8db8dc0eff69fafe8ec502",
      "tests": [
        "drive.search_content looks inside documents and never only at names"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.delete_file",
      "fingerprint": "294a134ae3e0fcbe8f2c7f71bcce365a39b8f772bf175edf2117856646c4795a",
      "tests": [
        "drive.delete_file: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.folder_tree",
      "fingerprint": "f7617223b2113af37cfdf2a714555526e2b748a8127be1c13232a8c9af289ab0",
      "tests": [
        "drive.folder_tree stops at four levels however deep the request is"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "drive.file_metadata",
      "fingerprint": "89a5253e81bac7e6eaaf5bd7a395e9e0a6380ebef19236de0c095e940b04a52e",
      "tests": [
        "drive.file_metadata reads a fixed field list and never the sharing permissions",
        "drive.file_metadata refuses without the file it is supposed to describe"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "vault.list",
      "fingerprint": "a35f07e81c693b285881c7449a6920f655f1cc362b31411e68cf3e4512755f77",
      "tests": [
        "vault.list: shows scope and usage, and hands the model no value",
        "vault.list: an empty vault says so, and still points at the safe way to add one",
        "vault.list: an unapplied migration is named as that, not reported as an empty vault",
        "vault.list and vault.request_secret: the planner reaches them the way the loop calls them",
        "vault.list: no skill in the family takes a stored value as input",
        "vault.list: the schema the planner sees is the module's own, and has not drifted"
      ],
      "files": [
        "tests/vault.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "vault.request_secret",
      "fingerprint": "648339e5411fd2a2d450b2e635f1d11a7bad115c6e72383b626decb80271b6c5",
      "tests": [
        "vault.request_secret: mints a one-use link and hands over the url",
        "vault.request_secret: a bad ceiling or lifetime is refused before any link is minted",
        "vault.list and vault.request_secret: the planner reaches them the way the loop calls them",
        "vault.request_secret: a request that needs a secret goes down the link path, not a request to type it"
      ],
      "files": [
        "tests/vault.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "vault.request_permission",
      "fingerprint": "d829ed6976bf3badb5527584a654638728b059b48b7fa281a69892f1f98f4b20",
      "tests": [
        "vault.request_permission: asks, and leaves the answer to the user"
      ],
      "files": [
        "tests/vault.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "media.image_generate",
      "fingerprint": "61422039045a7a056d807a52e3e30081fe32e5a189d8ca0ae16075259d1ab96b",
      "tests": [
        "media.image_generate: returns a real image file and records it in the library",
        "media.image_generate: an account with no key of its own spends the platform key",
        "media.image_generate: refuses a one-word prompt without calling the provider",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "media.image_edit",
      "fingerprint": "2b5615f8f3628f7f808a382a71598fdfd71821998f4d5a9c4cbbaf051984e4de",
      "tests": [
        "media.image_edit: returns a changed copy and leaves the original untouched",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "media.text_to_speech",
      "fingerprint": "ac2d7d3ba1f4f41f17c726f7194a050b2e3c6e59dfb2744068244ea8de80e404",
      "tests": [
        "media.text_to_speech: returns audio that runs longer than zero seconds",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "media.transcribe",
      "fingerprint": "b71c0157ff08fe5ecf00408b163547759406a1c61b66be379595e225848e5404",
      "tests": [
        "media.transcribe: returns the Arabic words it heard, not the name of a language",
        "media.transcribe: refuses an answer that is only the name of a language",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "task.create",
      "fingerprint": "b9de75725f8beef1eebc7f2ac3c611dcc70127ce7de827a66e8434f6591742b5",
      "tests": [
        "task.create: a daily task without a time is refused instead of never running",
        "task.create: a weekly task needs a day it can come back on",
        "task.create: writes the owner, the cadence and the time it was given",
        "task.create: an hourly task keeps its interval and drops the daily fields",
        "task.create: every task skill is registered, acts in the turn and asks for no approval"
      ],
      "files": [
        "tests/tasks.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "task.list",
      "fingerprint": "4c6c1cf8866abe8d93a793afaae76aaeeed46d3ed703295b989b8a349767cdc1",
      "tests": [
        "task.list: an empty account is told plainly, not shown an empty table",
        "task.list: every task carries its state, its schedule and the next time it comes back",
        "task.list: the schedule is read back in the same words the site shows"
      ],
      "files": [
        "tests/tasks.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "task.set_state",
      "fingerprint": "1ea000afb3f8a2baee99ae0def29499c191ee054353d813fa233702f8ab7ef94",
      "tests": [
        "task.set_state: a task is found by the name the person used",
        "task.set_state: two tasks with the same word are never guessed between"
      ],
      "files": [
        "tests/tasks.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "task.run_now",
      "fingerprint": "10c129a8005d80e685205e6da9ba78c6e6ebed7186390a424455a2be94991e6b",
      "tests": [
        "task.run_now: a busy account is told to wait, not told it started",
        "task.run_now: a started run promises the report, not the result",
        "task.run_now: a reference that matches nothing is not found, and one that matches one is that task"
      ],
      "files": [
        "tests/tasks.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mail.watch",
      "fingerprint": "572875c400ad393766dcb5949ded47f6b5997be0ffaab551a78133c3b1cfe46e",
      "tests": [
        "mail.watch: a rule with nothing to watch is refused instead of watching everything",
        "mail.watch: an unknown kind or action is refused in the person's words",
        "mail.watch: a stated rule is written for the owner with its cadence, and promises reading only",
        "mail.watch: a cadence under five minutes is raised, not silently honoured",
        "mail.watch: every mail skill is registered, reads, and asks for no approval"
      ],
      "files": [
        "tests/mail.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mail.rules",
      "fingerprint": "1a606591fdc676d73c6546442b2b1aca9197ca3c24c2970727c4e9de0d1d3bf0",
      "tests": [
        "mail.rules: an empty list is told plainly",
        "mail.rules: each rule carries its state, what it watches and its last failure",
        "mail.rules: the rule is read back in the person's words"
      ],
      "files": [
        "tests/mail.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mail.watch_state",
      "fingerprint": "cd9bc1f087663ea9b5528da9c780408559f14ebe9b8c401645fcc3951ccbb77b",
      "tests": [
        "mail.watch_state: a rule is found by name and switched off without being deleted",
        "mail.watch_state: two rules with the same word are never guessed between",
        "mail.watch_state: a reference that matches nothing is not found"
      ],
      "files": [
        "tests/mail.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "device.list",
      "fingerprint": "242f997f74fa3e3e6b99fea54cb697853d8c1ca69ba0a0b02ab4510dd8430a9e",
      "tests": [
        "device.list: no machine is a sentence with the way to connect one",
        "device.list: every machine is named with its state",
        "device.list: a machine that has not spoken for a minute is not online",
        "device.list: a single machine needs no name, and a name that matches nothing says so",
        "device.list: the family is offered to the planner"
      ],
      "files": [
        "tests/device.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "device.read_file",
      "fingerprint": "8971295b27348f4b1228e6992ed4769e92451cf0f4243c3db47a669a26351c03",
      "tests": [
        "device.read_file: the machine's own answer comes back",
        "device.read_file: two machines are never guessed between",
        "device.read_file: naming the machine picks it",
        "device.read_file: a refusal from the machine reaches the person as words"
      ],
      "files": [
        "tests/device.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "device.info",
      "fingerprint": "e56f2b13e4c2595e5dc79b4889171a789580e6f05d74a65a14a65f3bdb1e1b21",
      "tests": [
        "device.info: asks the machine about itself"
      ],
      "files": [
        "tests/device.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "goals.list",
      "fingerprint": "a7d3cdabcc2e206dcbd14ac796350316b587934bdd731f991da8d0bc7ac9536a",
      "tests": [
        "goals.list: says where he is, what his streak is, and that today is still open",
        "goals.list: an account with no goals is offered one, and nothing is invented",
        "goals.list: an unapplied migration is named as that, not reported as an empty list",
        "goals.list: the planner is offered all six, and none of them stops for approval",
        "goals.list: the prompt carries the same numbers, and the goal text stays reference material"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "goals.create",
      "fingerprint": "93d5a79b6e0ffd421fc9ad41a9887bf2dc9f217a7c228c86ef3e1a92b4d4164b",
      "tests": [
        "goals.create: saves the goal he described and answers with the row it saved",
        "goals.create: a goal with no title is refused before anything is written"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "goals.update",
      "fingerprint": "11d3477055208e194d0e81b600d9fb6e1943757f549775af6c621a9522210b00",
      "tests": [
        "goals.update: moves the number on the goal he named in his own words",
        "goals.update: a name that fits two goals asks which one instead of picking one"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "goals.checkin",
      "fingerprint": "aa726b04ada701caa660f38024cf02d36196ac76e450701d371b8fa134576c60",
      "tests": [
        "goals.checkin: records today once and reports the streak the row came back with",
        "goals.checkin: a second check-in the same day updates that day and says so"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "persona.get",
      "fingerprint": "b56d0eebde775a89a3e3bb8778fce04f4cee0bb0e93e3beb0278c9496a4e40d2",
      "tests": [
        "persona.get: says plainly that the agent has no name of its own yet"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "persona.set",
      "fingerprint": "0881698b4e03fb7037be79e213fd9911bdbfa2c48792ae5dd9496cc8443760ed",
      "tests": [
        "persona.set: stores the name he chose and says it follows the account",
        "persona.set: an empty request changes nothing and asks for what it needs"
      ],
      "files": [
        "tests/goals.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.mena_localization",
      "fingerprint": "22fef703d6a5d2b45feb3508dc056e131fa433bc211198c6cf3d03ddbd236af2",
      "tests": [
        "site.mena_localization: RTL, plurals, numerals and the no-invention rule"
      ],
      "files": [
        "tests/batch_a_arabic_and_copy.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "design.ux_copy",
      "fingerprint": "d6a625e90958ad5b555e4fd036fc65d8d07feff35b923f80804f610f928ba8f3",
      "tests": [
        "design.ux_copy: the error and CTA patterns reach the model"
      ],
      "files": [
        "tests/batch_a_arabic_and_copy.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.accessibility_review",
      "fingerprint": "d4fe4754283b40ad337b8012f6df878ff9a76225b4254b9f152824fd6a89d342",
      "tests": [
        "site.accessibility_review: is registered and hands its rules to the model",
        "site.accessibility_review: WCAG 2.1 AA checks reach the model"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.animation_timeline",
      "fingerprint": "f467f104be7bd4ee3193666d98a8eb98b49440cfc8660c76be36a4a0305c25fc",
      "tests": [
        "site.animation_timeline: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.animation_performance",
      "fingerprint": "5ea6a7404aaa443b71f926babbfdb1f8ab7a3c9cc8ed9a70652744fb407c9328",
      "tests": [
        "site.animation_performance: is registered and hands its rules to the model",
        "site.animation_performance: the frame budget rules reach the model"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.animate",
      "fingerprint": "43969c4492aa31a6ec6c87121c17202a02518099993b25ca4b074f8bd47e49e1",
      "tests": [
        "site.animate: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.remove_animations",
      "fingerprint": "08924189e308fa74d5b7b6ada828c91ff9611fa0f22223072210375cd2ed3146",
      "tests": [
        "site.remove_animations: is registered and hands its rules to the model",
        "site.remove_animations: it removes rather than replaces"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "site.animation_principles",
      "fingerprint": "ad8b25dd2a6cd850f26352303f8e66d02e171089fb84ca21b513734c7f54169c",
      "tests": [
        "site.animation_principles: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_b_site_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.write_spec",
      "fingerprint": "ea7a3c2d0c229b85bf4a1f0f8779333266b264863b53e582f2941894f28020de",
      "tests": [
        "product.write_spec: is registered and hands its rules to the model",
        "product.write_spec: batch C prompts are distinct, not one prompt under fifteen names"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.sprint_plan",
      "fingerprint": "aa7d0809967c6b7d1b6e984982ab16fd0a3d8bf952a05549238a50cf1f1bfd75",
      "tests": [
        "product.sprint_plan: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.stakeholder_update",
      "fingerprint": "30c0b3214d4724f4906f6eec604eab05de09a58f71d3dbf82718e56eb9595175",
      "tests": [
        "product.stakeholder_update: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.brand_review",
      "fingerprint": "ef154ea2e5a5874dd613edfb76fad336ce6020863d545711a7437c77d36f5403",
      "tests": [
        "product.brand_review: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.summarize_meeting",
      "fingerprint": "6af1b464eefba07addb31a870ea0a6ab158001e0b956f450a25503f7dec2acf9",
      "tests": [
        "product.summarize_meeting: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.roadmap",
      "fingerprint": "2e56e14c2267a82c00b003bc25895688a258cc6668c7e8cd98b5128a61df8458",
      "tests": [
        "product.roadmap: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.metrics_review",
      "fingerprint": "405e74ab5c8085e3342187e71be310836908f721600bf9ee1f1de0b36a04b19e",
      "tests": [
        "product.metrics_review: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.brainstorming",
      "fingerprint": "611650ede78db4e6e4ff994f900a0230c3477f60063cb501c485f0d7103db692",
      "tests": [
        "product.brainstorming: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.competitive_brief",
      "fingerprint": "6e04d1ddb913955cf076fe68637b541862fcfec87b0e55176497df7b9a7b077b",
      "tests": [
        "product.competitive_brief: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.seo_audit",
      "fingerprint": "00718f4ea1528e423fcc4f68aae643579cb087d6a32a536b621c5392297b405d",
      "tests": [
        "product.seo_audit: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.capacity_plan",
      "fingerprint": "34b5b05b3c568ae8a27aabf28b9c110696b7c1d2363c4b1a5aa63e88e9be5d6c",
      "tests": [
        "product.capacity_plan: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.process_doc",
      "fingerprint": "fc51e95e9a0cdd743682f5ae9e2393fd5d1d9eff621fa127bf9f5d8a238656b3",
      "tests": [
        "product.process_doc: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.task_management",
      "fingerprint": "69616ae3000a21fa594178561a90da53b3b8aa0f8a5d10d1c3fb62848925c8b0",
      "tests": [
        "product.task_management: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.knowledge_synthesis",
      "fingerprint": "4239b61e539f772bb5413c1a94067c2478309949dbfb9394d4797213f054c0c3",
      "tests": [
        "product.knowledge_synthesis: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.executive_summary",
      "fingerprint": "0a34d777dd510982077bd7b44d69d955701158900b884dcba4ce7cea9390274f",
      "tests": [
        "product.executive_summary: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mobile.rn_performance",
      "fingerprint": "f71e1a6aec1d4e8cc6e9c8cec7e2c3d6c8fd8cc15f94521eb718e2e301793852",
      "tests": [
        "mobile.rn_performance: is registered and hands its rules to the model",
        "mobile.rn_performance: the four mobile prompts are distinct"
      ],
      "files": [
        "tests/batch_d_mobile.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mobile.expo_router",
      "fingerprint": "663c93167ae21a7e1498b8efabba02719ebf46d6a89243a4559f8fceaa292759",
      "tests": [
        "mobile.expo_router: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_d_mobile.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mobile.rn_testing",
      "fingerprint": "25f9dc0b8b3ad109e7e239542de2ad8b961e0447065b3cdd406cad0882e90644",
      "tests": [
        "mobile.rn_testing: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_d_mobile.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "mobile.expo_data",
      "fingerprint": "dc340e759f48269aa4a8790d2961a558042c1ec425d64987e1fbbc5a5d32b2e3",
      "tests": [
        "mobile.expo_data: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_d_mobile.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "code.review",
      "fingerprint": "508ac5458696a0f374affe21389c86a90e28dca7c4d55c715773a88e23a96d16",
      "tests": [
        "code.review: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_e_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "work.plan",
      "fingerprint": "87f5925444c2d72671086fd22a545d13affffca3855c2e6e52623b7aca5ca08d",
      "tests": [
        "work.plan: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_e_craft.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "meet.agenda",
      "fingerprint": "223eec990e7dc8904b266ee0aabe9a4a7f9f456636042a952af596048f4f5a6b",
      "tests": [
        "meet.agenda: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_f_ops.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "product.feature_requests",
      "fingerprint": "755f9bf669851bc51ca04251166e5b93486c856510a63de3ffdd9b7c93acebd4",
      "tests": [
        "product.feature_requests: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_f_ops.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "ops.change_request",
      "fingerprint": "b9d259f272504d9516224cc7f5e49557109cd8700d44aa2963bb1cc85df7b3da",
      "tests": [
        "ops.change_request: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_f_ops.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "docs.wiki_changelog",
      "fingerprint": "7daff7a6a9ecf491c103be9d1376be9870e35bf15fb7f4b9a41a71e0fd059634",
      "tests": [
        "docs.wiki_changelog: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_f_ops.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "deck.persuasive",
      "fingerprint": "f236baa9067de0784c7c5679b853e59f93e1b5b2ffca13c3273a81f8929e2621",
      "tests": [
        "deck.persuasive: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_g_deck_teach.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "teach.lesson_audit",
      "fingerprint": "46fc1d3362fab67506a78ccfc068bbadbc63acefe3715983715d8206fbbe0e7b",
      "tests": [
        "teach.lesson_audit: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_g_deck_teach.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "writing.dialect",
      "fingerprint": "c89db4d94882087d361aaa722becee280e95d5b159ec52c5f24d53eba196d562",
      "tests": [
        "writing.dialect: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_h_dialect_brief.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    },
    {
      "id": "meet.brief",
      "fingerprint": "20e531b1a1e40bfc515091effd70da5dc7c02177fd378d727a16b9304422e3b2",
      "tests": [
        "meet.brief: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_h_dialect_brief.test.ts"
      ],
      "at": "2026-12-13T10:38:42.434Z"
    }
  ],
  "refused": []
};
