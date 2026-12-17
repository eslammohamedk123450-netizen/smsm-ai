-- 20261128090749_fix_nova_speech_vault_secret_replacement.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

CREATE OR REPLACE FUNCTION public.nova_store_api_secret(p_name text, p_secret text);

RETURNS uuid;

LANGUAGE plpgsql;

SECURITY DEFINER;

SET search_path TO '';

AS $function$;

DECLARE;

v_secret_id uuid;

v_name text := left(coalesce(p_name, 'NOVA provider key'), 100);

BEGIN;

if p_secret is null or length(p_secret) < 8 or length(p_secret) > 4096 then;

raise exception 'Invalid API key';

end if;

select id into v_secret_id;

from vault.secrets;

where name = v_name;

limit 1;

if v_secret_id is not null then;

perform vault.update_secret(v_secret_id, p_secret, v_name, 'NOVA provider API credential', null);

return v_secret_id;

end if;

select vault.create_secret(p_secret, v_name, 'NOVA provider API credential');

into v_secret_id;

return v_secret_id;

END;

$function$;
