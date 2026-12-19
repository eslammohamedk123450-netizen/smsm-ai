-- suly_service_get_model_health_check_token() returns a value out of vault.decrypted_secrets, and it
-- was granted to PUBLIC - so `anon` and `authenticated` both held EXECUTE. What actually stopped
-- them was the function's first line: `if coalesce(auth.role(), '') <> 'service_role' then raise`.
-- The guard was doing the work and the grant was decoration - the same shape as the RLS tables that
-- looked safe because a policy happened to be missing.
--
-- Measured 19 Dec 2026: acl = `=X/postgres,postgres=X/postgres,service_role=X/postgres`, anon=true,
-- authenticated=true, and the body refuses anything that is not service_role. Revoking PUBLIC
-- changes nothing for the callers that work and removes the standing invitation.
revoke execute on function public.suly_service_get_model_health_check_token() from public;

do $grants$
begin
  if has_function_privilege('anon', 'public.suly_service_get_model_health_check_token()', 'execute')
     or has_function_privilege('authenticated', 'public.suly_service_get_model_health_check_token()', 'execute') then
    raise exception 'a client role can still execute the health-check token function';
  end if;
  if not has_function_privilege('service_role', 'public.suly_service_get_model_health_check_token()', 'execute') then
    raise exception 'service_role lost the health-check token function';
  end if;
end;
$grants$;
