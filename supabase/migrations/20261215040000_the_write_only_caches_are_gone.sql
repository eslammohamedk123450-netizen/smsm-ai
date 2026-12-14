-- The two write-only caches are removed: quick replies, and turn learning's semantic store.
--
-- Quick replies: the reader (lookupQuickReply) had no callers left, so the store kept writing rows
-- nothing would ever read. 12 rows in suly_quick_replies, last written 13 Dec.
--
-- The semantic cache: turn learning wrote a second copy of the answer keyed by prompt hash and an
-- embedding, and since the answer cache's serving block left in ai-router v365 nothing reads it
-- either. It never got an embedding on this path (no provider serves one), so it stored almost
-- nothing: the two rows in ai_response_cache carrying its signature are from 11 Dec.
--
-- The code went first (ai-router v366): both modules and their tests, both call sites, and both
-- steps in turn learning. This drops what they called.
--
-- ai_response_cache itself stays, empty. It is the table 013 created for the global semantic cache
-- and it holds no rows once the two below are deleted; dropping a table is a schema decision, not
-- part of removing a cache, and it is worth one look before it goes.
drop function if exists public.suly_quick_reply_lookup(uuid, text);
drop function if exists public.suly_quick_reply_store(uuid, text, text, text, integer);

drop table if exists public.suly_quick_replies;

drop function if exists public.suly_semantic_cache_lookup(text, public.vector, uuid, double precision, integer, boolean);
drop function if exists public.suly_semantic_cache_store(text, text, uuid, text, text, text, public.vector, text, text, text, text, text, integer, jsonb);
drop function if exists public.suly_semantic_cache_hit(uuid);
drop function if exists public.suly_semantic_cache_stats(text);
drop function if exists public.suly_semantic_cache_purge(text, boolean);

delete from public.ai_response_cache;
