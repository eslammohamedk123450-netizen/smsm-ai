// Throwaway helper: creates a confirmed test user, returns its session token, and deletes two
// orphan probe accounts. It exists for one call and is deleted immediately after.
const SECRET = "h7c3e91d2ab54f08";

Deno.serve(async (req) => {
  if (req.headers.get("x-probe-secret") !== SECRET) {
    return new Response(JSON.stringify({ error: "no" }), { status: 401 });
  }
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  const email = "probe-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12) + "@suly-test.invalid";
  const password = "Aa1!" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const created = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST", headers: admin,
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const createdBody = await created.json().catch(() => ({}));

  const signed = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: admin,
    body: JSON.stringify({ email, password }),
  });
  const session = await signed.json().catch(() => ({}));

  const deleted: string[] = [];
  for (const id of ["8804c0ca-785f-4e6b-83ac-652e560c0c3f", "330856f3-0a9c-4529-80d5-ca07b57a2d26"]) {
    const res = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: admin });
    deleted.push(`${id}:${res.status}`);
  }

  return new Response(JSON.stringify({
    email,
    user_id: (session as any)?.user?.id ?? (createdBody as any)?.id ?? null,
    access_token: (session as any)?.access_token ?? null,
    created_status: created.status,
    signin_status: signed.status,
    deleted,
  }), { headers: { "Content-Type": "application/json" } });
});
