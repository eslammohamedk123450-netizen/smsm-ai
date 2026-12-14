-- The price question becomes a thread, on the orders that were written before
-- threads existed.
--
-- A price question and every other question the manager asks are the same thing:
-- the manager is waiting on him and nothing has started. The function now stores
-- that as a thread, but the orders already in the table carry the question in
-- their manager note with no thread, so the page had two shapes for one idea and
-- drew the older one.
--
-- This backfills those rows only: thread is null and the note carries the price
-- question. It strips the manager's name where the note repeats it, so the line
-- reads «واقف على …» and the card supplies the name once. Additive, idempotent,
-- and it never touches an order that already has a thread.

begin;

do $$
declare
  row record;
  manager_name text;
  said text;
  stripped int;
begin
  for row in
    select o.id, o.manager_note, o.created_at, c.roster
    from public.company_orders o
    join public.companies c on c.id = o.company_id
    where o.thread is null
      and o.manager_note like '%السعر النهائي كام%'
  loop
    manager_name := row.roster->'manager'->>'name';
    said := row.manager_note;
    stripped := 0;
    -- «ماهر: ماهر واقف على…» is what the first version wrote. The name belongs
    -- to the card, not to the sentence, so every leading «ماهر: » comes off.
    while manager_name is not null
      and manager_name <> ''
      and stripped < 3
      and (
        left(said, length(manager_name) + 2) = manager_name || ': '
        or left(said, length(manager_name) + 1) = manager_name || ' '
      )
    loop
      -- Both shapes the old note took: «ماهر: واقف على…» and «ماهر واقف على…».
      said := substr(said, length(manager_name) + case when left(said, length(manager_name) + 2) = manager_name || ': ' then 3 else 2 end);
      stripped := stripped + 1;
    end loop;

    update public.company_orders
    set thread = jsonb_build_object(
      'messages', jsonb_build_array(jsonb_build_object(
        'role', 'manager',
        'text', said,
        'at', to_char(row.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )),
      'awaiting', true,
      'cleared', false,
      'revision', 0
    )
    where id = row.id;
  end loop;
end $$;

commit;
