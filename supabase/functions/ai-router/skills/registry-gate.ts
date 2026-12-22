// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-21T23:39:06.451Z",
  "runMs": 19292,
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "document.word",
      "fingerprint": "86fff3b92aced3ce18baa5b9a9ec5b5bc6304955d9d592c653013eb28c0333fc",
      "tests": [
        "document.word refuses a refusal instead of building it",
        "document.word: US Letter reaches the page size",
        "document.word: landscape turns the page and says so",
        "document.word: a table of contents is a real field Word can fill",
        "document.word: builds a real docx and returns one link",
        "document.word: empty content is refused, not built",
        "document.word: a plain-text request builds a real .txt with his lines",
        "document.word: a request with no title builds «ملف.docx» and calls it «مستند»",
        "document.word: markdown and a missing title both work, empty text is still refused"
      ],
      "files": [
        "families/documents_test.ts",
        "tests/documents.test.ts",
        "tests/documents_word.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "document.excel",
      "fingerprint": "4bb2eacc530e13d16308d7978711b7c5196083b64a67c54e30b96b18703a2ffa",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "document.presentation",
      "fingerprint": "c0e822ea6feff2db4529393c1ce5da869df8b4f0febe12a2fba0cfd895c4c513",
      "tests": [
        "document.presentation: every slide the user gave is in the deck",
        "document.presentation: a single point becomes a statement slide, not a dropped one",
        "document.presentation: no slides is refused"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "document.pdf",
      "fingerprint": "3a6f54bec0803dc5486200bac861e5e6c16b64faa9812d001f67d4237b5f4463",
      "tests": [
        "document.pdf refuses a refusal instead of building it",
        "document.pdf: builds a real PDF with the Arabic font embedded"
      ],
      "files": [
        "families/documents_test.ts",
        "tests/documents.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "document.pdf_edit",
      "fingerprint": "047f38887041e92b581744add4eaea1d5c5a8776aa166773a24e71697699f538",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "reading.link_summary",
      "fingerprint": "85988f4fbbb410e75e847ae193a32963d7f257057a346a06b8a1267dca543d0b",
      "tests": [
        "reading.link_summary: a private address is refused before any fetch",
        "reading.link_summary: the question travels into the prompt, with the rule that keeps its numbers",
        "reading.link_summary: with no question the prompt is the one it always was"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-22T03:52:18.476Z"
    },
    {
      "id": "reading.full_page",
      "fingerprint": "4b4821dafbe975c6127aa4a10e24ba1703f2c6551ae1ca6cf07927cd2e4dff92",
      "tests": [
        "reading.full_page: the page's own text comes back, and no model is called",
        "reading.full_page: a private address is refused before any fetch",
        "reading.full_page: a page with no usable text is refused in words, never read from memory"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-22T03:52:18.476Z"
    },
    {
      "id": "reading.pdf_text",
      "fingerprint": "f6587e1756fae973c1eb241b949dba8cc684fcec5af10f97e4eb626959de817a",
      "tests": [
        "reading.pdf_text: a private address is refused before any fetch"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-22T03:52:18.476Z"
    },
    {
      "id": "reading.ocr",
      "fingerprint": "523fcc1e516685a983e2d1d765c309b95fad68d2e71094742277413660435330",
      "tests": [
        "reading.ocr: the picture goes to a model that can see it, as an image part",
        "reading.ocr: a pool with no vision model says so instead of guessing"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-22T03:52:18.476Z"
    },
    {
      "id": "reading.invoice_extract",
      "fingerprint": "f38d8419833223a018c051ad8004bddce28dff6906ecbfbbfcf09e34fb74c059",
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
      "at": "2026-12-22T03:52:18.476Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "research.deep_search",
      "fingerprint": "4272d7cff8168979081cea24368965e087a13dce6478fb5067d4a5b10c18471d",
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.search_repos",
      "fingerprint": "49b3f1e2bb019d2affa558faea48009a6ee601f9e6301ca57c73c1a3f60c862a",
      "tests": [
        "github.search_repos: a search result is marked as covered or not, and never as access on its own",
        "github.search_repos sends the words and a bounded page through the named tool",
        "github.search_repos refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_access_truth_test.ts",
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.read_file",
      "fingerprint": "2e4d235574ab1d0ac797a158d02fa59e552ea918b21ead61c412f3c3145eb9cd",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_issues",
      "fingerprint": "99a60790b48c8d67f4b93b9e4b140bca22d5719dbc0a500e89908daa184e5b87",
      "tests": [
        "github.list_issues drops pull requests, because GitHub returns them in the same list"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_pull_requests",
      "fingerprint": "9d8d75b199d0d6a050929b2b95170a76b318913d3cdf521563d8ce4306e01b2a",
      "tests": [
        "github.list_pull_requests asks for the state it was given"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.search_code",
      "fingerprint": "c0f8574b3b3d2ec2392a56ef5230d87a80b8c528b8f2a159f10e6d1e14673a16",
      "tests": [
        "github.search_code searches for the words he gave and keeps the file paths",
        "github.search_code refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_branches",
      "fingerprint": "e12400c9d34c4c175b9898347c81afd88388f26f4a983522f88a36746dec1a3d",
      "tests": [
        "github.list_branches lists the branches and marks the protected ones",
        "github.list_branches refuses a repository name that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_releases",
      "fingerprint": "275d1650ddb1ede6843f2de32bdfe62986e4fb56686274d2ebb5d1000695bcb6",
      "tests": [
        "github.list_releases lists the releases with their tags and draft state"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_workflow_runs",
      "fingerprint": "31ac91f537b99fb7a66b3d9ee468795ec75974582880fed6cb22090308b5f3fc",
      "tests": [
        "github.list_workflow_runs lists the runs and passes only a status GitHub accepts",
        "github.list_workflow_runs refuses a status GitHub would reject, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.pr_diff",
      "fingerprint": "a59cea3c116c377f5529ed532d2ff2b1d78de6b8677d4c22cb6bf8b923d29fe3",
      "tests": [
        "github.pr_diff reads the pull request first, then compares its base to its head",
        "github.pr_diff refuses rather than guessing when the pull request has no readable refs",
        "github.pr_diff caps a huge patch instead of pasting all of it"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.whoami",
      "fingerprint": "e9c722ecbefe2dd361a92c2040a2f7bd8462a59fe0a85d0cc45691a304d448ec",
      "tests": [
        "github.whoami names the account that is signed in, and needs no repository"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.get_issue",
      "fingerprint": "0398236bce4179ec210ba1cc237bc9b10923917c0f8aa6fed90b143a0252adda",
      "tests": [
        "github.get_issue reads one issue in full, with its labels and its state",
        "github.get_issue says when the number is a pull request, and points at the diff",
        "github.get_issue caps a huge issue body and says it was cut",
        "github.get_issue refuses a number that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.list_commits",
      "fingerprint": "9f870e1248333c0a88768d59391c8432e2c6948238b48e5dfa7a0ca68b99b23e",
      "tests": [
        "github.list_commits asks for a page and filters by branch and file",
        "github.list_commits sends no filter he did not give, and reads the default branch"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.issue_comments",
      "fingerprint": "979becb22880b27be618cffad63f007ff0ce181704a34fc63b5a731629e8282d",
      "tests": [
        "github.issue_comments lists what people said, and says whose words they are",
        "github.issue_comments caps a long thread instead of pasting all of it",
        "github.issue_comments refuses without an issue number, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.open_issue",
      "fingerprint": "ba4a2837479c8c17474d808d50c60010e0daff6ee8f456d5e5ab81429366df1b",
      "tests": [
        "github.open_issue creates the issue he described and assigns it to nobody",
        "github.open_issue refuses a title that is not there"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.comment",
      "fingerprint": "a17956e4e58d4dcd6e220effffd0cd45f150f27d4b5093ba8d881ae9de700f00",
      "tests": [
        "github.comment sends the issue number and the words, and nothing else",
        "github.comment refuses without an issue number"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.commit_file",
      "fingerprint": "129f75feb7f070c880bf7dcd55e31c9a74f27af51b3502079230f7cc1deba407",
      "tests": [
        "github.commit_file refuses a commit with no branch named, and calls nothing",
        "github.commit_file refuses the repository's default branch after reading it, and writes nothing",
        "github.commit_file refuses when the default branch cannot be read, instead of guessing",
        "github.commit_file commits to the working branch and names it in the request"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.open_pull_request",
      "fingerprint": "26f2c070b770d31b6d8244c9ec1c22ccec6fe8c86b121b70544f9e6915b547ac",
      "tests": [
        "github.open_pull_request opens it between the two branches he named, and sends nothing else",
        "github.open_pull_request sends the draft flag only when he asked for a draft",
        "github.open_pull_request refuses a missing base, a missing head, the same branch twice, or no title, and calls nothing",
        "github.open_pull_request reads it back and never calls it done on branches he did not ask for"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.merge_pr",
      "fingerprint": "b8f7ad3ada655d8b96553ee16a48c2317b0bb2b2a9745e1e8aa18f231c438013",
      "tests": [
        "github.merge_pr gives the pull request page and the exact command, and merges nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.delete_branch",
      "fingerprint": "77f8554bc009ab55fb517c69f4126fd6a31f39aa87b9d5f3cea7cbe0091f0131",
      "tests": [
        "github.delete_branch warns that the commits do not come back"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "github.manage_secrets",
      "fingerprint": "009ceafe9ae0a85c6989bd633e8c7face893a996cbfb6c8fd39f49157173e7be",
      "tests": [
        "github.manage_secrets never asks for the secret value and refuses a name that is not one"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.search",
      "fingerprint": "d8d4379c6438804b10c79eef90633d7a6dee3c25515e16d4e9dc47ae3a61ee39",
      "tests": [
        "gmail.search: acts alone, for the signed-in user, with a capped result count",
        "gmail.search: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.read_thread",
      "fingerprint": "61a0a0c5b875cb24731f500c3d356ab573d29848a473ac4a621cfa2c2d5f6000",
      "tests": [
        "gmail.read_thread: reads one thread and labels the bodies as untrusted",
        "gmail.read_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.list_attachments",
      "fingerprint": "019c7b94d300b1367c790f03115819c20344c9a4d215d1bdca17fa7e6ece576e",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.download_attachment",
      "fingerprint": "bac7673c55b48922ab6ceb6b2e7ea0cf873c00b74e0ffa570f2e53b27e7c3889",
      "tests": [
        "gmail.download_attachment: fetches one attachment and refuses a path in the file name",
        "gmail.download_attachment: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.create_draft",
      "fingerprint": "5167db8e3b249db7e03d292bb717d8489dc9c3432cf9fcf09b74784d7690ee28",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.reply_in_thread",
      "fingerprint": "8e9d98b18111502cc054106119443dc7dafafd166be88854216023a5ec80e6c1",
      "tests": [
        "gmail.reply_in_thread: drafts inside the thread and never sends",
        "gmail.reply_in_thread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.send_message",
      "fingerprint": "1af0511763a7f0f6b3280cf707edd32c84040416652b7ece7ee6d33220578e45",
      "tests": [
        "gmail.send_message: sends only a draft, only with a live approval bound to this request",
        "gmail.send_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/gmail.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.label_message",
      "fingerprint": "1b8e8e51216b0dadf7d8a5f5506fafa946cce1e723b8b09cf47a11935d998fe0",
      "tests": [
        "gmail.label_message: needs approval, then adds exactly the labels asked",
        "gmail.label_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.mark_read",
      "fingerprint": "6d550d23b5ea8450ff5a8885241c8699c405eca9db132017de5ba36a216eb7a7",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_read: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.mark_unread",
      "fingerprint": "9b4743f36f344faa2b1660f39a2e1fb13f40dda89d906aa7d85ee74b62a626d9",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval",
        "gmail.mark_unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/wiring.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.forward_as_draft",
      "fingerprint": "43980de8bfb71ffde21a4cf2f81f8769435a2365151e85cc09f227f904d150d9",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.unread",
      "fingerprint": "ce32014d2b52dcde2e5d72666fd8773a61647681cbe4b7603f5d17356b563624",
      "tests": [
        "gmail.unread: lists unread inbox mail, acts alone, burns no approval",
        "gmail.unread: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.from_sender",
      "fingerprint": "acb9271ffafb144b79cc2197d3d427343e816cdea2eab0b6e4a69a4dab81003a",
      "tests": [
        "gmail.from_sender: builds a quoted from: filter and refuses operator smuggling",
        "gmail.from_sender: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.with_attachments",
      "fingerprint": "42557075235bb8630668f34ac3d0770c0e919d901f3b5d92cc3f3a607a765ea1",
      "tests": [
        "gmail.with_attachments: only mail that has attachments, optionally from one sender and recent",
        "gmail.with_attachments: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.find",
      "fingerprint": "91f198fae514627c97b4fb89cef74fc2a80ccd6d4387e2e5252e3dc3315cbf0e",
      "tests": [
        "gmail.find: structured filters become one exact query; nothing to filter on is refused",
        "gmail.find: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.read_message",
      "fingerprint": "0a72e1c07b6ceca4edc2f69a572c47cfe909dd9a21f00f8b1346b5d239873773",
      "tests": [
        "gmail.read_message: reads one message in full and labels it untrusted",
        "gmail.read_message: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.list_labels",
      "fingerprint": "8732a6645adb481b10809eddeb09afe65dc31185c3498c5c844ed799cfdbfc61",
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.list_threads",
      "fingerprint": "8e9b6db2ecc8e1274587b5129d04b2863dc82b51d883d7b054fd25763a9176aa",
      "tests": [
        "gmail.list_threads: lists conversations, bounded to the inbox unless filtered, no raw query",
        "gmail.list_threads: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.get_draft",
      "fingerprint": "86cc060f029a43072b34e8d10187923797f4fbc584ae4433cbeb80ffdfd4fde5",
      "tests": [
        "gmail.get_draft: shows one draft in full so the user can see what a send would deliver",
        "gmail.get_draft: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "gmail.list_drafts",
      "fingerprint": "c90a126b8269e9623a61d2f8338baa4bcc479d48f6d183d7c04db24a76d4a8fe",
      "tests": [
        "gmail.list_drafts: lists the user's own drafts, capped",
        "gmail.list_drafts: the spec's own run reaches its own tool"
      ],
      "files": [
        "gmail/reads2.test.ts",
        "tests/gmail_specs_drive.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "drive.download",
      "fingerprint": "49436e2f19f33418703c5e1e2d9e9551e2162f5ffbc59ea31f43926c2d4b414a",
      "tests": [
        "drive.download stores the bytes and returns a private link",
        "drive.download refuses in words when there is nowhere to store the file"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "media.image_generate",
      "fingerprint": "8f81fbe4c245a878a0d05302b0d44fcb884b52b4fc9276e1a55dbb6b217740af",
      "tests": [
        "media.image_generate: returns a real image file and records it in the library",
        "media.image_generate: an account with no key of its own spends the platform key",
        "media.image_generate: refuses a one-word prompt without calling the provider",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "media.image_edit",
      "fingerprint": "88856f3164b6655fb07c964470756cb987bdfa996b1557e024b0a3e127fadd6d",
      "tests": [
        "media.image_edit: returns a changed copy and leaves the original untouched",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "media.text_to_speech",
      "fingerprint": "86357faa432155b8dc1da21b4a33515bf76efba707ef6e5fd036bc02c5153de0",
      "tests": [
        "media.text_to_speech: returns audio that runs longer than zero seconds",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "media.transcribe",
      "fingerprint": "209af9cd5a341db518b56ad68c5f9083156248719867bd0af70d7a9e31134bb6",
      "tests": [
        "media.transcribe: returns the Arabic words it heard, not the name of a language",
        "media.transcribe: refuses an answer that is only the name of a language",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "task.create",
      "fingerprint": "adb3a2de15a51f5f9e51b83bdfb8e7747338581e4bdd64592e476f71a6ac1074",
      "tests": [
        "task.create: a reminder said after ten minutes is a once task ten minutes out",
        "task.create: the same reminder asked twice makes one request key, a different one makes another",
        "task.create: the reminder is named in the description, so the model can find it",
        "task.create: a daily task without a time is refused instead of never running",
        "task.create: a weekly task needs a day it can come back on",
        "task.create: writes the owner, the cadence and the time it was given",
        "task.create: an hourly task keeps its interval and drops the daily fields",
        "task.create: every task skill is registered, acts in the turn and asks for no approval"
      ],
      "files": [
        "tests/tasks.test.ts",
        "tests/tasks_reminder.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "invites.link",
      "fingerprint": "4e5c12aaf3d05cd5c243e277c7127915403a047397a65a33dbf2390004271cbf",
      "tests": [
        "invites.link: the link he reads is the site's own address and the allowance is his row",
        "invites.link: with no invites left he is told plainly instead of being given a dead link",
        "invites.link: a row that cannot be read is a refusal, never an empty link",
        "invites.link: the family is two reads and no write, because inviting is his own act"
      ],
      "files": [
        "tests/invites.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
    },
    {
      "id": "invites.joined",
      "fingerprint": "f3e72bbe4a053e49d6b332434109412f87d9010a40bfb4d2ca10d98b120a3e67",
      "tests": [
        "invites.joined: who came in through his link, newest first, with the unseen marked",
        "invites.joined: nobody joined yet is said in one line, not an empty list"
      ],
      "files": [
        "tests/invites.test.ts"
      ],
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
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
      "at": "2026-12-21T23:39:06.451Z"
    }
  ],
  "refused": []
};
