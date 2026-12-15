// Throwaway helper for probe runs: mints a confirmed + admitted test user and returns its session
// token, or deletes the probe accounts a run names. Two calls, two jobs, never both at once.
//
// The bug this fixes: the helper used to mint a user on every call, before it ever read the delete
// list, so a run asking it to clean up got a brand new account instead. That is how probe accounts
// accumulated on the owner's project - and one of them is what stole his thread at 03:09 on 15 Dec.
const SECRET = "h7c3e91d2ab54f08";

Deno.serve(async (req) => {
  if (req.headers.get("x-probe-secret") !== SECRET) {
    return new Response(JSON.stringify({ error: "no" }), { status: 401 });
  }
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const asked = Array.isArray((body as { delete?: unknown })?.delete)
    ? ((body as { delete: unknown[] }).delete).filter((id): id is string => typeof id === "string")
    : [];
  // A call that names accounts to remove is a cleanup call: it must not mint one on the way out.
  const wantsCreate = (body as { create?: unknown })?.create === true || asked.length === 0;

  const deleted: string[] = [];
  for (const id of asked) {
    const res = await fetch(url + "/auth/v1/admin/users/" + id, { method: "DELETE", headers: admin });
    deleted.push(id + ":" + res.status);
  }
  if (!wantsCreate) return new Response(JSON.stringify({ deleted }), { headers: { "Content-Type": "application/json" } });

  const email = "probe-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12) + "@suly-test.invalid";
  const password = "Aa1!" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const created = await fetch(url + "/auth/v1/admin/users", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const createdBody = await created.json().catch(() => ({}));

  const signed = await fetch(url + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ email, password }),
  });
  const session = await signed.json().catch(() => ({}));

  // The account has to be admitted or every turn answers 403 admission_required: an uninvited
  // account must not spend his provider keys, and that rule applies to this probe too.
  const uid = (session as any)?.user?.id ?? (createdBody as any)?.id ?? null;
  let admitted: unknown = null;
  if (uid) {
    const patched = await fetch(url + "/rest/v1/suly_profiles?id=eq." + uid, {
      method: "PATCH",
      headers: { ...admin, Prefer: "return=representation" },
      body: JSON.stringify({ admitted_at: new Date().toISOString() }),
    });
    const rows = await patched.json().catch(() => []);
    admitted = { status: patched.status, rows: Array.isArray(rows) ? rows.length : 0 };
    if (!Array.isArray(rows) || rows.length === 0) {
      const inserted = await fetch(url + "/rest/v1/suly_profiles", {
        method: "POST",
        headers: { ...admin, Prefer: "return=representation" },
        body: JSON.stringify({ id: uid, email, admitted_at: new Date().toISOString() }),
      });
      const insRows = await inserted.json().catch(() => []);
      admitted = {
        status: patched.status,
        rows: 0,
        insert_status: inserted.status,
        inserted: Array.isArray(insRows) ? insRows.length : 0,
      };
    }
  }

  return new Response(
    JSON.stringify({
      email,
      user_id: uid,
      access_token: (session as any)?.access_token ?? null,
      created_status: created.status,
      signin_status: signed.status,
      admitted,
      deleted,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
});
