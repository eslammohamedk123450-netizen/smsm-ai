-- The two accounts our own probes sign in as, admitted the way an invite would admit them.
--
-- The router now refuses an account whose `admitted_at` is null, on the server, because that is where
-- the owner's keys are spent. Both of these are ours: they exist to test sign-in and the lanes, they
-- are on reserved domains, and they have been unadmitted since the day they were created. Admitting
-- them here is data, not an exception inside the guard: a reserved-domain carve-out in the predicate
-- would be a second rule about who is admitted, and the first stranger on a lookalike domain would
-- inherit it.
--
-- A probe account created after this migration needs its own line like these two. That is the point of
-- admitting accounts rather than exempting domains.

update public.suly_profiles p
   set admitted_at = coalesce(p.admitted_at, now())
  from auth.users u
 where u.id = p.id
   and p.admitted_at is null
   and u.email in (
     'probe-tool-1796777652@example.com',
     'lane3-probe-20261210@smsm-ai.example'
   );
