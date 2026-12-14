# The 49 adopted keys: what each service does, and where it is spent

Status: 2026-12-14. Every one of the 17 services below was adopted into the vault with a use
ceiling. This page says, in one line each, what the service buys and whether a code path spends it
today. "Wired" means a request exists that will use the key; "spare" means the key is healthy and
capped but nothing calls it yet; "duplicate" means something already in the product does the same job
and a second path would be a second thing to keep working.

## One line per service

| service | keys | what it does | what it gives Solina | state |
| --- | --- | --- | --- | --- |
| speechify | 11 | text to speech | speaks an answer aloud in the Arabic voice when he asks to hear it | wired: `speechOut`, all keys rotate |
| deepgram | 3 | speech to text | hears a voice note when the first transcriber is out of quota | wired: `speechIn`, second provider |
| assemblyai | 1 | speech to text, async jobs | the third transcriber for the same voice note | wired: `speechIn`, third provider |
| gladia | 3 | speech to text, async jobs | the same job again on another account | spare: no adapter yet |
| groq | 1 | fast chat models and Whisper | the primary voice-note transcriber, and a chat provider when its key is in the vault | wired: `speechIn` first, model fallback |
| tavily | 2 | web search API | research answers with real sources, and live-fact answers in chat | wired: `search`, primary |
| exa | 2 | semantic web search | search keeps working when Tavily's credits run out | wired: `search`, second provider |
| firecrawl | 3 | page scraping for JavaScript pages | reads the pages a plain fetch comes back empty on | wired: `crawl`, all keys rotate |
| openrouter | 4 | one gateway to many models | chat keeps answering when the main gateway key fails | wired: model fallback |
| gemini | 1 | Google's models | the same fallback lane | wired: model fallback |
| agnes | 1 | image generation | the pictures he asks for | wired: `image` |
| openverse | 4 | search of openly licensed images | a usable photo without spending an image generation | duplicate: needs no key at all |
| voyage | 7 | text embeddings | better semantic memory and cache | not wired: 1024/2048-dimension vectors, the tables are 1536 |
| pinecone | 2 | hosted vector database | a second vector store | duplicate: the product already has pgvector |
| imagekit | 1 | image CDN and resizing | faster image delivery | duplicate: media already lives in Supabase Storage |
| resend | 2 | transactional email | mail sent from Solina's own address | ready, not live: `_shared/email_send.ts` sends one message to one address, and the sending subdomain on suly.cloud still has to be verified |
| sentry | 1 | error tracking | a report when a function crashes | not wired: the key's form (DSN or token) is unconfirmed |

## How a key is spent now

`service_keys.ts` holds one family per job (search, crawl, image, speech out, speech in, models) and
`serviceKeyChain` walks every key the person has for that family: the family's fixed names first,
then every adopted slot whose name starts with the service (`speechify-solina-2`), least used first,
then the function's environment. A key is resolved only when it is about to be spent, so eleven keys
are one resolution per failure, not eleven up front. The vault's own ceiling and grant decide whether
a use happens at all: a spent ceiling moves the chain to the next key.

Two families fan out across providers rather than accounts: `speechIn` (Groq, then Deepgram, then
AssemblyAI) and `search` (Tavily, then Exa). A provider the caller has no adapter for is dropped
before its key is spent, which is why the three Gladia keys cost nothing today.

Mail is its own family (`mail`, the `resend` slot) and is resolved only by `sendMail`: one message,
one address, a sender fixed by configuration so an agent can never mail as somebody else on the
domain. It is wired but not reachable until the sending domain is verified, because until then the
provider refuses every delivery.

The model path reads the vault only when the rotation registry has no live key for that provider
(`vault_provider_key.ts`). A vault key carries no registry id, so a failed call with one never marks
a platform key unhealthy and never moves a pointer.
