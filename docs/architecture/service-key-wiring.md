# The 121 adopted keys: 59 services, what each one buys, and where it is spent

Status: 2026-12-14. 121 keys across 59 services are adopted into the vault with a use ceiling each;
the adopting lane reports 76 live, 8 dead and discarded, 37 not yet tested. This page says in one
line what each service buys and whether a code path spends it. "Wired" means a request exists that
will use the key. "Spare" means the key is healthy and capped but nothing calls it yet. "Duplicate"
means something already in the product does the same job, and a second path would be a second thing
to keep working. "Unidentified" means I could not establish what the key is for, and I would rather
say so than describe a vendor I have not checked.

## Voice in (a recording becomes words)

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| groq | 1 | fast models and Whisper | the primary voice-note transcriber | wired, first |
| deepgram | 3 | speech to text, one request | hears the note when the first transcriber is out of quota | wired, second |
| assemblyai | 1 | speech to text, async jobs | the third transcriber | wired, third |
| gladia | 3 | speech to text, async jobs | the same job on other accounts | spare: no adapter, skipped before a key is spent |
| rev-ai | 1 | paid, high-accuracy transcription | a careful transcript when the free lanes disagree | spare: same adapter shape as assemblyai |
| sarvam | 1 | Indic speech and language models | nothing for Arabic and Egyptian today | spare, low value here |

## Voice out (words become a recording)

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| speechify | 11 | text to speech | answers out loud in the Arabic voice when he asks to hear it | wired, all 11 rotate |
| murf | 5 | text to speech, studio voices | a second voice if the first account is out of characters | spare: needs a voice id chosen per language |
| boson | 1 | live conversation, speech, talking-avatar video | a spoken or on-camera answer | spare, heavier than chat needs |

## Search, pages and screens

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| tavily | 2 | web search API | research with real sources, live facts in chat | wired, primary |
| exa | 2 | semantic web search | search keeps working when Tavily's credits run out | wired, second |
| jina-ai | 1 | page reader, search, embeddings | clean page text without a browser, and a cheaper read than Firecrawl | spare: next best after the two above |
| firecrawl | 3 | scraping of JavaScript pages | reads pages a plain fetch comes back empty on | wired, all keys rotate |
| crawl4ai-cloud | 1 | crawling service | many pages of one site at once | spare |
| microlink | 1 | link metadata and screenshots | a card for a link he sends | spare |
| screenshotone | 3 | screenshots of any URL | before/after shots of his sites without a browser lease | spare, and the one I would wire next for site work |
| html-css-to-image | 2 | renders HTML to an image | a card or a poster from markup | spare |
| ocr-space | 3 | OCR of images and PDFs | text out of a scanned page | spare |
| ocrrouter | 2 | routes OCR to several engines | the same, with a second engine to fall back to | spare |
| unstructured | 2 | document parsing | tables and sections out of a PDF or Word file | spare |
| llamaparse | 1 | document parsing with a model | the same, when layout matters | spare |
| pdfshift | 1 | HTML to PDF | a report or invoice as a PDF file | spare |

## Models (the chat itself)

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| model-gateway (Gatia/Luna) | 1 | the gateway chat runs on today | every ordinary answer | wired |
| openrouter | 4 | one key to many models | chat keeps answering when the gateway key fails | wired, fallback |
| gemini | 7 | Google's models | the same fallback lane, seven accounts of it | wired, fallback |
| mistral | 1 | Mistral's models | a fallback model with a European host | spare |
| cohere | 5 | Cohere's models and reranking | fallback models, and better ordering of search results | spare |
| huggingface | 1 | hosted inference | open models on demand, including image models | spare |
| siliconflow | 1 | model hosting | the same, on another account | spare |
| deapi | 1 | cheap inference for open models | the same | spare |
| tokenharbor | 6 | a router speaking both OpenAI and Anthropic shapes | six more chat accounts behind one key each | spare: needs a provider row |
| harbor | 2 | an AI API gateway | the same | spare: needs a provider row |
| evolink | 1 | multimodal gateway, async for media | models plus media jobs behind one key | spare |
| phaseo | 1 | a model gateway (its docs describe a gateway API) | the same | spare, shape unverified |

## Images and graphics

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| agnes | 1 | image generation | the pictures he asks for | wired |
| piapi | 1 | media model API (image and video models) | a second image model, and video generation | spare |
| bannerbear | 1 | templates to images | a branded card from a template, no design each time | spare |
| orshot | 2 | templates to image, PDF and video | the same, with video in the template | spare |
| tinypng | 1 | image compression | smaller files before they are sent or stored | spare, cheap and safe to wire |
| openverse | 4 | search of openly licensed images | a usable photo without spending a generation | duplicate: the API needs no key at all |
| imagekit | 1 | image CDN and resizing | faster image delivery | duplicate: media already lives in Supabase Storage |

## Video and music

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| creatomate | 1 | templates to video | a reel or a promo from a template | spare |
| opusclip | 1 | long video to short clips | clips out of a long recording | spare |
| jamendo | 2 | openly licensed music library | background music for a video | spare |
| freesound | 1 | openly licensed sound effects | effects for a montage | spare |
| soundza | 1 | sound-effect API | the same | spare |
| musicapi | 1 | generated music, vocal or instrumental | a soundtrack that does not exist yet | spare |
| doseedo | 1 | music generation from notes | the same | spare |

## Memory and retrieval

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| voyage | 7 | text embeddings | better semantic memory and cache | not wired: 1024/2048-dimension output, the tables are 1536 |
| pinecone | 2 | hosted vector database | a second vector store | duplicate: the product already has pgvector |
| mixedbread | 1 | embeddings and reranking | better ordering of what memory returns | spare: same dimension question as voyage |

## Files, mail, notifications, ops

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| cloudconvert | 1 | converts between file formats | any format in, the format he asked for out | spare |
| onlinecompiler | 1 | runs code in 46 languages | a snippet actually executed, with its output | spare |
| sandscale | 1 | cloud boxes for agent workloads | long jobs (montage rendering) off the function limits | spare: infrastructure, not a feature |
| resend | 2 | transactional email | mail from Solina's own address | ready, not live: `_shared/email_send.ts`, waiting on the verified `send.solina.suly.cloud` |
| lettr | 1 | another email sender | the same | duplicate of resend: one mail path is enough |
| airsignal | 1 | push notifications | a notification on his phone, once the app ships | spare |
| sentry | 1 | error tracking | a report when a function dies | wired, inert until the key proves it ingests: `_shared/error_report.ts` sends one code per failure (no message text, no identifiers, ten a minute at most), and `sentry-selftest` answers whether the stored value is a DSN at all |
| instabox | 1 | parcel lockers in the Nordics | nothing for a chat assistant in Egypt | not wired: looks mislabelled, worth checking with the lane |
| verbier | 2 | unidentified | nothing I can name | not wired: I could not establish the vendor |

## How a key is spent now

`service_keys.ts` holds one family per job (search, crawl, image, speech out, speech in, models,
mail) and `serviceKeyChain` walks every key the person has for that family: the family's fixed names
first, then every adopted slot whose name or label starts with the service (`speechify-solina-2`),
least used first, then the function's environment. A key is resolved only when it is about to be
spent, so eleven keys are one resolution per failure, not eleven up front. The vault's own ceiling
and grant decide whether a use happens at all: a spent ceiling moves the chain to the next key.

Two families fan out across providers rather than accounts: `speechIn` (Groq, then Deepgram, then
AssemblyAI) and `search` (Tavily, then Exa). A provider the caller has no adapter for is dropped
before its key is spent, which is why the Gladia, Rev and Murf keys cost nothing today.

The model path reads the vault only when the rotation registry has no live key for that provider
(`vault_provider_key.ts`). A vault key carries no registry id, so a failed call with one never marks
a platform key unhealthy and never moves a pointer.

## What I would wire next, in order

1. screenshotone (3 keys) — the before/after shots every site change needs, without a browser lease.
2. jina-ai — page reading that costs less than Firecrawl, in front of it in the read path.
3. tinypng — one call before an image is sent or stored; small, safe, visible.
4. cloudconvert and pdfshift — the formats he asks for, from files he already sends.
5. cohere and mistral — two more fallback model accounts, once the provider rows exist.
6. murf — a second Arabic voice, if the Speechify accounts ever run dry.

## What I would not wire at all, and why

- pinecone, imagekit, openverse, lettr: the product already does the job (pgvector, Supabase
  Storage, a keyless image search, one mail path). A second path is a second thing to break.
- voyage, mixedbread: real quality, wrong shape today. The vector columns are 1536-dimensional and
  these models output 1024 or 2048, so the work is a schema change plus a re-embed of every row.
- instabox, verbier: I could not establish what they do. A key I cannot describe is not a capability.

## When it is busy, and what it costs at the margin

Every request now goes through a distributor (`request_distributor.ts`) that ranks the person's keys
for the family by how far each one is from its own published ceiling, and picks the furthest. What is
known is in `service_limits.ts`, with the source URL and the date it was checked for every number; a
provider that publishes nothing gets `null` and a note, never an invented number. The vault's own use
ceiling is part of the ranking, so a key that is close to its allowance loses to one that is not.

- **تفريغ الرسايل الصوتية** — Groq takes it first (20 requests a minute, 2,000 a day, and 7,200 audio
  seconds an hour on the free tier, verified 2026-12-14). When Groq's minute is full or its day is
  spent, the next voice note goes to Deepgram, then to AssemblyAI (5 transcriptions at once on the
  free account). Nothing in that order adds a charge: all three accounts already exist, and the
  margin is zero while the free allowances last.
- **البحث في الويب** — Tavily (100 requests a minute on the free plan) and Exa (10 a second on the
  free plan) carry it between them, and the one that is furthest from its ceiling takes the request.
  The keyless news feed stays behind both as the last resort. The margin is one Tavily credit per
  search once the monthly free credits are gone; nothing here turns on a paid plan.
- **قراءة الصفحات** — a plain fetch first, which costs nothing. Firecrawl is only asked when the page
  comes back too thin to read, and its per-plan limits are not published as numbers, so they are
  recorded as unknown rather than guessed.
- **الكلام بصوت** — the eleven Speechify keys take turns, so a busy minute is eleven accounts wide
  instead of one. The margin is characters, which the plan already paid for.
- **توليد الصور** — one Agnes key, no published limit, so no number is assumed. One generation per
  request, as before.

Two honest limits on this. The ledger that counts uses is per isolate: two isolates do not see each
other's counts, and the durable ceiling is the vault's own uses count, which every isolate does see.
And a provider whose limits are unknown is ranked by the vault ceiling alone, which is the only true
number available for it.
