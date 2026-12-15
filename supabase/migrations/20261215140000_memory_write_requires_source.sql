-- Every row about a person names where it came from.
--
-- On 15 Dec his memory held four rows reading «طلب منّي: اليورو بكام النهاردة» and three more like
-- them, written at four in the morning while he was asleep. There was no turn behind any of them:
-- every request in that window belonged to the throwaway account aa8f2cd2, his account had none, and
-- the rows arrived anyway. They arrived because p_source_ref was nullable, so anything holding a key
-- could put a claim about him into the table with nothing behind it.
--
-- The code filter shipped in v383 closes the doors it can see. This closes the store, which is the
-- only place where "never had a source" and "had one and the conversation is gone" are still
-- different things: at read time they look the same, and treating them the same would hide the
-- facts he gave us before provenance existed.
--
-- The parameter list carries the defaults the live function has (read from
-- pg_get_function_arguments on 15 Dec). They are not decoration: `create or replace` refuses to drop
-- a default from an existing function (42P13), which is what this migration hit on its first attempt.
-- Keeping them also keeps every existing caller's call signature working.
--
-- What a source may be: a conversation id, checked by the reader against suly_conversations, or a
-- label that names the door, such as 'agent-note' for the save-note tool. What it may not be is
-- nothing.

create or replace function public.suly_memory_write(
  p_user_id uuid,
  p_content text,
  p_kind text DEFAULT 'note'::text,
  p_title text DEFAULT NULL::text,
  p_surface text DEFAULT NULL::text,
  p_source_ref text DEFAULT NULL::text,
  p_importance integer DEFAULT 3,
  p_memory_key text DEFAULT NULL::text,
  p_embedding vector DEFAULT NULL::vector,
  p_scope text DEFAULT 'person'::text,
  p_feature text DEFAULT NULL::text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_kind text;
  v_scope text;
  v_feature text;
  v_key text;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'account memory needs a user';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;
  -- The guard. Refused here rather than filtered at the read, and refused loudly: a caller that
  -- forgets its source gets an error it can see, not a row nobody can trace.
  if nullif(btrim(coalesce(p_source_ref, '')), '') is null then
    raise exception 'account memory needs a source: name the turn or the note this came from'
      using errcode = '22023';
  end if;

  v_kind := case
    when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind
    else 'note'
  end;
  v_scope := case
    when p_scope in ('person', 'conversation') then p_scope
    else 'person'
  end;
  -- A feature name that is not a slug is dropped rather than stored: an unreadable tag would load
  -- in no turn at all, which is worse than an untagged memory that always loads.
  v_feature := case
    when p_feature is null then null
    when btrim(p_feature) ~ '^[a-z0-9_]{2,40}$' then btrim(p_feature)
    else null
  end;
  v_key := coalesce(nullif(btrim(p_memory_key), ''), md5(lower(v_content)));

  insert into public.agent_memories (
    user_id, memory_key, content, kind, title, surface, source_ref,
    importance, embedding, status, scope, feature, created_at, updated_at
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), btrim(p_source_ref),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', v_scope, v_feature, now(), now()
  )
  on conflict (user_id, memory_key) do update set
    content = excluded.content,
    kind = excluded.kind,
    scope = excluded.scope,
    feature = excluded.feature,
    title = coalesce(excluded.title, public.agent_memories.title),
    surface = coalesce(excluded.surface, public.agent_memories.surface),
    source_ref = coalesce(excluded.source_ref, public.agent_memories.source_ref),
    importance = greatest(public.agent_memories.importance, excluded.importance),
    embedding = coalesce(excluded.embedding, public.agent_memories.embedding),
    status = 'active',
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$function$;
