import { buildMemoryBlock } from "./supabase/functions/_shared/memory_scopes.ts";
import type { MemoryContext } from "./supabase/functions/_shared/memory_scopes.ts";

// A realistic account: twelve person rows (what the read returns today), a few conversation rows,
// work, company and self. The same context for every query, so the only variable is the question.
const person = [
  { id: "1", content: "يسكن في طنطا", kind: "fact", importance: 5, updated_at: "2026-12-15T20:00:00Z" },
  { id: "2", content: "أخته اسمها منة", kind: "fact", importance: 4, updated_at: "2026-12-15T20:00:00Z" },
  { id: "3", content: "أخته منة ساكنة في إسكندرية", kind: "fact", importance: 4, updated_at: "2026-12-15T20:00:00Z" },
  { id: "4", content: "بيحب القهوة السادة", kind: "preference", importance: 3, updated_at: "2026-12-15T19:00:00Z" },
  { id: "5", content: "بيشتغل دكتور أسنان في المنصورة", kind: "fact", importance: 5, updated_at: "2026-12-15T18:00:00Z" },
  { id: "6", content: "بينام متأخر", kind: "fact", importance: 2, updated_at: "2026-12-14T22:00:00Z" },
  { id: "7", content: "بيحب الأفلام القديمة", kind: "preference", importance: 2, updated_at: "2026-12-14T21:00:00Z" },
  { id: "8", content: "ناوي يسافر أسوان في يناير", kind: "event", importance: 3, updated_at: "2026-12-13T12:00:00Z" },
  { id: "9", content: "عنده كلب اسمه زيكو", kind: "fact", importance: 2, updated_at: "2026-12-12T10:00:00Z" },
  { id: "10", content: "بيخاف من المرتفعات", kind: "fact", importance: 2, updated_at: "2026-12-11T09:00:00Z" },
  { id: "11", content: "بيدفع إيجار الشقة أول كل شهر", kind: "event", importance: 3, updated_at: "2026-12-10T08:00:00Z" },
  { id: "12", content: "بيفضل يرد عليه بالعامية المصرية", kind: "preference", importance: 2, updated_at: "2026-12-09T07:00:00Z" },
] as never;

const context: MemoryContext = {
  person,
  conversation: [
    { id: "c1", content: "كان بيسأل عن شغل السنان", kind: "note", updated_at: "2026-12-15T20:00:00Z" },
    { id: "c2", content: "اتكلمنا عن السفر لأسوان", kind: "note", updated_at: "2026-12-15T19:30:00Z" },
    { id: "c3", content: "قال إنه مشغول الأسبوع ده", kind: "note", updated_at: "2026-12-15T19:00:00Z" },
  ],
  work: { state: [], entries: [] },
  company: [],
  self: [],
} as never;

const queries: [string, string][] = [
  ["plain greeting", "هلا"],
  ["past question", "فاكر لما كنا بنتكلم عن السكن؟"],
  ["named person", "أختي منة ساكنة فين؟"],
  ["work turn", "فين وصلنا في شغل العيادة؟"],
];

const tokens = (value: string) => Math.ceil(value.length / 3);

for (const [label, query] of queries) {
  const result = buildMemoryBlock(context as never, { query, surface: "site", conversation: [] });
  const block = result.block ?? "";
  console.log(
    JSON.stringify({
      query: label,
      chars: block.length,
      est_tokens: tokens(block),
      lines: block.split("\n").filter((line) => line.trim().length > 0).length,
    }),
  );
}
