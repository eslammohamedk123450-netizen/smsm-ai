import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fileRefs, objectUrlFor, stripFileRef } from "./files.ts";

const BASE = "https://project.supabase.co/storage/v1/object/suly-media";
const OWNER = "user-1";
const KEY = "user-1/skills/chat/abc/خطة.docx";

Deno.test("a file handed over by path resolves to the object the answer named", () => {
  const answer = `الملف جاهز: خطة.docx\n[خطة.docx](solina-file:${encodeURIComponent(KEY)})`;
  const refs = fileRefs(answer, BASE, "", OWNER);
  assertEquals(refs.length, 1);
  // The key comes from the answer, never rebuilt from the name.
  assertEquals(refs[0].url, `${BASE}/user-1/skills/chat/abc/${encodeURIComponent("خطة.docx")}`);
  assertEquals(refs[0].name, "خطة.docx");
  assertEquals(refs[0].source, `solina-file:${encodeURIComponent(KEY)}`);
});

Deno.test("a reference that climbs out of its own prefix is refused", () => {
  assertEquals(objectUrlFor("solina-file:..%2F..%2Fetc%2Fpasswd", BASE), null);
  assertEquals(objectUrlFor("solina-file:%2Fetc%2Fpasswd", BASE), null);
  assertEquals(objectUrlFor("solina-file:", BASE), null);
  assertEquals(objectUrlFor("solina-file:not%ZZ", BASE), null);
});

Deno.test("a link to somebody else's page is not a file", () => {
  const refs = fileRefs("شوف ده: [مقال](https://example.com/article)", BASE, "project.supabase.co", OWNER);
  assertEquals(refs.length, 0);
});

Deno.test("a signed storage link is used as it is", () => {
  const signed = "https://project.supabase.co/storage/v1/object/sign/suly-media/user-1/%D9%81.pdf?token=abc";
  const refs = fileRefs(`[دليل.pdf](${signed})`, BASE, "project.supabase.co", OWNER);
  assertEquals(refs.length, 1);
  assertEquals(refs[0].url, signed);
  assertEquals(refs[0].name, "دليل.pdf");
});

Deno.test("stripping leaves the name and removes the reference", () => {
  const source = `solina-file:${encodeURIComponent(KEY)}`;
  const answer = `الملف جاهز: خطة.docx\n[خطة.docx](${source})`;
  const refs = fileRefs(answer, BASE, "", OWNER);
  const stripped = stripFileRef(answer, refs[0]);
  assertEquals(stripped.includes("solina-file:"), false);
  assertEquals(stripped.includes("خطة.docx"), true);
});

Deno.test("a key outside the owner's prefix is refused, on both branches", () => {
  // The read is service-role and bypasses row-level security, so this is the only thing standing
  // between one account's chat and another account's file. Climbing sideways counts as climbing out.
  const victim = "user-2/skills/skills/u2/secret.pdf";
  assertEquals(fileRefs(`[x.pdf](solina-file:${encodeURIComponent(victim)})`, BASE, "", OWNER).length, 0);
  const signedVictim =
    `https://project.supabase.co/storage/v1/object/sign/suly-media/${encodeURIComponent(victim)}?token=abc`;
  assertEquals(fileRefs(`[x.pdf](${signedVictim})`, BASE, "project.supabase.co", OWNER).length, 0);
  // With no owner known, nothing is handed over at all.
  assertEquals(fileRefs(`[x.pdf](solina-file:${encodeURIComponent(KEY)})`, BASE).length, 0);
});

Deno.test("a storage URL that climbs with .. is refused", () => {
  // The key starts with the owner's id, so the prefix check alone would let it through and the
  // raw URL would be fetched. Climbing is refused, not left to storage to normalise.
  const climbing =
    "https://project.supabase.co/storage/v1/object/suly-media/user-1/../user-2/skills/secret.pdf";
  assertEquals(fileRefs(`[x.pdf](${climbing})`, BASE, "project.supabase.co", OWNER).length, 0);
  const encodedClimb =
    "https://project.supabase.co/storage/v1/object/suly-media/user-1/%2E%2E/user-2/secret.pdf";
  assertEquals(fileRefs(`[x.pdf](${encodedClimb})`, BASE, "project.supabase.co", OWNER).length, 0);
});
