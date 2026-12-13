import { stripUnsupportedAttribution } from "./attribution_guard.ts";

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// The sentence from tonight: he said he granted the permission, she said he told her she has it.
const his = "انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده";
const hers = "ظاهرلي إن Gmail وGitHub موصولين. وكنت قلتلي قبل كده إن عندي صلاحية على مستودع «سولي بلس».";
assertEquals(stripUnsupportedAttribution(hers, his), "ظاهرلي إن Gmail وGitHub موصولين.");

// A claim he really made is kept: his own words carry the run she attributes to him.
const saidByHim = "عايزك تفتكري إننا اتفقنا نخلص التقرير النهاردة الصبح بدري";
const repeatsIt = "زي ما اتفقنا نخلص التقرير النهاردة الصبح بدري، هبدأ دلوقتي.";
assertEquals(stripUnsupportedAttribution(repeatsIt, saidByHim), repeatsIt);

// An ordinary answer carries no attribution and is never touched.
const plain = "Gmail وGitHub موصولين، وCalendar مش موصول.";
assertEquals(stripUnsupportedAttribution(plain, his), plain);

// With no history at all nothing may be attributed to him.
assertEquals(stripUnsupportedAttribution("إنت قلت إنك موافق على المسودة.", ""), "");
