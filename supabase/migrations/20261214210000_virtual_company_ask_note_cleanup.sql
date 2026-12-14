-- The manager's note on the old price questions still repeats his name.
--
-- The thread was cleaned when the backfill gave those orders a thread, but the
-- card that is live today prints `manager_note`, not the thread, so it still
-- reads «ماهر: ماهر واقف على…». The name belongs to the card, not to the
-- sentence: this strips every leading «ماهر: » from the notes that carry the
-- price question, and leaves every other note alone.
--
-- Data only, idempotent, no schema change. Running it twice changes nothing the
-- second time because the second pass finds no name left to strip.

begin;

do $$
declare
  row record;
  manager_name text;
  said text;
  stripped int;
begin
  for row in
    select o.id, o.manager_note, c.roster
    from public.company_orders o
    join public.companies c on c.id = o.company_id
    where o.manager_note like '%السعر النهائي كام%'
  loop
    manager_name := row.roster->'manager'->>'name';
    if manager_name is null or manager_name = '' then
      continue;
    end if;
    said := row.manager_note;
    stripped := 0;
    -- Every leading form of the name comes off - «ماهر: » and «ماهر » both,
    -- because the old note wrote it twice in a row: «ماهر: ماهر واقف على…».
    -- One «ماهر: » goes back in front at the end, so the card shows the name once.
    loop
      if left(said, length(manager_name) + 2) = manager_name || ': ' then
        said := substr(said, length(manager_name) + 3);
        stripped := stripped + 1;
      elsif left(said, length(manager_name) + 1) = manager_name || ' ' then
        said := substr(said, length(manager_name) + 2);
        stripped := stripped + 1;
      else
        exit;
      end if;
      exit when stripped >= 4;
    end loop;
    if stripped = 0 then
      continue;
    end if;
    update public.company_orders
    set manager_note = manager_name || ': ' || said
    where id = row.id;
  end loop;
end $$;

commit;
