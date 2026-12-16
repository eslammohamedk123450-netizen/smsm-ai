-- The citation survives a line break in his message.
--
-- 20261216140000_memory_citation was applied at 13:47 on 16 Dec, before anyone had run a turn through
-- it, so this is a second migration rather than an edit to that one: an applied migration is a record
-- of what the database actually ran, and rewriting it would leave the file and the ledger disagreeing
-- about the same name.
--
-- The defect it fixes: the excerpt was required to be in the message literally, and the judgement's
-- span arrives with its whitespace already folded - a span that crosses a line break in his message
-- cannot be reproduced by a model that never sees the line break. The lookup then refused it and the
-- citation was dropped in silence, which is the worst shape a check can have: the row is written, the
-- reference is missing, and nothing says so.
--
-- The fix is one added condition, not a relaxation: the excerpt is in the message either literally, or
-- in the message with its runs of whitespace folded to a single space. Both are checkable by anyone
-- reading the row, and the excerpt is still stored exactly as it arrived - never rewritten into the
-- folded form, so a reader is not shown words that are not in the message.
--
-- Rollback: supabase/rollbacks/20261216141000_memory_citation_whitespace_rollback.sql puts the
-- literal-only comparison back.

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
  -- The message is not there, or it is not this account's: not a source.
  if v_owner is null or v_owner <> p_user_id then
    return;
  end if;
  message_id := p_message_id;
  if v_excerpt = '' then
    return;
  end if;
  if char_length(v_excerpt) >= 2
     and char_length(v_excerpt) <= 400
     and v_excerpt <> btrim(coalesce(v_message, ''))
     and v_excerpt not like '[رسالة صوتية%'
     and (
       position(v_excerpt in coalesce(v_message, '')) > 0
       or position(v_excerpt in regexp_replace(coalesce(v_message, ''), '\s+', ' ', 'g')) > 0
     )
  then
    excerpt := v_excerpt;
  end if;
  return;
end;
$fn$;

revoke all on function public.suly_memory_citation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.suly_memory_citation(uuid, uuid, text) to service_role;
