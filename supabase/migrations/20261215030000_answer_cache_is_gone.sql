-- The answer cache is removed, code and functions together.
--
-- It stored finished answers in ai_response_cache and served one back as if it were this turn's, up
-- to a day old, with nothing in the message saying so. The code went first (ai-router v365): the
-- import, the plan/lookup/serve block, the store call, the rememberAnswer closure, the module and
-- its tests. This drops what the code called, so nothing can write or read those rows again.
--
-- The table itself stays. ai_response_cache is shared: the semantic cache (suly_semantic_cache_*)
-- and turn learning also read and write it, and they are a separate feature with their own
-- readers. Only the rows this cache wrote are deleted, identified by the marker its store put on
-- every one of them: metadata.cache_version = 'v1'.
--
-- ai_cache_events and its ai_cache_savings view also stay. They are the measurement - hits, misses
-- and skips - not the cache, and a measurement is not deleted without the owner saying so.
drop function if exists public.suly_answer_cache_lookup(uuid, text, text, text);
drop function if exists public.suly_answer_cache_store(uuid, text, text, text, text, text, text, text, integer, jsonb);
drop function if exists public.suly_answer_cache_hit(uuid);
drop function if exists public.suly_answer_cache_purge();

delete from public.ai_response_cache
where metadata ->> 'cache_version' = 'v1';
