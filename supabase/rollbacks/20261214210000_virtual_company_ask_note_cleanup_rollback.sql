-- Undo the note cleanup: put the manager's name back where it was repeated.
-- The text it restores is the old shape «ماهر: ماهر واقف على…», so a rollback
-- returns the row to exactly what it read before, doubled name included.

begin;

do $$
declare
  row record;
  manager_name text;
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
    if left(row.manager_note, length(manager_name) + 2) <> manager_name || ': ' then
      continue;
    end if;
    update public.company_orders
    set manager_note = manager_name || ': ' || row.manager_note
    where id = row.id;
  end loop;
end $$;

commit;
