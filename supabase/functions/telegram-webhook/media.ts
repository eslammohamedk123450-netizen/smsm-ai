/**
 * Getting a file from Telegram into the agent's hands.
 *
 * The router does not accept bytes: it accepts the id of an asset it can verify, and it will only
 * read one that belongs to this user, this conversation and this exact user message. So a file
 * from the chat has to travel the same road a file from the app travels, and this module takes
 * that road rather than inventing a second one:
 *
 *   media-gateway sign_upload  ->  storage signed upload  ->  media-gateway register  ->  asset id
 *
 * The calls are made with the user's own minted session, never the service role, so the gateway's
 * own checks (feature, size, mime, that the message is theirs) run exactly as they run for the app.
 * A channel that could register an asset with the service role would be a way around all of them.
 */

import type { FetchLike } from "./telegram_api.ts";

/** The gateway's own two buckets for what we send it: a picture, or everything else. */
export type MediaResourceType = "image" | "video" | "raw";

export interface FileInput {
  /** The user's short-lived session token; the gateway derives the owner from it. */
  accessToken: string;
  conversationId: string;
  messageId: string;
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  resourceType: MediaResourceType;
}

export interface UploadedFile {
  assetId: string;
  url: string | null;
}

export interface MediaUploader {
  /** Null means the file did not reach the library, and the person is told so. */
  uploadFile(input: FileInput): Promise<UploadedFile | null>;
}

export interface MediaUploaderOptions {
  supabaseUrl: string;
  anonKey: string;
  fetchImpl?: FetchLike;
  /** Which feature namespace the asset lands in. The router only reads "chat". */
  featureKey?: string;
}

const DEFAULT_FEATURE = "chat";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function createMediaUploader(
  options: MediaUploaderOptions,
): MediaUploader {
  const fetchImpl: FetchLike = options.fetchImpl ??
    ((url, init) => fetch(url, init));
  const gateway = `${options.supabaseUrl}/functions/v1/media-gateway`;
  const featureKey = options.featureKey ?? DEFAULT_FEATURE;

  const gatewayCall = async (
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> => {
    const response = await fetchImpl(gateway, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: options.anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) return null;
    return asRecord(await response.json().catch(() => null));
  };

  return {
    async uploadFile(input: FileInput): Promise<UploadedFile | null> {
      const context = {
        feature_key: featureKey,
        resource_type: input.resourceType,
        mime_type: input.mimeType,
        size_bytes: input.bytes.byteLength,
        original_filename: input.filename,
        conversation_id: input.conversationId,
        message_id: input.messageId,
        support_ticket_id: null,
      };
      const signed = await gatewayCall(input.accessToken, {
        action: "sign_upload",
        ...context,
      });
      const bucket = typeof signed?.bucket === "string" ? signed.bucket : "";
      const objectKey = typeof signed?.object_key === "string"
        ? signed.object_key
        : "";
      const token = typeof signed?.token === "string" ? signed.token : "";
      if (!bucket || !objectKey || !token) return null;

      const uploadBytes = new Uint8Array(input.bytes.byteLength);
      uploadBytes.set(input.bytes);
      const upload = await fetchImpl(
        `${options.supabaseUrl}/storage/v1/object/upload/sign/${bucket}/${objectKey}?token=${encodeURIComponent(token)}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": input.mimeType,
            "x-upsert": "false",
          },
          body: uploadBytes.buffer,
        },
      );
      if (!upload.ok) return null;

      const registered = await gatewayCall(input.accessToken, {
        action: "register",
        ...context,
        object_key: objectKey,
      });
      const assetId = typeof registered?.id === "string" ? registered.id : "";
      if (!assetId) return null;
      return {
        assetId,
        url: typeof registered?.url === "string" ? registered.url : null,
      };
    },
  };
}
