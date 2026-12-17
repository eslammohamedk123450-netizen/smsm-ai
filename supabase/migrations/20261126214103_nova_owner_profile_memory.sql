-- 20261126214103_nova_owner_profile_memory.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_owner_profile_memory (;

user_id uuid primary key,;

profile_text text not null default '',;

updated_at timestamptz not null default now(),;

constraint nova_owner_profile_memory_profile_length check (char_length(profile_text) <= 12000);

);

alter table public.nova_owner_profile_memory enable row level security;

revoke all on public.nova_owner_profile_memory from anon, authenticated, public;

grant all on public.nova_owner_profile_memory to service_role;

insert into public.nova_owner_profile_memory (user_id, profile_text);

values (;

'f980820b-f59d-453c-9df8-2b9afc695c74',;

'الاسم: إسلام محمد البدوي. إسلام هو مالك NOVA ومديرها ومطوّرها وصاحب المشروع. إسلام مؤسس/صاحب شركة Suly-Technologies ويعمل على بناء منتجات وبرمجيات تحت علامته. يتعلم البرمجة تدريجيًا ويركز على تطوير التطبيقات والمواقع والأنظمة والألعاب واستخدام أدوات الذكاء الاصطناعي. من مشاريعه وعلاماته: SULY / Suly AI، وNOVA Desk Robot، ومشاريع تعليمية وتقنية وألعاب. يفضّل التواصل بالعربية المصرية، والشرح العملي المباشر خطوة بخطوة، وعدم الادعاء بتنفيذ شيء لم يتم التحقق منه. عند التعامل مع إسلام، اعتبره المالك وصاحب القرار النهائي، ولا تكشف مفاتيح API أو كلمات المرور أو رموز الجلسات له في نص المحادثة ولا تخزنها في الذاكرة.';

);

on conflict (user_id) do update set profile_text = excluded.profile_text, updated_at = now();
