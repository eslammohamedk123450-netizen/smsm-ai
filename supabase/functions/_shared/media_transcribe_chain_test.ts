import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  MediaError,
  resolveMediaChain,
  speechInProvider,
  transcribeFromChain,
  transcribeWithProvider,
} from "./media_generation.ts";

const noEnv = { get: () => undefined };
const audio = () => new TextEncoder().encode("fake-ogg-bytes");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

Deno.test("speech in: only the providers with an adapter are accepted", () => {
  assertEquals(speechInProvider("groq"), "groq");
  assertEquals(speechInProvider("deepgram"), "deepgram");
  assertEquals(speechInProvider("assemblyai"), "assemblyai");
  assertEquals(speechInProvider("gladia"), null);
  assertEquals(speechInProvider(undefined), null);
});

Deno.test("speech in: deepgram takes the bytes as the body and reads the transcript", async () => {
  const seen: Array<{ url: string; auth: string | null; type: string | null }> = [];
  const result = await transcribeWithProvider("deepgram", {
    bytes: audio(),
    mime: "audio/ogg",
    key: "dg-key",
    fetchImpl: (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), auth: headers.get("authorization"), type: headers.get("content-type") });
      return Promise.resolve(json({
        results: { channels: [{ alternatives: [{ transcript: "عايز أعرف ميعاد القطر" }] }] },
        metadata: { duration: 4.2 },
      }));
    },
  });

  assertEquals(seen.length, 1);
  assertEquals(seen[0].url.startsWith("https://api.deepgram.com/v1/listen?"), true);
  assertEquals(seen[0].url.includes("language=ar"), true);
  assertEquals(seen[0].auth, "Token dg-key");
  assertEquals(seen[0].type, "audio/ogg");
  assertEquals(result.text, "عايز أعرف ميعاد القطر");
  assertEquals(result.seconds, 4.2);
});

Deno.test("speech in: assemblyai uploads, submits and waits for the job", async () => {
  const calls: string[] = [];
  const result = await transcribeWithProvider("assemblyai", {
    bytes: audio(),
    key: "aai-key",
    wait: () => Promise.resolve(),
    fetchImpl: (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/v2/upload")) return Promise.resolve(json({ upload_url: "https://cdn.assemblyai.example/1.ogg" }));
      if (url.endsWith("/v2/transcript")) return Promise.resolve(json({ id: "job-1", status: "queued" }));
      return Promise.resolve(json({ status: "completed", text: "الجو حلو النهاردة", audio_duration: 7 }));
    },
  });

  assertEquals(calls.length, 3);
  assertEquals(calls[0].endsWith("/v2/upload"), true);
  assertEquals(calls[1].endsWith("/v2/transcript"), true);
  assertEquals(calls[2].endsWith("/v2/transcript/job-1"), true);
  assertEquals(result.text, "الجو حلو النهاردة");
  assertEquals(result.seconds, 7);
});

Deno.test("speech in: a job that reports an error is a failure, not an empty transcript", async () => {
  let failed: MediaError | null = null;
  try {
    await transcribeWithProvider("assemblyai", {
      bytes: audio(),
      key: "aai-key",
      wait: () => Promise.resolve(),
      fetchImpl: (input) => {
        const url = String(input);
        if (url.endsWith("/v2/upload")) return Promise.resolve(json({ upload_url: "https://cdn.assemblyai.example/1.ogg" }));
        if (url.endsWith("/v2/transcript")) return Promise.resolve(json({ id: "job-2" }));
        return Promise.resolve(json({ status: "error", text: null }));
      },
    });
  } catch (error) {
    failed = error as MediaError;
  }
  assertEquals(failed?.code, "provider_failed");
});

/** A vault with one refused key per refused slot and a working key for the rest. */
function vault(refused: string[], keys: Record<string, string>) {
  const used: string[] = [];
  return {
    used,
    client: {
      rpc: (fn: string, args: Record<string, unknown>) => {
        if (fn === "suly_service_vault_list") {
          const rows = Object.keys(keys).map((slot) => ({
            slot_key: slot,
            label: `${slot} — owner@example.com`,
            allowed_actions: ["read"],
            max_uses: 500,
            uses_count: 0,
            has_value: true,
            created_at: "2026-12-13T00:00:00Z",
            updated_at: "2026-12-13T00:00:00Z",
            last_used_at: null,
            description: null,
          }));
          return Promise.resolve({ data: rows, error: null });
        }
        const slot = String(args.p_slot_key);
        used.push(slot);
        if (refused.includes(slot)) return Promise.resolve({ data: null, error: { message: "usage_ceiling_reached" } });
        return Promise.resolve({ data: keys[slot] ?? null, error: null });
      },
    },
  };
}

Deno.test("speech in: a refused first key hands the recording to the next provider", async () => {
  const store = vault(["groq", "groq_api_key"], { deepgram: "dg-key" });
  const chain = await resolveMediaChain(store.client, "user-1", "speechIn", noEnv);
  const urls: string[] = [];
  const result = await transcribeFromChain({
    chain,
    bytes: audio(),
    mime: "audio/ogg",
    fetchImpl: (input) => {
      urls.push(String(input));
      return Promise.resolve(json({
        results: { channels: [{ alternatives: [{ transcript: "الكلام اتسمع من الحساب التاني" }] }] },
        metadata: { duration: 2 },
      }));
    },
  });

  assertEquals(result.text, "الكلام اتسمع من الحساب التاني");
  assertEquals(urls.length, 1);
  assertEquals(urls[0].includes("api.deepgram.com"), true);
});

Deno.test("speech in: a provider that answers 401 moves on to the next key", async () => {
  const store = vault(["groq", "groq_api_key"], { deepgram: "dg-key" });
  const chain = await resolveMediaChain(store.client, "user-1", "speechIn", noEnv);
  let calls = 0;
  const result = await transcribeFromChain({
    chain,
    bytes: audio(),
    fetchImpl: (input) => {
      calls += 1;
      if (String(input).includes("deepgram")) {
        return Promise.resolve(json({ results: { channels: [{ alternatives: [{ transcript: "تمام" }] }] } }));
      }
      return Promise.resolve(json({}, 401));
    },
  });
  assertEquals(calls, 1);
  assertEquals(result.text, "تمام");
});

Deno.test("speech in: every key refused is one sentence, never an invented transcript", async () => {
  const store = vault(["groq", "groq_api_key", "deepgram", "assemblyai"], {});
  const chain = await resolveMediaChain(store.client, "user-1", "speechIn", noEnv);
  let failure: MediaError | null = null;
  try {
    await transcribeFromChain({ chain, bytes: audio() });
  } catch (error) {
    failure = error as MediaError;
  }
  assertEquals(failure?.code, "key_missing");
});

Deno.test("speech in: an empty recording is not sent to any provider", async () => {
  const store = vault([], { groq: "g" });
  const chain = await resolveMediaChain(store.client, "user-1", "speechIn", noEnv);
  let failure: MediaError | null = null;
  try {
    await transcribeFromChain({ chain, bytes: new Uint8Array(0) });
  } catch (error) {
    failure = error as MediaError;
  }
  assertEquals(failure?.code, "no_source");
  assertEquals(store.used.length, 0);
});
