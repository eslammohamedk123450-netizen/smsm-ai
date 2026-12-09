// The Gmail family runs every one of its mailbox skills on the person's own connected account and
// refuses with gmail_not_connected without one (skills/gmail/executor.ts). This file holds the
// catalog to that: the family reads 0 of the mailbox skills until an account is linked, and the
// reason a person sees is a plain Arabic sentence, never a variable name.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildCatalogView, requiredConnectionToolkits, toolkitForNeed, type CatalogView } from "./catalog.ts";
import { GMAIL_ACCOUNT_NEED } from "../ai-router/skills/gmail/family.ts";

const BASE = { secretNames: [] as string[], hasVisionModel: true };

function gmail(view: CatalogView) {
  const found = view.families.find((family) => family.key === "gmail");
  if (!found) throw new Error("catalog is missing the gmail family");
  return found;
}

Deno.test("the Gmail need names the mailbox, and the catalog reads it as the gmail toolkit", () => {
  assertEquals(toolkitForNeed(GMAIL_ACCOUNT_NEED), "gmail");
  assertEquals(requiredConnectionToolkits().includes("gmail"), true);
});

Deno.test("no mailbox linked: the mailbox skills are off, and the two step-only skills stay on", () => {
  const family = gmail(buildCatalogView({ ...BASE, connections: { gmail: "none" } }));
  const search = family.skills.find((skill) => skill.id === "gmail.search");
  assertEquals(search?.available, false);
  assertEquals(search?.reasonAr?.includes("حساب مربوط"), true);
  // Hand-back skills run no tool at all: they return the steps, so nothing about them needs a mailbox.
  const steps = family.skills.filter((skill) => skill.available).map((skill) => skill.id).sort();
  assertEquals(steps, ["gmail.delete_permanently", "gmail.forward_and_delegate"]);
  assertEquals(family.available, 2);
});

Deno.test("mailbox linked: every Gmail skill answers", () => {
  const family = gmail(buildCatalogView({ ...BASE, connections: { gmail: "connected" } }));
  assertEquals(family.available, family.total);
});

Deno.test("a failed check says it could not tell, and never claims the mailbox is missing", () => {
  const family = gmail(buildCatalogView({ ...BASE, connections: { gmail: "unknown" } }));
  const search = family.skills.find((skill) => skill.id === "gmail.search");
  assertEquals(search?.available, false);
  assertEquals(search?.reasonAr?.includes("تعذر التحقق"), true);
});
