import { buildMemoryBlock } from "./supabase/functions/_shared/memory_scopes.ts";
const ctx = JSON.parse(Deno.args[0]);
const r = buildMemoryBlock(ctx, { query: Deno.args[1], surface: "site", conversation: [] });
console.log(r.block ?? "(null)");
console.log("--- chars:", (r.block ?? "").length);
