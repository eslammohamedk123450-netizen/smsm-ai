-- The account screen reads and revokes its own Telegram link, and the product gets one place that
-- answers "may this skill run right now".
--
-- Telegram: `telegram_links` has RLS on with no policies, so the app cannot see or revoke its own
-- row. These two functions are the narrow door: they only ever touch the caller's own row and the
-- table's policies are left exactly as they are.
--
-- Cost gate: the product launches free. A skill declares how it bills (flat or metered) and the
-- product declares which mode it is in. A metered skill in free mode is not dropped from the
-- catalog: it is shown, greyed, with the plain Arabic reason why it is locked.

-- ---------------------------------------------------------------------------------------------
-- Telegram: read your own link
-- ---------------------------------------------------------------------------------------------
create or replace function public.suly_telegram_link_self()
returns table (
  linked boolean,
  telegram_username text,
  telegram_first_name text,
  linked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_row record;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select l.telegram_username, l.telegram_first_name, l.linked_at
    into v_row
    from public.telegram_links l
   where l.user_id = v_user
     and l.revoked_at is null
   order by l.linked_at desc
   limit 1;
  if not found then
    return query select false, null::text, null::text, null::timestamptz;
    return;
  end if;
  return query select true, v_row.telegram_username, v_row.telegram_first_name, v_row.linked_at;
end;
$$;

revoke all on function public.suly_telegram_link_self() from public;
grant execute on function public.suly_telegram_link_self() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Telegram: revoke your own link (soft: the bot's own lookup ignores revoked rows)
-- ---------------------------------------------------------------------------------------------
create or replace function public.suly_telegram_unlink_self()
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_count integer := 0;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  update public.telegram_links
     set revoked_at = now()
   where user_id = v_user
     and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.suly_telegram_unlink_self() from public;
grant execute on function public.suly_telegram_unlink_self() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Cost gate: product mode and per-skill billing mode
-- ---------------------------------------------------------------------------------------------
create table if not exists public.app_settings (
  setting_key text primary key,
  setting_value text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

insert into public.app_settings (setting_key, setting_value)
values ('product_mode', 'free')
on conflict (setting_key) do nothing;

create table if not exists public.skill_billing_modes (
  skill_key text primary key,
  billing_mode text not null check (billing_mode in ('flat', 'metered')),
  -- Plain Arabic shown to the person when the skill is locked by the product mode.
  reason_ar text,
  updated_at timestamptz not null default now()
);

alter table public.skill_billing_modes enable row level security;

-- Metered: every call spends a one-time provider credit, so it stays locked while the product is
-- free. Flat: covered by a plan or capped at no cost, so it runs in the free tier.
insert into public.skill_billing_modes (skill_key, billing_mode, reason_ar) values
  ('reading.invoice_extract', 'metered', 'قراءة الفواتير بتستهلك خدمة مدفوعة لكل صورة، وبتفتح مع النسخة المدفوعة.'),
  ('reading.ocr', 'metered', 'قراءة النصوص من الصور بتستهلك خدمة مدفوعة لكل صورة، وبتفتح مع النسخة المدفوعة.'),
  ('montage.render', 'metered', 'تركيب الفيديو بيستهلك خدمة مدفوعة لكل عملية، وبيفتح مع النسخة المدفوعة.'),
  ('design.infographic', 'metered', 'توليد الإنفوجرافيك بيستهلك خدمة مدفوعة لكل صورة، وبيفتح مع النسخة المدفوعة.'),
  ('image.generate', 'metered', 'توليد الصور بيستهلك خدمة مدفوعة لكل صورة، وبيفتح مع النسخة المدفوعة.'),
  ('voice.text_to_speech', 'metered', 'الصوت بيتولّد بخدمة مدفوعة لكل حرف، وبيفتح مع النسخة المدفوعة.'),
  ('voice.transcribe', 'metered', 'تحويل الصوت لنص بيستهلك خدمة مدفوعة لكل دقيقة، وبيفتح مع النسخة المدفوعة.'),
  ('research.deep_search', 'flat', null)
on conflict (skill_key) do update
  set billing_mode = excluded.billing_mode,
      reason_ar = excluded.reason_ar,
      updated_at = now();

/** The product's mode: 'free' until the paid version exists. */
create or replace function public.suly_product_mode()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select s.setting_value from public.app_settings s where s.setting_key = 'product_mode'),
    'free'
  );
$$;

revoke all on function public.suly_product_mode() from public;
grant execute on function public.suly_product_mode() to authenticated, service_role;

/** Every skill's billing mode, for the catalog and for the app. */
create or replace function public.suly_skill_billing_modes()
returns table (skill_key text, billing_mode text, reason_ar text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select m.skill_key, m.billing_mode, m.reason_ar
    from public.skill_billing_modes m
   order by m.skill_key;
$$;

revoke all on function public.suly_skill_billing_modes() from public;
grant execute on function public.suly_skill_billing_modes() to authenticated, service_role;

/**
 * The one answer: may this skill run right now, and if not, what does the person hear.
 * `reason_ar` is null whenever `allowed` is true.
 */
create or replace function public.suly_skill_gate(p_skill_key text)
returns table (allowed boolean, billing_mode text, product_mode text, reason_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_mode text := public.suly_product_mode();
  v_billing text;
  v_reason text;
begin
  select m.billing_mode, m.reason_ar
    into v_billing, v_reason
    from public.skill_billing_modes m
   where m.skill_key = p_skill_key;
  -- An unlisted skill is flat by default: nothing declared means nothing per call is spent.
  v_billing := coalesce(v_billing, 'flat');
  if v_billing = 'metered' and v_mode <> 'paid' then
    return query select
      false,
      v_billing,
      v_mode,
      coalesce(v_reason, 'الخدمة دي بتفتح مع النسخة المدفوعة.');
    return;
  end if;
  return query select true, v_billing, v_mode, null::text;
end;
$$;

revoke all on function public.suly_skill_gate(text) from public;
grant execute on function public.suly_skill_gate(text) to authenticated, service_role;
