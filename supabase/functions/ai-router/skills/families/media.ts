// Media: a picture from words, a changed copy of a picture the person already has, speech from text,
// and the words inside a recording.
//
// These four were the gap between the Studio screen and the chat: the Studio could generate an image
// while the chat had no skill for it, so the request died in planning. Each entry here calls the
// provider through _shared/media_generation.ts, stores the result as a real file in the library, and
// hands the turn a file to show - never a link to somebody's temporary storage.
//
// Three rules the text of every skill obeys, because a person reads it:
//  - the provider is never named, in a result or in a refusal;
//  - no credit, quota or price number appears anywhere, at any time;
//  - a failure is one plain sentence about what happened and what to do next.
import { fail, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";
import {
  editImage,
  generateImage,
  MediaError,
  mediaFailureText,
  resolveMediaKey,
  speak,
  sniffImage,
  transcribe,
  type ImageResult,
  type MediaSlot,
} from "../../../_shared/media_generation.ts";

const BUCKET = "suly-media";
/** Where a file this family made lives: the folder the library and the media gateway both accept. */
const FEATURE = "general";
const SIGNED_URL_SECONDS = 3600;
const MAX_SOURCE_BYTES = 24 * 1024 * 1024;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface StoredMedia {
  id: string | null;
  url: string;
  path: string;
}

/**
 * Store a produced file the way the rest of the platform stores one: the private bucket, a row in
 * global_media_assets so it appears in the library, and a short-lived link for the turn to show.
 *
 * The row carries no provider and no model name. A person looking at their own picture in the
 * library should see what it is, not which vendor drew it.
 */
export async function storeMedia(
  ctx: SkillContext,
  input: {
    bytes: Uint8Array;
    mime: string;
    extension: string;
    filename: string;
    metadata: Record<string, unknown>;
  },
): Promise<StoredMedia> {
  const path = `${ctx.userId}/${FEATURE}/${crypto.randomUUID()}.${input.extension}`;
  const storage = ctx.supabase?.storage;
  if (storage?.from) {
    const uploaded = await storage
      .from(BUCKET)
      .upload(path, input.bytes, { contentType: input.mime, upsert: false });
    if (!uploaded?.error) {
      const signed = await storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
      const url = signed?.data?.signedUrl ? String(signed.data.signedUrl) : "";
      const row = await ctx.supabase
        .from("global_media_assets")
        .insert({
          user_id: ctx.userId,
          feature_key: FEATURE,
          storage_provider: "supabase",
          bucket: BUCKET,
          object_key: path,
          public_url: null,
          mime_type: input.mime,
          size_bytes: input.bytes.byteLength,
          original_filename: input.filename,
          metadata: input.metadata,
          delivery_type: "authenticated",
          conversation_id: null,
          message_id: null,
          support_ticket_id: null,
        })
        .select("id")
        .single();
      if (url && row && !row.error && row.data?.id) {
        return { id: String(row.data.id), url, path };
      }
      // The file is stored and readable; only the library row failed. A link still reaches the
      // person, and the caller's log says what to repair, so this is not a failed request.
      ctx.log?.({ skill: "media", store: "asset_row_failed", path });
      if (url) return { id: null, url, path };
    }
  }
  // A caller that brings its own uploader (the tests, and any host without the bucket) still gets a
  // file back; the contract is the same one every other file skill uses.
  if (ctx.upload) {
    const stored = await ctx.upload({ bytes: input.bytes, filename: input.filename, mime: input.mime });
    return { id: null, url: stored.url, path: stored.path };
  }
  throw new Error("media_store_failed");
}

/** The bytes behind an address the person can see: https only, bounded, and refused in words. */
async function fetchSource(
  url: string,
  fetchImpl?: FetchLike,
): Promise<{ bytes: Uint8Array; mime: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new MediaError("no_source", "media_bad_url");
  }
  if (parsed.protocol !== "https:") throw new MediaError("no_source", "media_bad_url");
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => fetch(input, init));
  const response = await doFetch(parsed.toString(), { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!response?.ok) throw new MediaError("provider_unreachable", "media_source_unreachable");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new MediaError("no_source", "media_source_empty");
  if (bytes.length > MAX_SOURCE_BYTES) throw new MediaError("too_large", "media_source_too_large");
  const declared = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const sniffed = sniffImage(bytes);
  return { bytes, mime: sniffed?.mime ?? (declared || "application/octet-stream") };
}

/** One place that turns a media failure into the words a person reads, and logs the code. */
function refuse(skill: string, ctx: SkillContext, error: unknown): SkillResult {
  const code = error instanceof MediaError ? error.code : "provider_failed";
  ctx.log?.({ skill, code, detail: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  return fail(mediaFailureText(error), code);
}

/**
 * The image model this platform's own table points at: one active row, the default one first.
 *
 * This is the Studio's source of truth (`image-generator` reads the same row the same way), and the
 * chat now reads it too. Measured 22 Dec: the chat passed no model at all, so the shared file's
 * hardcoded name was used - agnes-image-2.5-flash - while the row said agnes-image-2.0-flash. Two
 * model names on one endpoint, and the row could not switch the chat path off.
 *
 * No name lives in code as a fallback: a build with no active row returns null and the caller says so
 * in one sentence, which is a fact the person can act on and a hardcoded name is not.
 */
export async function imageModelIdentifier(ctx: SkillContext): Promise<string | null> {
  try {
    const answer = await ctx.supabase
      .from("suly_media_generation_models")
      .select("model_identifier")
      .eq("service_type", "image")
      .eq("is_active", true)
      .order("is_default", { ascending: false })
      .limit(1)
      .maybeSingle();
    const row = (answer as { data?: { model_identifier?: unknown } } | null)?.data;
    const model = typeof row?.model_identifier === "string" ? row.model_identifier.trim() : "";
    return model || null;
  } catch {
    return null;
  }
}

async function requireKey(ctx: SkillContext, slot: MediaSlot): Promise<string | null> {
  const resolved = await resolveMediaKey(ctx.supabase, ctx.userId, slot);
  if (resolved?.key) return resolved.key;
  ctx.log?.({ skill: `media.${slot}`, code: "key_missing" });
  return null;
}

const NO_KEY = "الخدمة دي مش مربوطة على الحساب ده لسه، فمقدرتش أنفّذ الطلب. كلّم المسؤول عن الحساب يربطها.";

/**
 * The platform's own key for the image provider, for a person who has not connected one of their
 * own. The image model row names its provider, and the provider row holds the key in the vault; the
 * Studio's image generator reads it the very same way, so the Studio and the chat spend one key and
 * cannot disagree about whether pictures work. Service role only: a caller without it falls through
 * to the same plain sentence as before.
 */
async function platformImageKey(ctx: SkillContext): Promise<string | null> {
  try {
    const model = await ctx.supabase
      .from("suly_media_generation_models")
      .select("provider_id")
      .eq("service_type", "image")
      .eq("is_active", true)
      .order("is_default", { ascending: false })
      .limit(1)
      .maybeSingle();
    const providerId = (model as { data?: { provider_id?: number } } | null)?.data?.provider_id;
    if (!providerId) return null;
    const answer = await ctx.supabase.rpc("suly_service_get_provider_api_key", { p_provider_id: providerId });
    const value = (answer as { data?: unknown } | null)?.data;
    const key = typeof value === "string" ? value.trim() : "";
    if (!key) return null;
    ctx.log?.({ skill: "media.image", key: "platform" });
    return key;
  } catch {
    return null;
  }
}

/**
 * A transcript that came back as the name of a language is a broken answer, not a short one: the
 * speech model sometimes returns the word "English" instead of the words it heard. A caller must
 * never hand that to a person as a transcript.
 */
export function looksLikeLanguageName(text: string): boolean {
  const value = text.trim().toLowerCase().replace(/[.!،؟?]+$/g, "");
  return [
    "english", "arabic", "arabic (egypt)", "french", "spanish", "german", "italian", "turkish",
    "الإنجليزية", "الانجليزية", "العربية", "اللغة العربية", "اللغة الإنجليزية",
  ].includes(value);
}

export const MEDIA_SKILLS: SkillSpec[] = [
  {
    id: "media.image_generate",
    title: "توليد صورة",
    family: "media",
    description:
      "تولّد صورة جديدة من وصف المستخدم وتضعها في المحادثة كملف جاهز ومحفوظ في مكتبته. استخدمها عندما يطلب المستخدم صورة أو رسماً أو تصميماً بصرياً، بدل أن تقول إنك لا تستطيع رسم الصور.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    toolPath: "POST https://apihub.agnes-ai.com/v1/images/generations",
    props: {
      prompt: str(
        "وصف الصورة المطلوبة بكل تفاصيلها كما طلبها المستخدم: الموضوع، الأسلوب، الألوان، والمقاس إن ذكره",
      ),
    },
    required: ["prompt"],
    priceKey: "image_standard",
    source: "supabase/functions/image-generator/index.ts + services/image-edit.js (Studio) — provider call rebuilt in _shared/media_generation.ts",
    status: "native",
    needs: ["AGNES_API_KEY"],
    run: async (input, ctx) => {
      const prompt = String(input.prompt ?? "").trim();
      // Eight characters is the floor, not a word count: "صورة" and "image" are what a person says
      // when they want *a* picture and have not said which, and generating from that spends a call
      // to invent something nobody asked for.
      if (prompt.length < 8) {
        return fail("محتاج وصف واضح للصورة المطلوبة: إيه اللي فيها وإيه أسلوبها؟", "no_prompt");
      }
      const key = (await requireKey(ctx, "image")) ?? (await platformImageKey(ctx));
      if (!key) return fail(NO_KEY, "no_key");
      const model = await imageModelIdentifier(ctx);
      if (!model) return refuse("media.image_generate", ctx, new MediaError("no_model", "media_no_image_model"));
      let image: ImageResult;
      try {
        image = await generateImage({ prompt, key, model, fetchImpl: ctx.httpFetch });
      } catch (error) {
        return refuse("media.image_generate", ctx, error);
      }
      let stored: StoredMedia;
      try {
        stored = await storeMedia(ctx, {
          bytes: image.bytes,
          mime: image.mime,
          extension: image.extension,
          filename: `suly-image.${image.extension}`,
          metadata: {
            kind: "image",
            generated: true,
            prompt,
            width: image.width,
            height: image.height,
            source: "chat",
          },
        });
      } catch (error) {
        return refuse("media.image_generate", ctx, error);
      }
      return {
        ok: true,
        text:
          "الصورة جاهزة ومرفقة مع الرد، ومحفوظة في مكتبتك. لو عايز تعدّل فيها حاجة قولي إيه اللي يتغيّر بالظبط.",
        files: [
          {
            name: `suly-image.${image.extension}`,
            url: stored.url,
            mime: image.mime,
            bytes: image.bytes.byteLength,
          },
        ],
        data: { media_id: stored.id, path: stored.path },
      };
    },
  },
  {
    id: "media.image_edit",
    title: "تعديل صورة",
    family: "media",
    description:
      "تعدّل صورة موجود عند المستخدم حسب تعليماته وترجع نسخة جديدة، مع بقاء الأصل كما هو. استخدمها عندما يطلب المستخدم تغيير صورة عنده: إزالة شيء، تغيير خلفية، تعديل لون أو إضافة عنصر.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    toolPath: "POST https://apihub.agnes-ai.com/v1/images/generations (with the source photo)",
    props: {
      prompt: str("التعديل المطلوب بالظبط، بكلمات المستخدم ومعناها"),
      image_url: str("رابط الصورة الأصلية التي أرسلها المستخدم أو التي في مكتبته"),
    },
    required: ["prompt", "image_url"],
    priceKey: "image_edit",
    source: "supabase/functions/image-generator/index.ts + services/image-edit.js (Studio)",
    status: "native",
    needs: ["AGNES_API_KEY"],
    run: async (input, ctx) => {
      const prompt = String(input.prompt ?? "").trim();
      const imageUrl = String(input.image_url ?? "").trim();
      if (prompt.length < 8) return fail("محتاج أعرف التعديل المطلوب بالظبط: إيه اللي يتغيّر في الصورة؟", "no_prompt");
      if (!imageUrl) return fail("محتاج رابط الصورة اللي هعدّلها، أو يبعتها مع رسالته.", "no_image");
      const key = (await requireKey(ctx, "image")) ?? (await platformImageKey(ctx));
      if (!key) return fail(NO_KEY, "no_key");
      const model = await imageModelIdentifier(ctx);
      if (!model) return refuse("media.image_edit", ctx, new MediaError("no_model", "media_no_image_model"));
      let source: { bytes: Uint8Array; mime: string };
      let image: ImageResult;
      try {
        source = await fetchSource(imageUrl, ctx.httpFetch);
        image = await editImage({
          prompt,
          sourceBytes: source.bytes,
          sourceMime: source.mime,
          key,
          model,
          fetchImpl: ctx.httpFetch,
        });
      } catch (error) {
        return refuse("media.image_edit", ctx, error);
      }
      let stored: StoredMedia;
      try {
        // A new object every time: the source bytes are read, never written, so the original file
        // in the library is exactly as it was before the request.
        stored = await storeMedia(ctx, {
          bytes: image.bytes,
          mime: image.mime,
          extension: image.extension,
          filename: `suly-image-edit.${image.extension}`,
          metadata: {
            kind: "image",
            generated: true,
            edited: true,
            prompt,
            width: image.width,
            height: image.height,
            source: "chat",
          },
        });
      } catch (error) {
        return refuse("media.image_edit", ctx, error);
      }
      return {
        ok: true,
        text:
          "النسخة المعدّلة جاهزة ومرفقة مع الرد، والأصل زي ما هو في مكتبتك. قولي لو محتاج تعديل تاني.",
        files: [
          {
            name: `suly-image-edit.${image.extension}`,
            url: stored.url,
            mime: image.mime,
            bytes: image.bytes.byteLength,
          },
        ],
        data: { media_id: stored.id, path: stored.path, original_untouched: true },
      };
    },
  },
  {
    id: "media.text_to_speech",
    title: "تحويل النص لصوت",
    family: "media",
    description:
      "تحوّل نصاً عربياً إلى صوت مسموع وتضع الملف في المحادثة. استخدمها عندما يطلب المستخدم سماع النص أو تسجيلاً صوتياً له، بدل أن تقول إنك لا تستطيع إنتاج صوت.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    toolPath: "POST https://api.sws.speechify.com/v1/audio/speech",
    props: {
      text: str("النص المطلوب نطقه كما كتبه المستخدم أو كما طلبه"),
    },
    required: ["text"],
    priceKey: "voice_tts",
    source: "supabase/functions/voice/index.ts (action=tts) — provider call rebuilt in _shared/media_generation.ts",
    status: "native",
    needs: ["SPEECHIFY_API_KEY"],
    run: async (input, ctx) => {
      const text = String(input.text ?? "").trim();
      if (text.length < 2) return fail("محتاج النص اللي هنطقه.", "no_text");
      const key = await requireKey(ctx, "speechOut");
      if (!key) return fail(NO_KEY, "no_key");
      let speech;
      try {
        speech = await speak({ text, key, fetchImpl: ctx.httpFetch });
      } catch (error) {
        return refuse("media.text_to_speech", ctx, error);
      }
      let stored: StoredMedia;
      try {
        stored = await storeMedia(ctx, {
          bytes: speech.bytes,
          mime: speech.mime,
          extension: speech.extension,
          filename: `suly-voice.${speech.extension}`,
          metadata: {
            kind: "audio",
            generated: true,
            duration_seconds: Math.round(speech.seconds * 10) / 10,
            source: "chat",
          },
        });
      } catch (error) {
        return refuse("media.text_to_speech", ctx, error);
      }
      return {
        ok: true,
        text: `الصوت جاهز ومرفق مع الرد، مدته ${Math.max(1, Math.round(speech.seconds))} ثانية تقريباً. لو عايز أبطّأه أو أطوّل النص قولي.`,
        files: [
          {
            name: `suly-voice.${speech.extension}`,
            url: stored.url,
            mime: speech.mime,
            bytes: speech.bytes.byteLength,
          },
        ],
        data: { media_id: stored.id, path: stored.path, seconds: speech.seconds },
      };
    },
  },
  {
    id: "media.transcribe",
    title: "تفريغ صوتي",
    family: "media",
    description:
      "تفرّغ تسجيلاً صوتياً إلى نص عربي مكتوب. استخدمها عندما يرسل المستخدم رابط تسجيل أو ملف صوتي ويطلب تفريغه أو نصه، بدل أن تطلب منه كتابة الكلام.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    toolPath: "POST https://api.groq.com/openai/v1/audio/transcriptions",
    props: {
      audio_url: str("رابط التسجيل الصوتي الذي أرسله المستخدم أو الذي في مكتبته"),
      language: str("لغة التسجيل إن ذكرها المستخدم (ar للعربية)، وإلا اتركها فاضية"),
    },
    required: ["audio_url"],
    priceKey: "voice_stt",
    source: "supabase/functions/voice/index.ts (action=stt) — provider call rebuilt in _shared/media_generation.ts",
    status: "native",
    needs: ["GROQ_API_KEY"],
    run: async (input, ctx) => {
      const audioUrl = String(input.audio_url ?? "").trim();
      if (!audioUrl) return fail("محتاج رابط التسجيل اللي هفرّغه، أو يبعته مع رسالته.", "no_audio");
      const language = String(input.language ?? "").trim() || "ar";
      const key = await requireKey(ctx, "speechIn");
      if (!key) return fail(NO_KEY, "no_key");
      let source: { bytes: Uint8Array; mime: string };
      let transcript;
      try {
        source = await fetchSource(audioUrl, ctx.httpFetch);
        transcript = await transcribe({
          bytes: source.bytes,
          mime: source.mime,
          language,
          key,
          fetchImpl: ctx.httpFetch,
        });
      } catch (error) {
        return refuse("media.transcribe", ctx, error);
      }
      if (looksLikeLanguageName(transcript.text)) {
        return refuse("media.transcribe", ctx, new MediaError("bad_response", "media_transcript_is_language"));
      }
      return {
        ok: true,
        text: transcript.text,
        data: { language: transcript.language, seconds: transcript.seconds },
      };
    },
  },
];

/**
 * Video generation: catalogued, not built. It needs a decision this lane cannot make - which provider
 * to pay for seconds of rendered video - so it is listed with what it needs and runs nothing. The
 * planner never sees it; the catalog shows it greyed with the plain reason.
 */

