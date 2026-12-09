// GENERATED FILE - do not edit by hand.
// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only
// because its own tests ran and passed; everything else is refused with the reason.
// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//   supabase/functions/ai-router/skills/verify/run.ts
import type { GateFile } from "./gate.ts";

export const SKILL_GATE: GateFile = {
  "version": 1,
  "generatedAt": "2026-12-09T19:15:54.704Z",
  "runMs": 6816,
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "reading.link_summary",
      "fingerprint": "9fa66a6fbbeb5ae9267db7512ca39419826d5d7bc5aed41a644937efab60e1a9",
      "tests": [
        "reading.link_summary: a private address is refused before any fetch"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "reading.pdf_text",
      "fingerprint": "e0fbe061566006c89a9311fee7f4642a1967fab4ed36b62e04b73d073a4f417b",
      "tests": [
        "reading.pdf_text: a private address is refused before any fetch"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "reading.ocr",
      "fingerprint": "cf1bfa25c6d9eaad1838143858ad30855c996b6a618d4ad40316d6517d778bfa",
      "tests": [
        "reading.ocr: copies text as data, and says so when there is none"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "reading.invoice_extract",
      "fingerprint": "d90536505532100966ef5514764c2bdf628e451f0a32b6b8cfebcc6eea7784d6",
      "tests": [
        "reading.invoice_extract: without the provider key it refuses rather than reading figures off an image"
      ],
      "files": [
        "tests/reading.test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "research.deep_search",
      "fingerprint": "b2df2245e5fa39d0fba9c31538982ce9722331543fd64715536e13521afeacd9",
      "tests": [
        "research.deep_search: an empty query is refused",
        "research.deep_search: without a search key it refuses and says no sources were invented"
      ],
      "files": [
        "tests/research.test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.search_repos",
      "fingerprint": "7a261052244145dd11bb0e327ee9410f73583de2fcfb849279ea0bae70a368df",
      "tests": [
        "github.search_repos sends the words and a bounded page through the named tool",
        "github.search_repos refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.read_file",
      "fingerprint": "354ccdaaa6162aad04fd7d59d1e82c9a1e14a1980b63bc3a1ea949a4a6008925",
      "tests": [
        "github.read_file decodes the base64 GitHub answers with and returns the text",
        "github.read_file passes the branch it was asked for, and refuses a binary file"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_issues",
      "fingerprint": "bcd2f7aa0251ab9c7b3f1a768ed08843b00c5ee3fc872f9e000ef99601eba64b",
      "tests": [
        "github.list_issues drops pull requests, because GitHub returns them in the same list"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_pull_requests",
      "fingerprint": "70eed660c38a3e199257d7353810ad8d38f01a393a15abb150ba04fab7ea618c",
      "tests": [
        "github.list_pull_requests asks for the state it was given"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.search_code",
      "fingerprint": "1223d0617771117c439e05e48010415adf0ee8100d7377471180e89f21a324e5",
      "tests": [
        "github.search_code searches for the words he gave and keeps the file paths",
        "github.search_code refuses an empty query and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_branches",
      "fingerprint": "0c850e52b1ca0b2bfa6691f1799133f58d6c1b448ce90ff80e3a298105948f88",
      "tests": [
        "github.list_branches lists the branches and marks the protected ones",
        "github.list_branches refuses a repository name that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_releases",
      "fingerprint": "634e4927f9802c26c5f21e679c87dd26d9a71135bf5952283bdc15395bf33c3e",
      "tests": [
        "github.list_releases lists the releases with their tags and draft state"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_workflow_runs",
      "fingerprint": "d0f6a616b8bfc9b2c91e395c700d9d7dbe3a4cd423e75f1ccf25c28cb8f94ed1",
      "tests": [
        "github.list_workflow_runs lists the runs and passes only a status GitHub accepts",
        "github.list_workflow_runs refuses a status GitHub would reject, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.pr_diff",
      "fingerprint": "37454ba6e0dfb4df84146cdef8f5bb605f95ae7f0b4cbb799967f63f9c8e8255",
      "tests": [
        "github.pr_diff reads the pull request first, then compares its base to its head",
        "github.pr_diff refuses rather than guessing when the pull request has no readable refs",
        "github.pr_diff caps a huge patch instead of pasting all of it"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.whoami",
      "fingerprint": "ca38436892dfabcf206dcae42f26531c2ac3ae52778e0bab3cf7627ad76ca49e",
      "tests": [
        "github.whoami names the account that is signed in, and needs no repository"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.get_issue",
      "fingerprint": "221a497a8dd325b780031a9deca495e26ce4cccf59f0d456f80ee2950bec68c7",
      "tests": [
        "github.get_issue reads one issue in full, with its labels and its state",
        "github.get_issue says when the number is a pull request, and points at the diff",
        "github.get_issue caps a huge issue body and says it was cut",
        "github.get_issue refuses a number that is not one, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.list_commits",
      "fingerprint": "174f0bb9dcdb38c81f3e97fa6397f43b803fe50241f3b8791ebf807bbb791aa8",
      "tests": [
        "github.list_commits asks for a page and filters by branch and file",
        "github.list_commits sends no filter he did not give, and reads the default branch"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.issue_comments",
      "fingerprint": "499b89e23c38848a21f91a3a4907e7d64edf60c404f78734e85c91f4a0080e4d",
      "tests": [
        "github.issue_comments lists what people said, and says whose words they are",
        "github.issue_comments caps a long thread instead of pasting all of it",
        "github.issue_comments refuses without an issue number, and calls nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.open_issue",
      "fingerprint": "75656d1e65bcf4f3c7f27ff844c2ba9a1670ecb7b5604f9112c441b8399bc9ed",
      "tests": [
        "github.open_issue creates the issue he described and assigns it to nobody",
        "github.open_issue refuses a title that is not there"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.comment",
      "fingerprint": "424dd69fe340b08a7b0b6004fd710d9fa853da84cdeb71a9a9441ae2267657f4",
      "tests": [
        "github.comment sends the issue number and the words, and nothing else",
        "github.comment refuses without an issue number"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.commit_file",
      "fingerprint": "5e4ba826c37dc418b4660bad73e2f2d79daddba19ad2d24dbb9cac0c51748a43",
      "tests": [
        "github.commit_file refuses a commit with no branch named, and calls nothing",
        "github.commit_file refuses the repository's default branch after reading it, and writes nothing",
        "github.commit_file refuses when the default branch cannot be read, instead of guessing",
        "github.commit_file commits to the working branch and names it in the request"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.open_pull_request",
      "fingerprint": "77b93a931368c0ee5b0ae13d038ebab7b8ff3df274b786d4609178f49111f9e6",
      "tests": [
        "github.open_pull_request opens it between the two branches he named, and sends nothing else",
        "github.open_pull_request sends the draft flag only when he asked for a draft",
        "github.open_pull_request refuses a missing base, a missing head, the same branch twice, or no title, and calls nothing",
        "github.open_pull_request reads it back and never calls it done on branches he did not ask for"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.merge_pr",
      "fingerprint": "bd396054df27d95be5658370610a8e11d9662752117bbe25a8b7f58ec4d38b72",
      "tests": [
        "github.merge_pr gives the pull request page and the exact command, and merges nothing"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.delete_branch",
      "fingerprint": "8f58baed8ed8b1e98383c62f835c09e11c32713a5ebca19a37d67ff8bc1b9f32",
      "tests": [
        "github.delete_branch warns that the commits do not come back"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "github.manage_secrets",
      "fingerprint": "ca57c06fd879f830493e05983635001d19ccbafbaa8a339946037c3f794c3ce9",
      "tests": [
        "github.manage_secrets never asks for the secret value and refuses a name that is not one"
      ],
      "files": [
        "families/github_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.list_events",
      "fingerprint": "5207f9eca789b75a448b1a152023b2896eea9d087722fdb8139c7d3ff28564fd",
      "tests": [
        "calendar.list_events asks his calendar for the window through the named tool"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.search_events",
      "fingerprint": "949ccc4591cf3903ef29cb464009e4878e5da82d9247fef867198d98c00805a0",
      "tests": [
        "calendar.search_events sends the words as the tool query and keeps the window"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.availability",
      "fingerprint": "b375ca58149e25d5895dd95926e7dfb72a5a071dbe8637cbb3e2568500541542",
      "tests": [
        "calendar.availability turns the busy blocks into the free time in the window"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.propose_event",
      "fingerprint": "15ec363d8b120bbb8f2a36cbdbd6a1bb63937326dad4439c8780e69a32c29890",
      "tests": [
        "calendar.propose_event proposes and never writes"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.create_event",
      "fingerprint": "ba28c9976315b3b1a9441838eec409750ef66371fbfed94c3193edd014ea701c",
      "tests": [
        "calendar.create_event refuses guests the person never named, and sends nothing",
        "calendar.create_event creates the approved event without emailing anyone",
        "calendar.create_event invites the guests he named, and only when he approved them"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.update_event",
      "fingerprint": "a2861042106142bcf0e7c3560a4d74e2fa0d305df31683e0c6d4697788166be1",
      "tests": [
        "calendar.update_event replaces the whole event through the named tool",
        "calendar.update_event refuses to run without the event it is supposed to change"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.delete_event",
      "fingerprint": "c0ce081e71c93a649af4827dffb26b19a20cf3bcc1a99adf13d4b0b9de1bbbcb",
      "tests": [
        "calendar.delete_event deletes the named event without emailing guests"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.recurring_events",
      "fingerprint": "bb30cced0b7dd4d6583853b8d02c17fcdf4a4082d4e241f8048941c6374e7165",
      "tests": [
        "calendar.recurring_events asks for the series itself, not one event per day"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "calendar.free_busy",
      "fingerprint": "458f1dcff38e03fdc4fa6692c01455482899234ef521784e9038307c6331ddee",
      "tests": [
        "calendar.free_busy asks about every calendar he named, in one query",
        "calendar.free_busy refuses rather than quietly leaving a calendar out"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.search",
      "fingerprint": "657bceb186ea5ba15c4e29528760f8742524a64915e0738bbde5603a70334bf0",
      "tests": [
        "drive.search asks his Drive for matching files only",
        "drive.search escapes a quote instead of sending a broken query"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.read_file",
      "fingerprint": "ed3294350dc042217d07d1ac19c309a3bfbdca92ad25ad3fcffc881621b0603c",
      "tests": [
        "drive.read_file exports a Google Doc as text",
        "drive.read_file refuses a binary file and points at the download skill"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.download",
      "fingerprint": "79db8eccc3f67788dc3c508bdf5eae0ea091bd2bf32e7ee12cefedd2e183867c",
      "tests": [
        "drive.download stores the bytes and returns a private link",
        "drive.download refuses in words when there is nowhere to store the file"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.search_content",
      "fingerprint": "9ce623142f76c7060df24248aafaca8e7bd73e6dffef6a9e8d3c9b9e2f79a7df",
      "tests": [
        "drive.search_content looks inside documents and never only at names"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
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
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.folder_tree",
      "fingerprint": "b53956085d0898d4a74fb745343ab6b3afc5d3d434f185402d883868d086eb56",
      "tests": [
        "drive.folder_tree stops at four levels however deep the request is"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    },
    {
      "id": "drive.file_metadata",
      "fingerprint": "b8d638d37e549b29c01ff5de89f352a5e8db98e1399c92f7c836e154ea966dae",
      "tests": [
        "drive.file_metadata reads a fixed field list and never the sharing permissions",
        "drive.file_metadata refuses without the file it is supposed to describe"
      ],
      "files": [
        "families/integrations_test.ts"
      ],
      "at": "2026-12-09T19:15:54.704Z"
    }
  ],
  "refused": [
    {
      "id": "site.build_page",
      "reason": "no_test",
      "tests": [],
      "detail": ""
    },
    {
      "id": "site.build_site",
      "reason": "no_test",
      "tests": [],
      "detail": ""
    }
  ]
};
