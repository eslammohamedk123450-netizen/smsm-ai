// Where the image model name comes from.
//
// Measured 22 Dec: the chat skill called generateImage with no model, so the shared file's hardcoded
// agnes-image-2.5-flash was used, while the platform's own row said agnes-image-2.0-flash - the same
// endpoint, two names, and the row could not switch the chat path off. The Studio reads the row; the
// chat did not.
//
// What is asserted here: the model comes from the row, the row read asks for an active image row, a
// build with no such row says so in one sentence, and a call with no model never reaches a provider.
import assert from "node:assert/strict";
import { imageModelIdentifier } from "./media.ts";
import { generateImage, MEDIA_FAILURE_TEXT, MediaError } from "../../../_shared/media_generation.ts";

const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

function fakeClient(row: unknown) {
  const calls: string[] = [];
  const chain = {
    from(table: string) {
      calls.push(`from:${table}`);
      return chain;
    },
    select(columns: string) {
      calls.push(`select:${columns}`);
      return chain;
    },
    eq(column: string, value: unknown) {
      calls.push(`eq:${column}=${String(value)}`);
      return chain;
    },
    order(column: string) {
      calls.push(`order:${column}`);
      return chain;
    },
    limit(count: number) {
      calls.push(`limit:${count}`);
      return chain;
    },
    maybeSingle() {
      return Promise.resolve({ data: row, error: null });
    },
  };
  return { client: chain, calls };
}

Deno.test("the image model is the row's model_identifier, read as an active image row", async () => {
  const { client, calls } = fakeClient({ model_identifier: "agnes-image-2.0-flash" });
  const model = await imageModelIdentifier({ supabase: client } as never);
  assert.equal(model, "agnes-image-2.0-flash");
  assert.ok(calls.includes("from:suly_media_generation_models"), `the row was not read from the media table: ${calls.join(", ")}`);
  assert.ok(calls.includes("eq:service_type=image"), `the read does not ask for image rows: ${calls.join(", ")}`);
  assert.ok(calls.includes("eq:is_active=true"), `the read does not ask for active rows: ${calls.join(", ")}`);
  assert.ok(calls.includes("order:is_default"), `the read does not prefer the default row: ${calls.join(", ")}`);
});

Deno.test("no active row is null, and the caller has a sentence for it", async () => {
  const { client } = fakeClient(null);
  assert.equal(await imageModelIdentifier({ supabase: client } as never), null);
  assert.equal(typeof MEDIA_FAILURE_TEXT.no_model, "string");
  assert.ok(MEDIA_FAILURE_TEXT.no_model.length > 20, "the no-model sentence must say what happened and what to do");
});

Deno.test("a call with no model refuses before any provider request", async () => {
  let requests = 0;
  const fetchImpl = () => {
    requests += 1;
    return Promise.resolve(new Response("{}", { status: 200 }));
  };
  await assert.rejects(
    () => generateImage({ prompt: "بيت على البحر وقت الغروب", key: "k", model: "", fetchImpl: fetchImpl as never }),
    (error: unknown) => error instanceof MediaError && error.code === "no_model",
  );
  assert.equal(requests, 0, "a request went out with no model name");
});

Deno.test("the row's model is the one sent to the provider", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl = (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    return Promise.resolve(
      new Response(JSON.stringify({ data: [{ b64_json: PNG_1x1 }] }), { status: 200, headers: { "content-type": "application/json" } }),
    );
  };
  const image = await generateImage({
    prompt: "بيت على البحر وقت الغروب",
    key: "k",
    model: "agnes-image-2.0-flash",
    fetchImpl: fetchImpl as never,
  });
  assert.equal(bodies[0]?.model, "agnes-image-2.0-flash");
  assert.ok(image.bytes.length > 0);
});
