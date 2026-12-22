// Media family: the four calls that turn a request into a real file.
//
// The provider is stubbed (a fake fetch), so what these tests prove is the skill's own contract:
// what it sends, what it refuses in words, what file comes back, and what the library row records.
// They also hold the two rules a person can see: no provider or model name in a result or in the
// stored row, and no number from the wallet in any sentence.
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MEDIA_SKILLS } from "../families/media.ts";
import type { SkillContext, SkillResult } from "../types.ts";

const USER = "00000000-0000-0000-0000-000000000001";

/** The model the platform's own row points at: the skill reads it, so the stub serves it. */
const MEDIA_MODEL = "agnes-image-2.0-flash";

/** A real 1x1 PNG: the family decides the format from the bytes, so the fixture has to be one. */
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
/** A different real 1x1 PNG (grey), used to prove an edit is a different file from its source. */
const PNG_EDITED_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

interface Capture {
  uploads: string[];
  rows: Array<{ table: string; row: Record<string, unknown> }>;
  sent: Array<{ url: string; body: unknown }>;
}

function capture(): Capture {
  return { uploads: [], rows: [], sent: [] };
}

/** A service client that stores what it is given instead of talking to Supabase. */
function fakeSupabase(store: Capture) {
  return {
    storage: {
      from: () => ({
        upload: (path: string) => {
          store.uploads.push(path);
          return Promise.resolve({ error: null });
        },
        createSignedUrl: (path: string) =>
          Promise.resolve({ data: { signedUrl: `https://files.example.invalid/${path}?token=test` }, error: null }),
      }),
    },
    from: (table: string) => {
      // The image model is not named in code: the skill reads the platform's own row, the same row
      // the Studio reads. A stub that cannot answer that read is a stub of a build that no longer
      // exists.
      if (table === "suly_media_generation_models") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: () => Promise.resolve({ data: { provider_id: 3, model_identifier: MEDIA_MODEL }, error: null }),
        };
        return chain;
      }
      return {
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            single: () => {
              store.rows.push({ table, row });
              return Promise.resolve({ data: { id: "asset-1" }, error: null });
            },
          }),
        }),
      };
    },
  };
}

function ctxWith(store: Capture, fetchImpl: (url: string, init?: RequestInit) => Promise<Response>): SkillContext {
  return {
    supabase: fakeSupabase(store) as never,
    userId: USER,
    httpFetch: ((input: string | URL | Request, init?: RequestInit) =>
      fetchImpl(String(input), init)) as never,
    log: () => undefined,
    now: () => new Date("2026-12-10T00:00:00Z"),
  };
}

/** Run one family entry by id, exactly as the dispatcher would. */
async function runMedia(id: string, input: Record<string, unknown>, ctx: SkillContext): Promise<SkillResult> {
  const spec = MEDIA_SKILLS.find((skill) => skill.id === id);
  if (!spec?.run) throw new Error(`media family has no runnable skill ${id}`);
  return await spec.run(input, ctx);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Every sentence a person can read, so a rule can be asserted over all of them at once. */
function visibleText(result: SkillResult, store: Capture): string {
  return [
    result.text,
    ...(result.files ?? []).map((file) => file.name),
    ...store.rows.map((entry) => JSON.stringify(entry.row.metadata ?? {})),
  ].join("\n");
}

// Every key this file sets is put back when the file finishes, because `deno test <tree>` runs every file
// in ONE process: AGNES_API_KEY and SPEECHIFY_API_KEY were still set when the voice tests ran later in the
// same process, and they answered with the generic sentence instead of the not-connected one. A test that
// changes the environment owns putting it back. Under the shim each file is its own process, so this is a
// no-op there; the gate's per-file run is the other half of the same fix.
const TOUCHED_ENV = ["AGNES_API_KEY", "SPEECHIFY_API_KEY", "GROQ_API_KEY"];
const ENV_BEFORE = new Map(TOUCHED_ENV.map((key) => [key, Deno.env.get(key)]));
function restoreEnv(): void {
  for (const [key, value] of ENV_BEFORE) {
    if (value === undefined) Deno.env.delete(key);
    else Deno.env.set(key, value);
  }
}
/** Every test in this file restores the environment when it ends, whatever it set. */
const denoTest = Deno.test.bind(Deno);
function test(name: string, fn: () => void | Promise<void>): void {
  denoTest(name, async () => {
    try {
      await fn();
    } finally {
      restoreEnv();
    }
  });
}

test("media.image_generate: returns a real image file and records it in the library", async () => {
  const store = capture();
  const ctx = ctxWith(store, (url, init) => {
    store.sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Promise.resolve(jsonResponse({ data: [{ b64_json: PNG_B64, revised_prompt: "a cat" }] }));
  });
  Deno.env.set("AGNES_API_KEY", "test-key");

  const result = await runMedia("media.image_generate", { prompt: "قطة برتقالي على كرسي خشب" }, ctx);

  assertEquals(result.ok, true, result.text);
  assertEquals(result.files?.length, 1);
  const file = result.files![0];
  assertEquals(file.mime, "image/png");
  assert(file.name.endsWith(".png"), file.name);
  assert(file.bytes! > 0, "the file carries no bytes");
  assert(file.url.startsWith("https://"), file.url);

  // The provider was asked once, for one image, and the prompt reached it unchanged.
  assertEquals(store.sent.length, 1);
  assertEquals((store.sent[0].body as { prompt: string }).prompt, "قطة برتقالي على كرسي خشب");
  // The model is the row's, not a name written in this repo.
  assertEquals((store.sent[0].body as { model: string }).model, MEDIA_MODEL);

  // The file went into the person's own folder, and the library row says what it is.
  assertEquals(store.uploads.length, 1);
  assert(store.uploads[0].startsWith(`${USER}/general/`), store.uploads[0]);
  const row = store.rows.find((entry) => entry.table === "global_media_assets")!.row;
  assertEquals(row.feature_key, "general");
  assertEquals(row.mime_type, "image/png");
  assertEquals((row.metadata as Record<string, unknown>).kind, "image");

  // No vendor name and no money anywhere a person can read it.
  const visible = visibleText(result, store).toLowerCase();
  for (const forbidden of ["agnes", "model", "credit", "رصيد", "نقطة", "سعر"]) {
    assert(!visible.includes(forbidden), `a person can read "${forbidden}"`);
  }
});

test("media.image_generate: an account with no key of its own spends the platform key", async () => {
  const store = capture();
  const asked: string[] = [];
  const ctx: SkillContext = {
    supabase: {
      storage: fakeSupabase(store).storage,
      // No vault entry: the person has connected nothing. The model row names its provider, and the
      // provider row holds the platform key, which is how the Studio's own generator reads it.
      from: (table: string) => {
        if (table === "suly_media_generation_models") {
          const chain = {
            select: () => chain,
            eq: () => chain,
            order: () => chain,
            limit: () => chain,
            maybeSingle: () => Promise.resolve({ data: { provider_id: 3, model_identifier: MEDIA_MODEL }, error: null }),
            insert: () => chain,
          };
          return chain;
        }
        return fakeSupabase(store).from(table);
      },
      rpc: (name: string, args: Record<string, unknown>) => {
        asked.push(`${name}:${JSON.stringify(args)}`);
        // The vault has nothing under this person's name; only the provider key answers.
        const data = name === "suly_service_get_provider_api_key" ? "platform-key" : null;
        return Promise.resolve({ data, error: null });
      },
    } as never,
    userId: USER,
    httpFetch: ((input: string | URL | Request, init?: RequestInit) => {
      store.sent.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return Promise.resolve(jsonResponse({ data: [{ b64_json: PNG_B64 }] }));
    }) as never,
    log: () => undefined,
    now: () => new Date("2026-12-10T00:00:00Z"),
  };
  Deno.env.delete("AGNES_API_KEY");

  const result = await runMedia("media.image_generate", { prompt: "قطة صغيرة بتشرب لبن" }, ctx);

  assertEquals(result.ok, true, result.text);
  assertEquals(result.files?.length, 1);
  assert(asked.some((call) => call.startsWith("suly_service_get_provider_api_key:")), asked.join(","));
  assert(asked.some((call) => call.includes("\"p_provider_id\":3")), "the key came from the image model's own provider");
  assertEquals(store.sent.length, 1, "the picture was still drawn");
  const visible = visibleText(result, store).toLowerCase();
  for (const forbidden of ["agnes", "platform-key", "credit", "رصيد", "سعر"]) {
    assert(!visible.includes(forbidden), `a person can read "${forbidden}"`);
  }
});

test("media.image_generate: refuses a one-word prompt without calling the provider", async () => {
  const store = capture();
  let called = 0;
  const ctx = ctxWith(store, () => {
    called += 1;
    return Promise.resolve(jsonResponse({ data: [] }));
  });
  Deno.env.set("AGNES_API_KEY", "test-key");

  const result = await runMedia("media.image_generate", { prompt: "صورة" }, ctx);

  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_prompt");
  assertEquals(called, 0, "the provider was called for a prompt that cannot work");
  assertEquals(store.uploads.length, 0);
});

test("media.image_edit: returns a changed copy and leaves the original untouched", async () => {
  const store = capture();
  const sourceBytes = Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));
  const ctx = ctxWith(store, (url) => {
    if (url.startsWith("https://files.example.invalid/")) {
      return Promise.resolve(new Response(sourceBytes, { status: 200, headers: { "content-type": "image/png" } }));
    }
    return Promise.resolve(jsonResponse({ data: [{ b64_json: PNG_EDITED_B64 }] }));
  });
  Deno.env.set("AGNES_API_KEY", "test-key");

  const result = await runMedia(
    "media.image_edit",
    { prompt: "خلّي الخلفية زرقة فاتحة", image_url: "https://files.example.invalid/original.png" },
    ctx,
  );

  assertEquals(result.ok, true, result.text);
  assertEquals(result.files?.length, 1);
  // One new object, under the person's own folder, and nothing written over the source.
  assertEquals(store.uploads.length, 1);
  assert(store.uploads[0].startsWith(`${USER}/general/`), store.uploads[0]);
  assert(!store.uploads[0].includes("original"), "the original file was overwritten");
  assertEquals((result.data as Record<string, unknown>).original_untouched, true);

  const row = store.rows.find((entry) => entry.table === "global_media_assets")!.row;
  assertEquals((row.metadata as Record<string, unknown>).edited, true);
});

test("media.text_to_speech: returns audio that runs longer than zero seconds", async () => {
  const store = capture();
  const ctx = ctxWith(store, (url, init) => {
    store.sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Promise.resolve(
      jsonResponse({
        audio_data: btoa("fake-mp3-bytes-for-the-test"),
        audio_format: "mp3",
        speech_marks: { type: "sentence", end_time: 10_862, chunks: [] },
      }),
    );
  });
  Deno.env.set("SPEECHIFY_API_KEY", "test-key");

  const result = await runMedia("media.text_to_speech", { text: "أهلاً بيك في سولي ستوديو" }, ctx);

  assertEquals(result.ok, true, result.text);
  const file = result.files![0];
  assertEquals(file.mime, "audio/mpeg");
  assert(file.name.endsWith(".mp3"), file.name);
  const seconds = Number((result.data as Record<string, unknown>).seconds);
  assert(seconds > 0, "the audio has no duration");
  assertStringIncludes(result.text, "ثانية");

  const row = store.rows.find((entry) => entry.table === "global_media_assets")!.row;
  assertEquals((row.metadata as Record<string, unknown>).kind, "audio");
  assert(Number((row.metadata as Record<string, unknown>).duration_seconds) > 0);
});

test("media.transcribe: returns the Arabic words it heard, not the name of a language", async () => {
  const store = capture();
  const ctx = ctxWith(store, () =>
    Promise.resolve(
      jsonResponse({
        text: "أهلاً بيك في سولي ستوديو، الصورة اتولّدت خلاص.",
        language: "Arabic",
        duration: 10.92,
      }),
    ));
  Deno.env.set("GROQ_API_KEY", "test-key");

  const result = await runMedia("media.transcribe", { audio_url: "https://files.example.invalid/clip.mp3" }, ctx);

  assertEquals(result.ok, true, result.text);
  assertStringIncludes(result.text, "سولي ستوديو");
  assertEquals(result.text.trim().toLowerCase() === "english", false);
  assertEquals((result.data as Record<string, unknown>).seconds, 10.92);
});

test("media.transcribe: refuses an answer that is only the name of a language", async () => {
  const store = capture();
  const ctx = ctxWith(store, () => Promise.resolve(jsonResponse({ text: "English", language: "en" })));
  Deno.env.set("GROQ_API_KEY", "test-key");

  const result = await runMedia("media.transcribe", { audio_url: "https://files.example.invalid/clip.mp3" }, ctx);

  assertEquals(result.ok, false);
  assertEquals(result.refused, "bad_response");
  assertEquals(store.uploads.length, 0);
});

test("media.image_generate and media.image_edit and media.text_to_speech and media.transcribe: each spec states its family, tier and a usable description", () => {
  for (const skill of MEDIA_SKILLS) {
    assertEquals(skill.family, "media");
    assertEquals(skill.effect, "read");
    assertEquals(skill.tier, "act");
    assert(skill.toolPath?.startsWith("POST https://"), `${skill.id} names no call`);
    assert(skill.description.length >= 20, `${skill.id} has no usable description`);
  }
  const ids = MEDIA_SKILLS.map((skill) => skill.id);
  assertEquals(new Set(ids).size, ids.length);
});
