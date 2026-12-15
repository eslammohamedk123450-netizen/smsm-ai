import { storeMedia } from "./media.ts";
import type { SkillContext } from "../types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fakeClient(inserted: Array<Record<string, unknown>>) {
  return {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        createSignedUrl: async () => ({
          data: { signedUrl: "https://abcdefgh.supabase.co/storage/v1/object/sign/suly-media/u1/x.png?token=abc" },
          error: null,
        }),
      }),
    },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        inserted.push({ table, ...row });
        return { select: () => ({ single: async () => ({ data: { id: "asset-1" }, error: null }) }) };
      },
    }),
  };
}

const INPUT = {
  bytes: new Uint8Array([1, 2, 3]),
  mime: "image/png",
  extension: "png",
  filename: "logo.png",
  metadata: { kind: "image" },
};

Deno.test("a stored picture records the conversation that asked for it", async () => {
  // The asset row is how a picture is found again from the conversation that produced it. It used to
  // carry a hardcoded null, so a picture could only ever be reached by its link.
  const inserted: Array<Record<string, unknown>> = [];
  const ctx = {
    supabase: fakeClient(inserted),
    userId: "u1",
    conversationId: "conv-1",
  } as unknown as SkillContext;

  const stored = await storeMedia(ctx, INPUT);

  assert(stored.url.length > 0, "a link comes back");
  assert(inserted.length === 1, "one asset row is written");
  assert(inserted[0].table === "global_media_assets", "the row is the library row");
  assert(inserted[0].conversation_id === "conv-1", "the conversation is recorded on the row");
  assert(inserted[0].message_id === null, "the message id is not invented before the reply exists");
});

Deno.test("a turn with no conversation still stores the picture, with no conversation on the row", async () => {
  const inserted: Array<Record<string, unknown>> = [];
  const ctx = { supabase: fakeClient(inserted), userId: "u1" } as unknown as SkillContext;

  await storeMedia(ctx, INPUT);

  assert(inserted.length === 1, "the row is still written");
  assert(inserted[0].conversation_id === null, "no conversation means null, not a made-up id");
});
