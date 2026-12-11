import { createMediaUploader, type FileInput } from "./media.ts";
import { assert, assertEquals } from "./test_support.ts";

const SUPABASE_URL = "https://project.supabase.co";
const ANON_KEY = "anon-key";
const ASSET_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(
  options: {
    sign?: Record<string, unknown> | null;
    register?: Record<string, unknown> | null;
    uploadStatus?: number;
  } = {},
) {
  const calls: Call[] = [];
  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    let body: unknown = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = body;
      }
    }
    calls.push({ url, method: init?.method ?? "GET", headers, body });
    if (url.includes("/functions/v1/media-gateway")) {
      const action = (body as { action?: string }).action;
      if (action === "sign_upload") {
        const sign = options.sign === undefined
          ? { bucket: "media", object_key: "user-1/chat/file.jpg", token: "upload-token" }
          : options.sign;
        return Promise.resolve(
          new Response(JSON.stringify(sign ?? { error: "no" }), { status: sign ? 200 : 403 }),
        );
      }
      const register = options.register === undefined
        ? { id: ASSET_ID, url: "https://project.supabase.co/storage/v1/object/sign/media/x.jpg" }
        : options.register;
      return Promise.resolve(
        new Response(JSON.stringify(register ?? { error: "no" }), { status: register ? 200 : 500 }),
      );
    }
    return Promise.resolve(new Response("", { status: options.uploadStatus ?? 200 }));
  };
  return { calls, fetchImpl };
}

const photo: FileInput = {
  accessToken: "user-token",
  conversationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  messageId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  bytes: new Uint8Array([1, 2, 3]),
  mimeType: "image/jpeg",
  filename: "telegram-photo.jpg",
  resourceType: "image",
};

Deno.test("a picture is signed, uploaded and registered with the user's own session", async () => {
  const { calls, fetchImpl } = fakeFetch();
  const uploader = createMediaUploader({ supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, fetchImpl });
  const uploaded = await uploader.uploadFile(photo);

  assert(uploaded, "the picture should be registered");
  assertEquals(uploaded.assetId, ASSET_ID);
  assertEquals(calls.length, 3);

  const sign = calls[0];
  assert(sign.url.endsWith("/functions/v1/media-gateway"), "sign goes to the gateway");
  assertEquals(sign.headers.Authorization, "Bearer user-token");
  assertEquals(sign.headers.apikey, ANON_KEY);
  const signBody = sign.body as Record<string, unknown>;
  assertEquals(signBody.action, "sign_upload");
  assertEquals(signBody.feature_key, "chat");
  assertEquals(signBody.resource_type, "image");
  assertEquals(signBody.message_id, photo.messageId);
  assertEquals(signBody.conversation_id, photo.conversationId);

  const put = calls[1];
  assertEquals(put.method, "PUT");
  assertIncludesUrl(put.url, "/storage/v1/object/upload/sign/media/user-1/chat/file.jpg");
  assertIncludesUrl(put.url, "token=upload-token");
  assertEquals(put.headers["x-upsert"], "false");
  assertEquals(put.headers["Content-Type"], "image/jpeg");

  const register = calls[2];
  assertEquals((register.body as Record<string, unknown>).action, "register");
  assertEquals((register.body as Record<string, unknown>).object_key, "user-1/chat/file.jpg");
});

Deno.test("a PDF goes up as a raw file, because that is the bucket the gateway allows it in", async () => {
  const { calls, fetchImpl } = fakeFetch();
  const uploader = createMediaUploader({ supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, fetchImpl });
  const uploaded = await uploader.uploadFile({
    ...photo,
    mimeType: "application/pdf",
    filename: "عقد.pdf",
    resourceType: "raw",
  });
  assert(uploaded, "the PDF should be registered");
  assertEquals((calls[0].body as Record<string, unknown>).resource_type, "raw");
  assertEquals((calls[0].body as Record<string, unknown>).mime_type, "application/pdf");
  assertEquals(calls[1].headers["Content-Type"], "application/pdf");
});

Deno.test("a refused registration is null, not a silent success", async () => {
  const { fetchImpl } = fakeFetch({ register: null });
  const uploader = createMediaUploader({ supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, fetchImpl });
  assertEquals(await uploader.uploadFile(photo), null);
});

Deno.test("a sign that names no bucket uploads nothing", async () => {
  const { calls, fetchImpl } = fakeFetch({ sign: {} });
  const uploader = createMediaUploader({ supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, fetchImpl });
  assertEquals(await uploader.uploadFile(photo), null);
  assertEquals(calls.length, 1);
});

Deno.test("a failed storage upload never registers a file that is not there", async () => {
  const { calls, fetchImpl } = fakeFetch({ uploadStatus: 403 });
  const uploader = createMediaUploader({ supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, fetchImpl });
  assertEquals(await uploader.uploadFile(photo), null);
  assertEquals(calls.length, 2);
});

function assertIncludesUrl(url: string, needle: string): void {
  if (!url.includes(needle)) {
    throw new Error(`expected ${url} to contain ${needle}`);
  }
}
