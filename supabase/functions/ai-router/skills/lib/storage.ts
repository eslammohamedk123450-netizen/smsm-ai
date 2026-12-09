// Private storage for files a skill produces. Same bucket the rest of this platform uses
// (suly-media, private); the link handed back is a short-lived signed URL.

const BUCKET = "suly-media";

export function mediaUploader(supabase: any, userId: string, featureKey = "skills") {
  return async (input: { bytes: Uint8Array; filename: string; mime: string }) => {
    const safe = input.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "file";
    const path = `${userId}/skills/${featureKey}/${crypto.randomUUID()}/${safe}`;
    const up = await supabase.storage.from(BUCKET).upload(path, input.bytes, {
      contentType: input.mime,
      upsert: false,
    });
    if (up.error) throw new Error(`skill_upload_failed: ${up.error.message}`);
    const signed = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (signed.error || !signed.data?.signedUrl) throw new Error("skill_signed_url_failed");
    return { url: String(signed.data.signedUrl), path };
  };
}
