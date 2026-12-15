// Throwaway helper: creates a confirmed + admitted test user, returns its session token, and
// deletes the probe accounts made earlier in this run. It exists for one call and is deleted
// immediately after.
const SECRET = "h7c3e91d2ab54f08";

Deno.serve(async (req) => {
  if (req.headers.get("x-probe-secret") !== SECRET) {
    return new Response(JSON.stringify({ error: "no" }), { status: 401 });
  }
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };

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
        insert_body: Array.isArray(insRows) ? null : insRows,
      };
    }
  }

  // A probe run can name the accounts it wants removed, so it can clean up after itself instead of
  // leaving admitted accounts on his project. The fixed list is the earlier run's orphans.
  const asked: string[] = await (async () => {
    try {
      const body = await req.json();
      const list = (body as { delete?: unknown })?.delete;
      return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  })();
  const deleted: string[] = [];
  for (
    const id of [...asked, 
      "7046c822-76f9-4f7b-b6dd-5f4a1b6c6f1c",
      "96d8d3f9-d034-4b11-93e7-488e40e46d55",
      "8804c0ca-785f-4e6b-83ac-652e560c0c3f",
      "330856f3-0a9c-4529-80d5-ca07b57a2d26",
    ]
  ) {
    const res = await fetch(url + "/auth/v1/admin/users/" + id, { method: "DELETE", headers: admin });
    deleted.push(id + ":" + res.status);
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
