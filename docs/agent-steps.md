# The step stream

What the person sees while the agent works: a visible, collapsible list of steps. The shape below is
the whole contract - the screen, the tests and every stage read this and nothing else.

```ts
type StepStage =
  | "thinking" | "organising" | "planning" | "acting" | "reviewing" | "coordinating" | "reporting";
type StepStatus = "started" | "done" | "waiting" | "stopped" | "failed";

interface StepEvent {
  id: string;        // stable per turn, so the screen can key and expand one row
  stage: StepStage;  // which loop emitted it
  line: string;      // Egyptian Arabic, one line, <= 120 characters
  status: StepStatus;
  at: number;        // milliseconds since the turn started
  detail?: {         // only inside an expanded step
    tool?: string;   // the skill or tool as the platform names it
    metrics?: Record<string, number>; // counts, sizes, durations
    note?: string;   // one short sentence the family already returned, redacted
  };
}
```

## The three conditions

1. **Collapsed by default.** `StepStream.forUi()` returns `{id, stage, line, status, at}` and no
   detail at all - the type has no detail field, so a detail cannot leak into the collapsed view by
   accident. At most six rows, then one line counting the rest: `و١٤ خطوة تانية`, which expands to
   the full list - in his own numerals, not `14`. Forty rows on a phone is a wall, not a view.
   The line is Egyptian Arabic, not فصحى and not English: "بيدور في ملفاتك", not "calling
   repo_search" and not "جارٍ البحث في الملفات". A technical word an Egyptian would say in English
   stays in English ("براجع الـ dashboard"). `waiting` is its own status, so a step blocked on him
   is visible at a glance without opening anything.
2. **Expandable.** `expand(id)` returns the stored event with its detail: the tool name, a few
   numbers, one short note. Opening a step is the only way to see any of it.
3. **No secret ever reaches the event.** Redaction happens in `makeStep`, on the way in, before the
   event exists. A test asserts a bearer token, a `sk-` key, a `password=` value, a github token, a
   private key and a value the caller registered as secret all arrive masked, and that a mask is left
   behind so the person can see something was removed.

## What a step may contain

- a stage, a status, a short plain line, the turn-relative time;
- when expanded: the tool name, up to six numbers, one short note.

## What it may never contain

- tokens, keys, passwords, cookies, auth headers, private keys, anything that looks like one;
- whole payloads, request or response bodies, file contents;
- another person's private content beyond what the person asked about;
- the model's hidden reasoning - the working note is summarised into a decision, never shown raw;
- a tool name, slug or URL in the collapsed line: those are stripped, and a line that is *only* a
  technical token is refused, so a stage has to write words a person can read;
- فصحى: a line carrying a word only فصحى uses (جارٍ، سيتم، لم، يتم، يمكنك...) is refused exactly like
  a slug, and a line with no Egyptian marker at all is refused too. `isEgyptian` holds the rule.
  A harakah inside a verb is part of the word: `برتّب` is `برتب` with a shadda, and both read as
  Egyptian. Before that fix one diacritic dropped the row, which cost the person a step they had
  asked to see.

## Bounds

Forty events per turn, six rows in the collapsed view, 120 characters per line, 400 per note, six
numbers per detail. A turn that needs more than forty steps is not a turn; the stream stops and says
it was cut.

## How each stage emits

| Stage | The line it emits |
| --- | --- |
| thinking | "بفكر في الطلب" / "محتاج أعرف منك حاجة" |
| organising | "قسّمت الشغل لـ N خطوات" with the first one named |
| planning | "هبدأ بـ..." and, on a revision, "الخطوة دي فشلت، بغيّر الخطة" |
| acting | one line per step, in words: "بيدور في ملفاتك", "بيكتب المسودة" |
| reviewing | "براجع الرد قبل ما يوصلك" |
| coordinating | "بشغّل N شغلات مع بعض" then one line per worker |
| reporting | "بكتب الرد" |

Wiring the stages to emit is the next step after the shape is agreed; the module and its tests exist
first so the invariant is held before anything is built on it.
