// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-10T00:47:25.351Z",
  "runMs": 8111,
  "deno": "2.9.9",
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
        "tests/writing.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "document.word",
      "fingerprint": "cdfb1d82c496a743e4262e1f23ab1251bf087bda28c3b18b230e630f48c4d220",
      "tests": [
        "document.word: builds a real docx and returns one link",
        "document.word: empty content is refused, not built"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "document.excel",
      "fingerprint": "860562ddf2959e49710c8fea83ed6c173f75a245978fc323d9cb148dbec7cca2",
      "tests": [
        "document.excel: builds a real xlsx with the user's rows",
        "document.excel: a sheet with no rows is refused"
      ],
      "files": [
        "tests/documents.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "design.infographic",
      "fingerprint": "5e7c36b12bffb34aa321d44ce40e8a1162bdc4590de963cbf711c803faf7bfe8",
      "tests": [
        "design.infographic: draws the user's own numbers into a real SVG",
        "design.infographic: refuses when the model returns no data to draw"
      ],
      "files": [
        "tests/design.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
        "tests/montage.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "site.build_page",
      "fingerprint": "71cb7c80aa6bfc8e96531433cc198be8a70913e1547cb99d513b8bb28c7c149a",
      "tests": [
        "site.build_page: a built page is stored clean, and the words say what was taken out",
        "site.build_page: a brief too thin to build from is refused before any model call",
        "site.build_page: a reply that is not a page is a refusal, and nothing is stored"
      ],
      "files": [
        "families/site_test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "site.build_site",
      "fingerprint": "e109307b0f26707e4ca5393fac0389cc6f04ecfb6de168fa0d0bdd9356279b94",
      "tests": [
        "site.build_site: a site is one file per page, and every page carries the same stylesheet",
        "site.build_site: one page failing is named, and the pages that worked are still stored",
        "site.build_site: a site where no page could be built is a refusal",
        "site.build_site: a plan that breaks the family's limits is refused, not trimmed"
      ],
      "files": [
        "families/site_test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.search",
      "fingerprint": "4c4316ac485c2228b8c3c2a953843b1722f637154ac38c92c13653648d265008",
      "tests": [
        "gmail.search: acts alone, for the signed-in user, with a capped result count"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.read_thread",
      "fingerprint": "d8fd8e4b81f828a1fc4f5555135bbd6457b560cace323afcfe00cb6bdb7d8400",
      "tests": [
        "gmail.read_thread: reads one thread and labels the bodies as untrusted"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.list_attachments",
      "fingerprint": "77bc867accfc2bedf45e2e09ab1b76b6bf6637fe1c785c23997a15e0911a0fc2",
      "tests": [
        "gmail.list_attachments: lists names and ids, downloads nothing"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.download_attachment",
      "fingerprint": "31ce7d3a42cdd3b6b4514c3bf040bd24732674d52c0a62ad8e90835736287a8e",
      "tests": [
        "gmail.download_attachment: fetches one attachment and refuses a path in the file name"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.create_draft",
      "fingerprint": "6adbad550334c8204475b71a7633c3b08bb7f84ae8ce6bb9bb062c49a518c510",
      "tests": [
        "gmail.create_draft: leaves a draft, never sends, and stops to ask the user"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.reply_in_thread",
      "fingerprint": "afcac8df58a1d85cf8ba115e4af71d46498486b2c1cf06f002c358f73b60666d",
      "tests": [
        "gmail.reply_in_thread: drafts inside the thread and never sends"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.send_message",
      "fingerprint": "fd9e76de9bf12d902fcaadd60671005c305fe406eceaadd7ac830e1acf4b161d",
      "tests": [
        "gmail.send_message: sends only a draft, only with a live approval bound to this request"
      ],
      "files": [
        "gmail/gmail.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.label_message",
      "fingerprint": "43ead3ffdf3cad787105faeb401e1e84ca8d81b7c9b4d4efdc85e0ed646b651d",
      "tests": [
        "gmail.label_message: needs approval, then adds exactly the labels asked"
      ],
      "files": [
        "gmail/wiring.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.mark_read",
      "fingerprint": "bb0c730e2650b19a878fe4ed3c24131c0eaab3b500daab4a642734f7605613de",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval"
      ],
      "files": [
        "gmail/wiring.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.mark_unread",
      "fingerprint": "318d0432bf0ce33e8a58b6014d24d30efc7ec0a3e6d03e88da21007ada370b94",
      "tests": [
        "gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval"
      ],
      "files": [
        "gmail/wiring.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.forward_as_draft",
      "fingerprint": "8467975517bb2d74be9a311024922b8900055e57d7497b2673f9e9ca412ecf46",
      "tests": [
        "gmail.forward_as_draft: reads the message, saves a Fwd draft, never sends"
      ],
      "files": [
        "gmail/wiring.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.unread",
      "fingerprint": "b6b756be0ff1fdf0e42d033d3c178be9345c75ded27177bc96e092423ec91bf3",
      "tests": [
        "gmail.unread: lists unread inbox mail, acts alone, burns no approval"
      ],
      "files": [
        "gmail/reads.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.from_sender",
      "fingerprint": "347c7bae51e2270fa1d98fda551c31612e8bf51e2a9bccc60b015cfc1d416ad7",
      "tests": [
        "gmail.from_sender: builds a quoted from: filter and refuses operator smuggling"
      ],
      "files": [
        "gmail/reads.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.with_attachments",
      "fingerprint": "677234922a831df58d094d755fc5ea77aab4abf4e1ffc7e12900c29a212b1076",
      "tests": [
        "gmail.with_attachments: only mail that has attachments, optionally from one sender and recent"
      ],
      "files": [
        "gmail/reads.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.find",
      "fingerprint": "66235fbd0954cfe35dcdefe958fa6b93c396b10c1089cae1a14a1fc0c9e338ca",
      "tests": [
        "gmail.find: structured filters become one exact query; nothing to filter on is refused"
      ],
      "files": [
        "gmail/reads.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.read_message",
      "fingerprint": "0745170cf29865aec95a897fdefa3eed01d9fa756ac3bb11971f386d644da016",
      "tests": [
        "gmail.read_message: reads one message in full and labels it untrusted"
      ],
      "files": [
        "gmail/reads.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.list_labels",
      "fingerprint": "6c1df42615d16efffc6fe9fb2806b7218b8acaecb534a88841776d5954f47a32",
      "tests": [
        "gmail.list_labels: lists label names and ids, takes no input, never passes a user id"
      ],
      "files": [
        "gmail/reads2.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.list_threads",
      "fingerprint": "be77aa2f5000ff17762c38bf81943a6a006894470d8e3555dd677615fde7e4f6",
      "tests": [
        "gmail.list_threads: lists conversations, bounded to the inbox unless filtered, no raw query"
      ],
      "files": [
        "gmail/reads2.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.get_draft",
      "fingerprint": "875e96b50d4788f900cc36ad28c1587d0747ff82ffb0c2a78500c1f650ae142b",
      "tests": [
        "gmail.get_draft: shows one draft in full so the user can see what a send would deliver"
      ],
      "files": [
        "gmail/reads2.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.list_drafts",
      "fingerprint": "4383a55fb636e1eb8458bdbca2564f42ab9e0d3dc10782a2f6326ef1373c449f",
      "tests": [
        "gmail.list_drafts: lists the user's own drafts, capped"
      ],
      "files": [
        "gmail/reads2.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.forward_and_delegate",
      "fingerprint": "8616a48749a0ef56ea6ec833cf737e3029951f81d7e8171d058987ca9b63c7b9",
      "tests": [
        "gmail.forward_and_delegate: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "gmail.delete_permanently",
      "fingerprint": "bc14c5a2d1bf7f8caf85fa01d1d99d3c0a7ea4f7238e4e63524c65b72e6512f7",
      "tests": [
        "gmail.delete_permanently: hands the work back as steps and calls nothing"
      ],
      "files": [
        "tests/hand_back.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "vault.list",
      "fingerprint": "99d5c94f412cff9ba12c9dafee3e12623de05dee3f58756c5abb1fa1bcd5dc20",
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
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "vault.request_secret",
      "fingerprint": "16d4b94eba1ce675e1ef191a20204db6b6f7e4390852a6aed9ef8faaa99e9691",
      "tests": [
        "vault.request_secret: mints a one-use link and hands over the url",
        "vault.request_secret: a bad ceiling or lifetime is refused before any link is minted",
        "vault.list and vault.request_secret: the planner reaches them the way the loop calls them",
        "vault.request_secret: a request that needs a secret goes down the link path, not a request to type it"
      ],
      "files": [
        "tests/vault.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "vault.request_permission",
      "fingerprint": "8a20cb6161ae5c1f65d903704e0b665e1a9d5cb9140bfc11e17385cb2a184a0d",
      "tests": [
        "vault.request_permission: asks, and leaves the answer to the user"
      ],
      "files": [
        "tests/vault.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
    },
    {
      "id": "media.image_generate",
      "fingerprint": "2a2901ea841e9ad13aaa0707ca8edb0a0d553b3631e5c987371d2a2e42ae3a4f",
      "tests": [
        "media.image_generate: returns a real image file and records it in the library",
        "media.image_generate: an account with no key of its own spends the platform key",
        "media.image_generate: refuses a one-word prompt without calling the provider",
        "media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description"
      ],
      "files": [
        "tests/media.test.ts"
      ],
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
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
      "at": "2026-12-10T00:47:25.351Z"
    }
  ],
  "refused": []
};
