import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveToolName } from "./orchestrator.ts";

const names = ["vault.list", "vault.request_secret", "web.search", "documents.create"];

Deno.test("tool name repair: an exact id is returned as is", () => {
  assertEquals(resolveToolName("vault.list", names), "vault.list");
});

Deno.test("tool name repair: a real id with a verb glued on resolves to that id", () => {
  assertEquals(resolveToolName("vault.list_items", names), "vault.list");
});

Deno.test("tool name repair: case alone does not stop the match", () => {
  assertEquals(resolveToolName("VAULT.LIST", names), "vault.list");
});

Deno.test("tool name repair: an invented name that matches nothing stays unresolved", () => {
  assertEquals(resolveToolName("vault.delete_everything", names), null);
  assertEquals(resolveToolName("", names), null);
});

Deno.test("tool name repair: an ambiguous name stays unresolved rather than guessing", () => {
  assertEquals(resolveToolName("vault", ["vault.list", "vault.request_secret"]), null);
});
