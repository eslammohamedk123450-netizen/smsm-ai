import { createAccountDirectory } from "./account.ts";
import { assertEquals } from "./test_support.ts";

const options = {
  supabaseUrl: "https://project.supabase.co",
  serviceRoleKey: "key",
};

Deno.test("the account name comes from suly_profiles, not from Telegram", async () => {
  const seen: string[] = [];
  const directory = createAccountDirectory({
    ...options,
    fetchImpl: (input) => {
      seen.push(String(input));
      return Promise.resolve(Response.json([{ full_name: "  سمسم  " }]));
    },
  });
  assertEquals(await directory.displayName("user-1"), "سمسم");
  assertEquals(seen.length, 1);
  assertEquals(seen[0].includes("/rest/v1/suly_profiles?id=eq.user-1"), true);
  assertEquals(seen[0].includes("select=full_name"), true);
});

Deno.test("the lookup is remembered for the isolate", async () => {
  let calls = 0;
  const directory = createAccountDirectory({
    ...options,
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(Response.json([{ full_name: "Admin" }]));
    },
  });
  await directory.displayName("user-1");
  await directory.displayName("user-1");
  assertEquals(calls, 1);
});

Deno.test("an account with no name, or a failed lookup, greets without one", async () => {
  const empty = createAccountDirectory({
    ...options,
    fetchImpl: () => Promise.resolve(Response.json([{ full_name: "   " }])),
  });
  assertEquals(await empty.displayName("user-1"), null);

  const broken = createAccountDirectory({
    ...options,
    fetchImpl: () => Promise.resolve(new Response("nope", { status: 500 })),
  });
  assertEquals(await broken.displayName("user-1"), null);
});
