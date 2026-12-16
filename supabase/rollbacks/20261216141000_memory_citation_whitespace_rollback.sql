-- Rollback for 20261216141000_memory_citation_whitespace.
--
-- Puts the lookup back to the literal-only comparison that 20261216140000_memory_citation created.
-- Rolling this back re-opens the silent drop: a span that crosses a line break in his message stops
-- verifying, so the fact is still written and its citation is not.

begin;

create or replace function public.suly_memory_citation(
  p_user_id uuid,
  p_message_id uuid,
  p_excerpt text,
  out message_id uuid,
  out excerpt text
)
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_owner uuid;
  v_message text;
  v_excerpt text := btrim(coalesce(p_excerpt, ''));
begin
  if p_user_id is null or p_message_id is null then
    return;
  end if;
  select m.user_id, m.content into v_owner, v_message
    from public.suly_messages m
   where m.id = p_message_id;
  if v_owner is null or v_owner <> p_user_id then
    return;
  end if;
  message_id := p_message_id;
  if v_excerpt = '' then
    return;
  end if;
  if char_length(v_excerpt) >= 2
     and char_length(v_excerpt) <= 400
     and position(v_excerpt in coalesce(v_message, '')) > 0
     and v_excerpt <> btrim(coalesce(v_message, ''))
     and v_excerpt not like '[رسالة صوتية%'
  then
    excerpt := v_excerpt;
  end if;
  return;
end;
$fn$;

revoke all on function public.suly_memory_citation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.suly_memory_citation(uuid, uuid, text) to service_role;

commit;
