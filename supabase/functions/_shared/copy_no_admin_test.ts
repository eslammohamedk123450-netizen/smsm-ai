// There is nobody to escalate to. He is the only account on this product, so any sentence that sends
// him to "the account admin" sends him to himself - and it reads as the workaround language he asked
// us to stop writing.
//
// The corpus is every module that emits person-facing failure text, imported or read from source, so
// a fourth sentence written tomorrow in copy.ts or in a skill family fails this test without anyone
// remembering to add it. The predicate is the class - a directive to contact a person to fix access -
// not a list of six ways of saying it.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MEDIA_FAILURE_TEXT } from "./media_generation.ts";
import { connectReply } from "./connect_link.ts";
import { copy } from "../telegram-webhook/copy.ts";

/** A directive to contact someone, followed by a person or a role - in either language the copy uses. */
const ESCALATION_AR =
  /(?:كلّم|كلم|اتصل|راجع\s+مع|قول\s+ل|بلّغ|بلغ|اسأل)\s+(?:ال)?(?:مسؤول|صاحب\s+الحساب|أدمن|ادمن|الأدمن|الادمن|الدعم|الإدارة|الادارة|الفريق|المطور|المدير)/u;
const ESCALATION_EN =
  /(?:contact|ask|reach\s+out\s+to|notify|tell|ping)\s+(?:your\s+|the\s+|an\s+)?(?:admin|administrator|account\s+owner|owner|support|workspace\s+admin|system\s+admin|team|developer|manager)/iu;

function isEscalation(sentence: string): boolean {
  return ESCALATION_AR.test(sentence) || ESCALATION_EN.test(sentence);
}

/** Every string inside a value, however deeply nested. */
function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, out);
  else if (value && typeof value === "object") for (const item of Object.values(value)) stringsOf(item, out);
  return out;
}

/**
 * String literals in a file: double quoted, single quoted, and template literals.
 *
 * All three, and a literal may span lines. A failure sentence written tomorrow as a template literal
 * - the natural form once it interpolates a service name - or broken across two lines is exactly the
 * kind of sentence this test exists to catch, so the reader must not be narrower than the ways a
 * sentence can be written. Nothing here filters by language: the product's copy is Arabic, but a
 * skill's own failure text can arrive in English, so both are read and both are judged.
 */
function literalsIn(source: string): string[] {
  const found: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/gu;
  for (const match of source.matchAll(pattern)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (value.trim().length > 0) found.push(value);
  }
  return found;
}

const MODULES = [
  // every module that turns a failure into a sentence for the person
  ...["copy.ts", "voice_out.ts", "voice_in.ts"].map((name) => `../telegram-webhook/${name}`),
  ...["media_generation.ts", "connect_link.ts", "integration_policy.ts", "action_claims.ts"].map((name) => `./${name}`),
];

async function corpus(): Promise<string[]> {
  const sentences = [
    ...Object.values(MEDIA_FAILURE_TEXT),
    connectReply(null),
    connectReply("https://solina.sulina.suly.cloud/connect/gmail?t=x"),
    ...stringsOf(copy),
  ];
  const root = new URL("../", import.meta.url);
  for (const module of MODULES) {
    try {
      sentences.push(...literalsIn(await Deno.readTextFile(new URL(`${module}`, import.meta.url))));
    } catch {
      // A module that moved is caught by the count assertion below rather than silently shrinking.
    }
  }
  // Every skill family that has its own failure copy.
  const families = new URL("ai-router/skills/families/", root);
  for await (const entry of Deno.readDir(families)) {
    if (!entry.isFile || !entry.name.endsWith(".ts") || entry.name.includes("test")) continue;
    const source = await Deno.readTextFile(new URL(entry.name, families));
    for (const literal of literalsIn(source)) {
      // Only the sentences a skill hands back as a failure: the argument of fail(...) and the
      // constants that hold one. A skill's instruction to the model is not a sentence for the person.
      if (source.includes(`fail("${literal}"`) || source.includes(`fail(\`${literal}\``)) sentences.push(literal);
      const constant = new RegExp(`const\\s+(?:NO_[A-Z_]+|[A-Z_]*TEXT)\\s*=\\s*["\`]${literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
      if (constant.test(source)) sentences.push(literal);
    }
  }
  return sentences.filter((sentence) => sentence.trim().length > 0);
}

Deno.test("no failure sentence sends him to an administrator", async () => {
  const sentences = await corpus();
  assert(sentences.length > 40, `the corpus is too small to mean anything: ${sentences.length}`);
  const offenders = sentences.filter(isEscalation);
  assertEquals(offenders, [], `these send him to someone else: ${offenders.join(" | ")}`);
});

Deno.test("a missing service says it is not set up, and stops there", () => {
  assertEquals(MEDIA_FAILURE_TEXT.key_missing, "الخدمة مش متظبطة على التركيبة دي لسه، فمقدرتش أنفّذ الطلب.");
});
