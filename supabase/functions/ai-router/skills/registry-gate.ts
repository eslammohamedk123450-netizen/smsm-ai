// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-09T13:38:02.399Z",
  "runMs": 5152,
  "deno": "2.9.8",
  "verified": [
    {
      "id": "writing.translate",
      "fingerprint": "00f7c63a2ae57bdc352dff48e84dbfda88f6f29b7486f905f848ad4f00807e77",
      "tests": [
        "writing.translate: carries its instruction, the no-invention rule and the user's text",
        "writing.translate: tells the model the target language it was given",
        "writing.translate: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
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
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.tashkeel",
      "fingerprint": "3aac1d14a3ca1eebee3bf2cb2d756dc9efb070156d45440ca574db0c7df647c0",
      "tests": [
        "writing.tashkeel: carries its instruction, the no-invention rule and the user's text",
        "writing.tashkeel: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.formal_email",
      "fingerprint": "dcfa43648ecb4eea96edf913aaf37d69bcfcdc5e27012b016e591b781270369f",
      "tests": [
        "writing.formal_email: carries its instruction, the no-invention rule and the user's text",
        "writing.formal_email: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.social_post",
      "fingerprint": "cd0b3d85fb347626ca7f74e6a877437b223df1c2f60f2bc93657ec447946a715",
      "tests": [
        "writing.social_post: carries its instruction, the no-invention rule and the user's text",
        "writing.social_post: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.ad_copy",
      "fingerprint": "8ef9fa9841a3014f7a6d62cb582e588bec3ef97a0361a04109f7f5340b6a96aa",
      "tests": [
        "writing.ad_copy: carries its instruction, the no-invention rule and the user's text",
        "writing.ad_copy: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.cover_letter",
      "fingerprint": "a9c6ee7d696e7d5cb0a61fe0f48d9dcee9cf58e0b88ff4b87f16ff05e1e5704d",
      "tests": [
        "writing.cover_letter: carries its instruction, the no-invention rule and the user's text",
        "writing.cover_letter: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.official_request",
      "fingerprint": "44b865a4c58abdb151a79b788c945f2d73c07ee8acb40b1b27e1f8221159b7a6",
      "tests": [
        "writing.official_request: carries its instruction, the no-invention rule and the user's text",
        "writing.official_request: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.application",
      "fingerprint": "aa5af309681b78aef63a61aba9232ebf8e7f703593fc36267145ccac1a2ce239",
      "tests": [
        "writing.application: carries its instruction, the no-invention rule and the user's text",
        "writing.application: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "writing.content_ideas",
      "fingerprint": "df3d1b2db918c800ddf872725b821706b8bdfda3e46b03e08ec71705be5cacff",
      "tests": [
        "writing.content_ideas: carries its instruction, the no-invention rule and the user's text",
        "writing.content_ideas: an empty body is refused in words, never written from nothing"
      ],
      "files": [
        "writing.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "document.word",
      "fingerprint": "cdfb1d82c496a743e4262e1f23ab1251bf087bda28c3b18b230e630f48c4d220",
      "tests": [
        "document.word: builds a real docx and returns one link",
        "document.word: empty content is refused, not built"
      ],
      "files": [
        "documents.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "document.excel",
      "fingerprint": "860562ddf2959e49710c8fea83ed6c173f75a245978fc323d9cb148dbec7cca2",
      "tests": [
        "document.excel: builds a real xlsx with the user's rows",
        "document.excel: a sheet with no rows is refused"
      ],
      "files": [
        "documents.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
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
        "documents.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "document.pdf",
      "fingerprint": "adf12ede68a45c769680ab25f7fced60eb06b055e48ecf5f7e685017d7788a09",
      "tests": [
        "document.pdf: builds a real PDF with the Arabic font embedded"
      ],
      "files": [
        "documents.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "reading.link_summary",
      "fingerprint": "9fa66a6fbbeb5ae9267db7512ca39419826d5d7bc5aed41a644937efab60e1a9",
      "tests": [
        "reading.link_summary: a private address is refused before any fetch"
      ],
      "files": [
        "reading.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "reading.pdf_text",
      "fingerprint": "e0fbe061566006c89a9311fee7f4642a1967fab4ed36b62e04b73d073a4f417b",
      "tests": [
        "reading.pdf_text: a private address is refused before any fetch"
      ],
      "files": [
        "reading.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "reading.ocr",
      "fingerprint": "cf1bfa25c6d9eaad1838143858ad30855c996b6a618d4ad40316d6517d778bfa",
      "tests": [
        "reading.ocr: copies text as data, and says so when there is none"
      ],
      "files": [
        "reading.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "reading.invoice_extract",
      "fingerprint": "d90536505532100966ef5514764c2bdf628e451f0a32b6b8cfebcc6eea7784d6",
      "tests": [
        "reading.invoice_extract: without the provider key it refuses rather than reading figures off an image"
      ],
      "files": [
        "reading.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "cv.write",
      "fingerprint": "c42fd491ed92b830a04726e4e45a32f5fda5caede29443c170cecbfecca5b0e5",
      "tests": [
        "cv.write: writes the CV as a Word file and keeps the model's text in the turn",
        "cv.write: thin details are refused instead of padded out"
      ],
      "files": [
        "cv.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "cv.match",
      "fingerprint": "8c9625581068221d48a88fe1db8a26c88a3d2313ad2a24e24d1e06c0640f8e54",
      "tests": [
        "cv.match: needs both texts, and answers in the turn with no file"
      ],
      "files": [
        "cv.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "cv.tailor",
      "fingerprint": "4b65fb451531fa51f7fd28640dda29599913c7bcb413b77ed6daf3cef7987b75",
      "tests": [
        "cv.tailor: reorders the user's own CV into a file and lists what is missing"
      ],
      "files": [
        "cv.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "study.summary",
      "fingerprint": "ade8edd241653c8a8e6ca3ae6a9f357e5267e1ba1e25a30ae7f172ab23231250",
      "tests": [
        "study.summary: summarises a real text and refuses a fragment"
      ],
      "files": [
        "study.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "study.flashcards",
      "fingerprint": "ea93cee5339dd77bd88f08587cbedd2b915a47316ef711c49cd517122b75bbc1",
      "tests": [
        "study.flashcards: numbers the cards it parsed and refuses prose"
      ],
      "files": [
        "study.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "study.quiz",
      "fingerprint": "97d456b0c5671b0d5462afc81489f399f37f7a205a10c9aa48599f9ae2e470b7",
      "tests": [
        "study.quiz: builds questions only from a long enough text"
      ],
      "files": [
        "study.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "study.explain",
      "fingerprint": "1e715154573e0c657ba84632b82bee1d4f71d11584caf8b463cc25809bf06291",
      "tests": [
        "study.explain: explains an idea, and refuses an empty one"
      ],
      "files": [
        "study.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "study.plan",
      "fingerprint": "5713edd4b8f06afbddbd359ea70be9bf0322da785094fc68523207ef42007627",
      "tests": [
        "study.plan: needs topics, and passes the days and hours it was given"
      ],
      "files": [
        "study.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "research.deep_search",
      "fingerprint": "b2df2245e5fa39d0fba9c31538982ce9722331543fd64715536e13521afeacd9",
      "tests": [
        "research.deep_search: an empty query is refused",
        "research.deep_search: without a search key it refuses and says no sources were invented"
      ],
      "files": [
        "research.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "voice.meeting_notes",
      "fingerprint": "31e8d4156384b89c24f2d8ec69ea41d4f0fa519e79c033d9b2f0cba9bab74512",
      "tests": [
        "voice.meeting_notes: turns a transcript into minutes, refuses a fragment"
      ],
      "files": [
        "voice.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "voice.voice_summary",
      "fingerprint": "9ddbc1519ab580baf026fdb1f011b4cf9d732b690c171fdc15f83ffeec292b10",
      "tests": [
        "voice.voice_summary: summarises a real transcript, refuses a fragment"
      ],
      "files": [
        "voice.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "voice.notes",
      "fingerprint": "65292fa75ad6c2157b34ca5007364b69637f1f6fa7f1e23c3a07f2f098eb3f06",
      "tests": [
        "voice.notes: lecture notes need a lecture-sized transcript"
      ],
      "files": [
        "voice.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "voice.interview",
      "fingerprint": "38e5bcf2c6d82b939ee2f8b6c4d98ebe0061a187a18e9daeb7973401987f4372",
      "tests": [
        "voice.interview: needs the job, and carries the job and the answer into the turn"
      ],
      "files": [
        "voice.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "design.image_prompt",
      "fingerprint": "9de87dc1f77ba1cae3bf4ae9a695423ee1fea548df285d0a5878c44db04752dd",
      "tests": [
        "design.image_prompt: turns a description into a prompt, refuses a one-word one"
      ],
      "files": [
        "design.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "design.infographic",
      "fingerprint": "5e7c36b12bffb34aa321d44ce40e8a1162bdc4590de963cbf711c803faf7bfe8",
      "tests": [
        "design.infographic: draws the user's own numbers into a real SVG",
        "design.infographic: refuses when the model returns no data to draw"
      ],
      "files": [
        "design.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "design.logo_svg",
      "fingerprint": "c0589c203a2537b9ead0ce126d8f83ffd8ea109ec3e7d1fe6290f25652f0f1db",
      "tests": [
        "design.logo_svg: strips scripts, handlers and external references from the model's SVG",
        "design.logo_svg: refuses when the model returns no SVG at all"
      ],
      "files": [
        "design.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    },
    {
      "id": "montage.plan",
      "fingerprint": "ff334bd46faa8222c58d33d327f74328943a183b6141c3973926085b409bf6b8",
      "tests": [
        "montage.plan: reports the real final duration of a plan it accepted",
        "montage.plan: refuses a plan over the engine's limits",
        "montage.plan: a clip with no duration is refused, not counted as zero"
      ],
      "files": [
        "montage.test.ts"
      ],
      "at": "2026-12-09T13:38:02.399Z"
    }
  ],
  "refused": []
};
