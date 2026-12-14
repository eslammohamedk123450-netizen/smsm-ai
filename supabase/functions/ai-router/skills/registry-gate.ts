// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-14T13:08:57.250Z",
  "runMs": 16880,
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "document.word",
      "fingerprint": "019caf7ea7a88e39c75b8d87dab34ac460120fb472663b0bf9079c48e47a9b87",
      "tests": [
        "document.word: US Letter reaches the page size",
        "document.word: landscape turns the page and says so",
        "document.word: a table of contents is a real field Word can fill",
        "document.word: builds a real docx and returns one link",
        "document.word: empty content is refused, not built",
        "document.word: a plain-text request builds a real .txt with his lines",
        "document.word: markdown and a missing title both work, empty text is still refused"
      ],
      "files": [
        "tests/documents.test.ts",
        "tests/documents_word.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "document.excel",
      "fingerprint": "0471bad4c89731716ef15640181a4ecae33788e5a76cee357d38ca9c847de2a4",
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "document.presentation",
      "fingerprint": "98b8a92a37b31db7397d9cc26e78a7fdfae04d6633ccb48ba8dcbd75d11f501d",
      "tests": [
        "document.presentation: every slide the user gave is in the deck",
        "document.presentation: a single point becomes a statement slide, not a dropped one",
        "document.presentation: no slides is refused"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "document.pdf",
      "fingerprint": "cc1d202e05add0d00ca641d7b55d760741acf2a6d9a44f1462dbe0d87be981d1",
      "tests": [
        "document.pdf: builds a real PDF with the Arabic font embedded"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "learning.add_material",
      "fingerprint": "0872d9e75787467982e91622b0b121d0bd93abc1e91393a8189bc97055fb0aaf",
      "tests": [
        "learning.add_material: keeps the lessons he sent and asks the first question from them",
        "learning.add_material: refuses a paragraph, and says what it needs instead",
        "learning.add_material: with no model it keeps the material and says so instead of inventing questions",
        "learning.add_material: a passage that is not in the lesson is not grounded, so its question is dropped",
        "learning.add_material: lessons split at the headings he wrote, and into paragraphs when he wrote none"
      ],
      "files": [
        "tests/learning.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "learning.ask",
      "fingerprint": "096dac5ec994aeddee3e87e0272ae89a597c581e8b44bade4c2200ae863bc383",
      "tests": [
        "learning.ask: he comes back and she asks the question he left open, not the first one",
        "learning.ask: a finished material is closed, not re-opened at question one"
      ],
      "files": [
        "tests/learning.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "learning.answer",
      "fingerprint": "562b1ad5f123543ddd5425d4e548f3c52afcca4da26342244f0ba1a50fb060b0",
      "tests": [
        "learning.answer: «برافو» for the right answer, and the next question in the same reply",
        "learning.answer: a wrong answer gets the right one, still moves on, and is remembered",
        "learning.answer: no material at all is a sentence, never a made-up question",
        "learning.answer: «٢٠» and «20» are the same answer, and 100 is never 10"
      ],
      "files": [
        "tests/learning.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "learning.progress",
      "fingerprint": "9aff1e17afdf8871010c091eb46ecc9c20d22e97b4b9769d038726bb6f4a6372",
      "tests": [
        "learning.progress: counts what he solved and what is left, and names the lesson he stopped at"
      ],
      "files": [
        "tests/learning.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "research.deep_search",
      "fingerprint": "0fd05bbca402d58b5e0138a36f286c531d99e8898be69c2113d06e6c476137b0",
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.connection_scope",
      "fingerprint": "0211855e9fe1337b341924dcb958c47c3a5cd31dabaea7c7e44676dc817d0259",
      "tests": [
        "github.connection_scope: the answer names the one repository the app was given, from GitHub",
        "github.connection_scope: an app installed with no repository ticked says so, and is not called broken",
        "github.connection_scope: several repositories are listed one per line",
        "github.connection_scope: no connection, no installation, and a refused token are three different sentences"
      ],
      "files": [
        "families/github_scope_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.my_repos",
      "fingerprint": "33a95159c11da8d678c4b43a9676ebd1fbe3d0fa333f58c6e3e17cd45ae0ce03",
      "tests": [
        "github.my_repos: his own repositories, newest first by GitHub's own timestamps",
        "github.my_repos: a repository whose date cannot be read is still listed, without an invented date",
        "github.my_repos: installed with nothing ticked is an answer, not a broken connection"
      ],
      "files": [
        "families/github_scope_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.search_repos",
      "fingerprint": "9545875ddc34718168d0d7fa10d583b6a62a0b2bdbb0cea1d2a02fed1d37dbeb",
      "tests": [
        "github.search_repos: a search result is marked as covered or not, and never as access on its own",
        "github.search_repos sends the words and a bounded page through the named tool",
        "github.search_repos refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_access_truth_test.ts",
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.read_file",
      "fingerprint": "950205fff23d74bc799f370376d4790671f177075ac6c6670584b504ea237e51",
      "tests": [
        "github.read_file: a repo outside the installation says so, and names what is covered",
        "github.read_file: a refused read is reported as a refusal, not as a permission level",
        "github.read_file: the account comes from the connection, so nobody is asked for it",
        "github.read_file: a repository left out resolves to the one repository the installation covers",
        "github.read_file decodes the base64 GitHub answers with and returns the text",
        "github.read_file passes the branch it was asked for, and refuses a binary file",
        "github.read_file asks the planner for a path and nothing it cannot know",
        "github.read_file takes the owner from the connection when the planner leaves it out"
      ],
      "files": [
        "families/github_access_truth_test.ts",
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_issues",
      "fingerprint": "c8a274c0d55e088238ad946b04916cbd97e8b1280a89e809fa525526dbe6a3ae",
      "tests": [
        "github.list_issues drops pull requests, because GitHub returns them in the same list"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_pull_requests",
      "fingerprint": "9a85f1ccce17cf72682d694122bd19b18a3eb674d94e47b6c588c67a3bc3cbe8",
      "tests": [
        "github.list_pull_requests asks for the state it was given"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.search_code",
      "fingerprint": "3441f39150c81cbc18b96b0be9ba4880e6e103885f67b549dade323ea72906c8",
      "tests": [
        "github.search_code searches for the words he gave and keeps the file paths",
        "github.search_code refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_branches",
      "fingerprint": "40bec6cc128e4fa6954d34ac8ead8158a0e0482518df41c270e1edc91572de42",
      "tests": [
        "github.list_branches lists the branches and marks the protected ones",
        "github.list_branches refuses a repository name that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_releases",
      "fingerprint": "88025685272391c67360796a56f988e8a05f5bcc9a1f6f027edbc36884bd9690",
      "tests": [
        "github.list_releases lists the releases with their tags and draft state"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_workflow_runs",
      "fingerprint": "e6fa09a6459b39b2710cc921f69ded4a4920d7a5ec5501cfa3ab8f55a6b47544",
      "tests": [
        "github.list_workflow_runs lists the runs and passes only a status GitHub accepts",
        "github.list_workflow_runs refuses a status GitHub would reject, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.pr_diff",
      "fingerprint": "a7606c40da4e7ec64eb117e411f41b346881753e88f76bfbb0d96a17fb48004b",
      "tests": [
        "github.pr_diff reads the pull request first, then compares its base to its head",
        "github.pr_diff refuses rather than guessing when the pull request has no readable refs",
        "github.pr_diff caps a huge patch instead of pasting all of it"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.whoami",
      "fingerprint": "1bf58aecf7ef510ecaf4a46f5cf5368cf4ff8a86dd10b7224a1103d87fb22060",
      "tests": [
        "github.whoami names the account that is signed in, and needs no repository"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.get_issue",
      "fingerprint": "26770b6b6467a128623bc316ef3b5dbe7bb2118f88953491262d076e7de3f4f8",
      "tests": [
        "github.get_issue reads one issue in full, with its labels and its state",
        "github.get_issue says when the number is a pull request, and points at the diff",
        "github.get_issue caps a huge issue body and says it was cut",
        "github.get_issue refuses a number that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.list_commits",
      "fingerprint": "aa177d152b53ce27677aa621adbe4817e1a6f05691ea54d4ed0ffa6188840312",
      "tests": [
        "github.list_commits asks for a page and filters by branch and file",
        "github.list_commits sends no filter he did not give, and reads the default branch"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.issue_comments",
      "fingerprint": "a082b95e29f452ce3bec3dd679866fb5092d18646697ff83c8604d9f5bb8811e",
      "tests": [
        "github.issue_comments lists what people said, and says whose words they are",
        "github.issue_comments caps a long thread instead of pasting all of it",
        "github.issue_comments refuses without an issue number, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.open_issue",
      "fingerprint": "4e4e6e6860e189f851fbef6929015137d9c4edb9bc5b074734a9d077e19d33bd",
      "tests": [
        "github.open_issue creates the issue he described and assigns it to nobody",
        "github.open_issue refuses a title that is not there"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.comment",
      "fingerprint": "0152f758c77404c3ca75fdfeb9b638fa04f7d3e60ca15d30c570442ab647650e",
      "tests": [
        "github.comment sends the issue number and the words, and nothing else",
        "github.comment refuses without an issue number"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.commit_file",
      "fingerprint": "59868606db3d4d6db1ed0785ef4ccefdaf11b831409ae1eaa27f630c0ff311aa",
      "tests": [
        "github.commit_file refuses a commit with no branch named, and calls nothing",
        "github.commit_file refuses the repository's default branch after reading it, and writes nothing",
        "github.commit_file refuses when the default branch cannot be read, instead of guessing",
        "github.commit_file commits to the working branch and names it in the request"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.open_pull_request",
      "fingerprint": "b2864e567909f044044cfc97bb7d0b0e331f43da7e77ccf32f8758f8d70a50a0",
      "tests": [
        "github.open_pull_request opens it between the two branches he named, and sends nothing else",
        "github.open_pull_request sends the draft flag only when he asked for a draft",
        "github.open_pull_request refuses a missing base, a missing head, the same branch twice, or no title, and calls nothing",
        "github.open_pull_request reads it back and never calls it done on branches he did not ask for"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.merge_pr",
      "fingerprint": "3de7ffb422090db3e185fb927817b491f151b129c9598d843d711752c5d2b404",
      "tests": [
        "github.merge_pr gives the pull request page and the exact command, and merges nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.create_release",
      "fingerprint": "b97d7d81ad15d9f1b6d8caa3d9e824c9b58d692c94d94403ec2f8928864a1169",
      "tests": [
        "github.create_release: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.fork_repo",
      "fingerprint": "4bcb3ca260411dea98ea88bf54f5fab7a226444977d3facb3f5728600161992a",
      "tests": [
        "github.fork_repo: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.delete_branch",
      "fingerprint": "97045786b81490b0b3050577b5a588741113821dea056f1e96f6571efb81a8eb",
      "tests": [
        "github.delete_branch warns that the commits do not come back"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.change_repo_settings",
      "fingerprint": "d352bebfae25a1200edaf364e8e33753273d2e0fe5396e0b3ca1f6a4a8b0771d",
      "tests": [
        "github.change_repo_settings: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.manage_collaborators",
      "fingerprint": "808eec1cdc299d439b98ef9bf3ea6dafb2c0a977e9e15fe0dbd3c5e4b8c0d22e",
      "tests": [
        "github.manage_collaborators: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "github.manage_secrets",
      "fingerprint": "4f31e4d81168509727aa9db91633080b73602ad25ed4d017067170be54cdf36c",
      "tests": [
        "github.manage_secrets never asks for the secret value and refuses a name that is not one"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "cloudflare.token_status",
      "fingerprint": "10fdd616874fd2de197bf6c4ddd86b22b008f6f75ce9234a2d83ce9446b4f8db",
      "tests": [
        "cloudflare.token_status: the vault token is verified with Cloudflare, and the token stays out of the answer",
        "cloudflare.token_status: no token in the vault is a sentence, and nothing is asked of Cloudflare"
      ],
      "files": [
        "families/cloudflare_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "cloudflare.list_zones",
      "fingerprint": "5e5624c85d2614c38a654b80b25f09fd21f35f583cbd4f2db15cf90d6dbc5dc8",
      "tests": [
        "cloudflare.list_zones: zones are read with the vault token, and the token never appears in the answer",
        "cloudflare.list_zones: no token in the vault is a sentence, not an empty list",
        "cloudflare.list_zones: a refused token is reported as refused and never retried"
      ],
      "files": [
        "families/cloudflare_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "cloudflare.dns_records",
      "fingerprint": "933b84b188194925b31dc49eaedf4952ed6b82ac7cbb660b835feb1f869ae5f8",
      "tests": [
        "cloudflare.dns_records: dns records are read for the zone the person named",
        "cloudflare.dns_records: an unknown zone is named as unknown, not as an empty list of records"
      ],
      "files": [
        "families/cloudflare_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "supabase.list_projects",
      "fingerprint": "27ec94c840323303d657e74cc8a8924b8ebbb4e8c09f8efb9246a9f996aa29f9",
      "tests": [
        "supabase.list_projects: projects are read with the approved grant, and the token stays out of the answer",
        "supabase.list_projects: no connection is a sentence, and nothing is asked of Supabase",
        "supabase.list_projects: an expired grant is refreshed once and the request runs on the new token",
        "supabase.list_projects: a refused token, a rate limit and a server error are three sentences",
        "supabase.list_projects: an empty account is an answer, not a broken connection"
      ],
      "files": [
        "families/supabase_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "supabase.list_organizations",
      "fingerprint": "8fd530ba65f6fa6a86ebf7df98e402f71ee8903f7dd1efdee283e34de947e3e3",
      "tests": [
        "supabase.list_organizations: organizations are listed by name and slug"
      ],
      "files": [
        "families/supabase_test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.search",
      "fingerprint": "96a28c640d8554f5793ee7913e5065fad6a19f03a8631c27c8abf8cd5e29602c",
      "tests": [
        "gmail.search: acts alone, for the signed-in user, with a capped result count",
        "gmail.search: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.read_thread",
      "fingerprint": "0a9e47628979fe01be6df85ef380be0e3326471129bbbe8a6aea136397900aa8",
      "tests": [
        "gmail.read_thread: reads one thread and labels the bodies as untrusted",
        "gmail.read_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.list_attachments",
      "fingerprint": "4ea666c08ee89ea7137032906bbf8e5450b58f2b5dfe4a451b638c9e04b6dac3",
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.download_attachment",
      "fingerprint": "8d3d849a766b5170ac8cd6d5d4340e8e09e7109269a8fa8fa339e3c7112a1e32",
      "tests": [
        "gmail.download_attachment: fetches one attachment and refuses a path in the file name",
        "gmail.download_attachment: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.create_draft",
      "fingerprint": "9750360cadf5069ee846fdbef972c4281d33ff5b0a6c54960489ca2a89f3bc38",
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.reply_in_thread",
      "fingerprint": "3864fe74a3b64d47485c7b31eb0482f5234c14dfadabdd58f9d107a4890e714d",
      "tests": [
        "gmail.reply_in_thread: drafts inside the thread and never sends",
        "gmail.reply_in_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.send_message",
      "fingerprint": "050fd2af2fb263aeffd23e83ec721a7541073b02b337970b1ae0e500beb56e5e",
      "tests": [
        "gmail.send_message: sends only a draft, only with a live approval bound to this request",
        "gmail.send_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.label_message",
      "fingerprint": "c93c7072c50be95d399fc814911043e0b8f0a41101fe783e324a567688e3a3e6",
      "tests": [
        "gmail.label_message: needs approval, then adds exactly the labels asked",
        "gmail.label_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.mark_read",
      "fingerprint": "0e1d8b8b6de857de6e76b4aabf1df7078b2f5fb7e150b3eb99ab63b2305e07ab",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_read: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.mark_unread",
      "fingerprint": "2b653d192374e5bfe267586a61b26093798fbd39583c6bca5a4c917eb11ef61a",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.forward_as_draft",
      "fingerprint": "ef6019db117cb56215d70b8f6d8abc6fb9c95a0b31fbc23f9308f61480ed5f37",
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.unread",
      "fingerprint": "c7e78c1e8f152fc1809f6edf0ec9f769f351160b20c86892094148b06e6c529d",
      "tests": [
        "gmail.unread: lists unread inbox mail, acts alone, burns no approval",
        "gmail.unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.from_sender",
      "fingerprint": "6aec22537afc637255c3aa90e6e13ecf546a80ab73e406ede86c715243107e19",
      "tests": [
        "gmail.from_sender: builds a quoted from: filter and refuses operator smuggling",
        "gmail.from_sender: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.with_attachments",
      "fingerprint": "51192b3b614fa2bf14d35fd2f4957da9e689f4033ae474c2f8e075cf3db3f9f7",
      "tests": [
        "gmail.with_attachments: only mail that has attachments, optionally from one sender and recent",
        "gmail.with_attachments: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.find",
      "fingerprint": "e0b03446de4a6b7398b483e71d4c35b3229cc57e912769597cc8dc41d9872312",
      "tests": [
        "gmail.find: structured filters become one exact query; nothing to filter on is refused",
        "gmail.find: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.read_message",
      "fingerprint": "5a02973a5c2ea77e30b0250a5f7cc9be42ada67825953d14c1a4a6e4dec3e85f",
      "tests": [
        "gmail.read_message: reads one message in full and labels it untrusted",
        "gmail.read_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.list_labels",
      "fingerprint": "6d17b209a9b2c27fb2c4955425af39c241ae339b3b02bdf8452ba904c7b0e215",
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.list_threads",
      "fingerprint": "ba94fb3c81792302665e0763e8a3634d219f8c8bd72472b969d111f26d02495d",
      "tests": [
        "gmail.list_threads: lists conversations, bounded to the inbox unless filtered, no raw query",
        "gmail.list_threads: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.get_draft",
      "fingerprint": "d046cc0231ad0212c335974e5799c070509db245a6ab4131e0d9432006db2e9f",
      "tests": [
        "gmail.get_draft: shows one draft in full so the user can see what a send would deliver",
        "gmail.get_draft: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.list_drafts",
      "fingerprint": "c58cad889b7ad3703bbbbf49735d92058915edc268b9d2e7f07e02e3bb5a74a4",
      "tests": [
        "gmail.list_drafts: lists the user's own drafts, capped",
        "gmail.list_drafts: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.forward_and_delegate",
      "fingerprint": "a3e529a316777d0ce356c63bcf10b00b2d4a4ed4df14898c29edf26054cf80c2",
      "tests": [
        "gmail.forward_and_delegate: the spec's own run reaches its own tool",
        "gmail.forward_and_delegate: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/gmail_specs_drive.test.ts",
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "gmail.delete_permanently",
      "fingerprint": "0735ab37ecf229d34600dd27f4e5f18901b4d5ac384384d39588c0398a8acdc9",
      "tests": [
        "gmail.delete_permanently: the spec's own run reaches its own tool",
        "gmail.delete_permanently: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/gmail_specs_drive.test.ts",
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "calendar.list_events",
      "fingerprint": "c48bc68663a1e638496162413f987e53ced33d5f67d8a3dd39e812b25d623cd9",
      "tests": [
        "calendar.list_events asks his calendar for the window through the named tool",
        "calendar.list_events: no dates means from now to seven days, in his own zone",
        "calendar.list_events: a window he gave is honoured exactly",
        "calendar.list_events: one end given fills the other, and an impossible window is refused"
      ],
      "files": [
        "families/integrations_test.ts",
        "tests/calendar_window.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "media.image_generate",
      "fingerprint": "8558bd2b11e7781f755521c0b6eb9b8b22fa4ec1fec56f916e8e9cb5698a171a",
      "tests": [
        "media.image_generate: returns a real image file and records it in the library",
        "media.image_generate: an account with no key of its own spends the platform key",
        "media.image_generate: refuses a one-word prompt without calling the provider",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "media.image_edit",
      "fingerprint": "d8cf8ddb72540f1da3b0a710a3cb94e0f2e3db7727521427d1364a172968aadb",
      "tests": [
        "media.image_edit: returns a changed copy and leaves the original untouched",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "media.text_to_speech",
      "fingerprint": "2f2daf533d6e27516ab3c73ec8c2008831cfa41cb18a6accb70d9af93dee3d0a",
      "tests": [
        "media.text_to_speech: returns audio that runs longer than zero seconds",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "media.transcribe",
      "fingerprint": "5de14e658f5c6f5ef52c017f4400ad91c402d537df75983c592d7bb41a9ae55b",
      "tests": [
        "media.transcribe: returns the Arabic words it heard, not the name of a language",
        "media.transcribe: refuses an answer that is only the name of a language",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.write_spec",
      "fingerprint": "54e7a0ad6b80d2a575c9b3125fa825d3f009eb22ab6cf88b814f56957d8761f3",
      "tests": [
        "product.write_spec: is registered and hands its rules to the model",
        "product.write_spec: batch C prompts are distinct, not one prompt under fifteen names"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.sprint_plan",
      "fingerprint": "e3d9e2a1cd163b9699da35ed15132b708606031b73f356024aa3887c8a039a2d",
      "tests": [
        "product.sprint_plan: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.stakeholder_update",
      "fingerprint": "d29e5bc20b6fd545713ccf8b44cfcb16882a3e6208249c42f9ab1e8688645b49",
      "tests": [
        "product.stakeholder_update: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.brand_review",
      "fingerprint": "7305c9d1418fdf89a2a3c16f02367adacb7e58a1afdc510bcdb531e06f782e32",
      "tests": [
        "product.brand_review: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.summarize_meeting",
      "fingerprint": "04f12edcdb9e6559528a1932d7bc52c0c579eaa9a55d15adf64464a754d1956f",
      "tests": [
        "product.summarize_meeting: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.roadmap",
      "fingerprint": "de14da3413fc08f59c6d56153c66eafdcc1cc4b9c56348a891fb0fce4b89197c",
      "tests": [
        "product.roadmap: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.metrics_review",
      "fingerprint": "6aab5e1c4172bf2030f9e0746eae2990adf0367a1a8bff15de3d30be6a60b0f4",
      "tests": [
        "product.metrics_review: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.brainstorming",
      "fingerprint": "cc4715d5e70a97fb081ffc38ef5bbf9507110758bbbd1943fa60a380fdb79be3",
      "tests": [
        "product.brainstorming: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.competitive_brief",
      "fingerprint": "fc9d646d339d7c509fdd670fb2cd307436497cde9bdd871e2b838b0182a1611e",
      "tests": [
        "product.competitive_brief: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.seo_audit",
      "fingerprint": "37ca7c9c883fbfa8755ecc6d2a5b23ee3e63a50c7360116c255e2af6ba8083ff",
      "tests": [
        "product.seo_audit: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.capacity_plan",
      "fingerprint": "e5d8f23758bb6c9a6dc645421b3c6d88e8ac70715b0915f17ec164ac32687fc9",
      "tests": [
        "product.capacity_plan: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.process_doc",
      "fingerprint": "727e0d7f8c84ce0bd36ede457aa2d3043618fe3789b094ff9fdef412e14c0a29",
      "tests": [
        "product.process_doc: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.task_management",
      "fingerprint": "1ad88b41cdfc996937a640bda9fe998f205459d025aa39b51ab18e12612f47b0",
      "tests": [
        "product.task_management: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.knowledge_synthesis",
      "fingerprint": "d33f49c675139bce31e511725e050ef5369c864b02984ccbb6489e40ce2a1635",
      "tests": [
        "product.knowledge_synthesis: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "product.executive_summary",
      "fingerprint": "c16b4c5860917388c6ffb715927cb710fda7ccb643b8f554e8f061c0e8f55ffb",
      "tests": [
        "product.executive_summary: is registered and hands its rules to the model"
      ],
      "files": [
        "tests/batch_c_product.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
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
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.state",
      "fingerprint": "88c1e2a964979c1e118ecb18cb6a14a6eb0950abe9d2e9678ef0e75279ea351e",
      "tests": [
        "company.state: reports the company, today's orders and the cap in his words",
        "company.state: a person with no company is told so, and no company is invented"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.create",
      "fingerprint": "1d7d7caf460404bbd80466b5a26f13290405db62247e8ebe6ba73f5ea9fb968a",
      "tests": [
        "company.create: creates the company the person named and reports its departments",
        "company.create: an empty name is refused before anything is written"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.order",
      "fingerprint": "76ba195a2e3be8d724c6dd10b365b060605fe51ea3226ef729eee0fa66af3d23",
      "tests": [
        "company.order: sends his own sentence as the order and queues the desks",
        "company.order: an order the manager questions comes back as the question and queues nothing",
        "company.order: a day at its cap refuses the order and says the number",
        "company.order: the planner is told this write stops for his approval before it runs"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.answer",
      "fingerprint": "81166486baee4934cc5f9723e0a38af8835a55a0d134af5945b1a378a61209d0",
      "tests": [
        "company.answer: the reply lands on the order that is waiting on him",
        "company.answer: with no order waiting it refuses instead of answering nobody"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.hire",
      "fingerprint": "f19246cd1cb74ac25f5f61d721c893f9ad61107db385d4e64d150b5168ad1cb3",
      "tests": [
        "company.hire: adds a person to the department he named"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "company.schedule",
      "fingerprint": "72384ebfeba1ad41de68d485baa5da3b114c7df0a2b22a58e7f2782742e104a9",
      "tests": [
        "company.schedule: sets a daily time and reports it back in his words",
        "company.schedule: a time that is not a time is refused in the company's own words"
      ],
      "files": [
        "tests/company.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "invites.link",
      "fingerprint": "cd24971bff121348fd1589403f1cd605487fe507193f74cc9959e5671a19657f",
      "tests": [
        "invites.link: the link he reads is the site's own address and the allowance is his row",
        "invites.link: with no invites left he is told plainly instead of being given a dead link",
        "invites.link: a row that cannot be read is a refusal, never an empty link",
        "invites.link: the family is two reads and no write, because inviting is his own act"
      ],
      "files": [
        "tests/invites.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "invites.joined",
      "fingerprint": "0921b47fca0a8f5ad445f127868abc2dbe86831c7b2f532a41c77b5f4f5a9939",
      "tests": [
        "invites.joined: who came in through his link, newest first, with the unseen marked",
        "invites.joined: nobody joined yet is said in one line, not an empty list"
      ],
      "files": [
        "tests/invites.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "contributions.mine",
      "fingerprint": "cac8d21414da91b3c3f0f60193239c3f8c04af31eef0fafbea1fd93b3388cbc7",
      "tests": [
        "contributions.mine: reads his own rows with the owner filter on the query",
        "contributions.mine: a failed proof carries the reason the proof gave",
        "contributions.mine: no contributions yet is one line that says where they come from",
        "contributions.mine and contributions.community and contributions.add: the family is two reads and one carded write, now that the backend answers"
      ],
      "files": [
        "tests/contributions.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "contributions.community",
      "fingerprint": "93ba66edc4e59ee0cd5aa7c403ee4838c4e6da1369a75a7b1b10d46d2ecf17da",
      "tests": [
        "contributions.community: shows the proven ones with their contributor and nothing private",
        "contributions.community: an unreadable list is a refusal, never an empty success",
        "contributions.mine and contributions.community and contributions.add: the family is two reads and one carded write, now that the backend answers"
      ],
      "files": [
        "tests/contributions.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    },
    {
      "id": "contributions.add",
      "fingerprint": "8bebdd2d2a1145785c9f351afaa55aebcd5cdf096c1a2036544e45121d086af2",
      "tests": [
        "contributions.mine and contributions.community and contributions.add: the family is two reads and one carded write, now that the backend answers",
        "contributions.add: posts his own token and the link, and reports the function's sentence",
        "contributions.add: no token refuses instead of writing as somebody else",
        "contributions.add: a repo is a listing, so it says which file to pick and stores nothing"
      ],
      "files": [
        "tests/contributions.test.ts"
      ],
      "at": "2026-12-14T13:08:57.250Z"
    }
  ],
  "refused": []
};
