import { Platform } from "react-native";
import * as Linking from "expo-linking";
import { supabase } from "../../lib/supabase/client";
import { fileRefPath } from "./file-link-parse";

const BUCKET = "suly-media";

export { FILE_REF_SCHEME, fileRefPath, hasFileLink, splitFileLinks } from "./file-link-parse";
export type { FileLink } from "./file-link-parse";

/**
 * Fetch the file and hand it to the person. On the web the bytes are downloaded from a blob, so the
 * address in the address bar is never a storage host. On a phone the app asks for a short-lived link
 * at the moment of the tap and opens it, so the link is created when it is used and never shown.
 */
export async function openFileLink(href: string): Promise<void> {
  const path = fileRefPath(href);
  if (!path) {
    await Linking.openURL(href);
    return;
  }
  if (Platform.OS === "web") {
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error || !data) throw new Error("تعذر تحميل الملف.");
    const url = URL.createObjectURL(data);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = path.split("/").pop() ?? "file";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
  const signed = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
  if (signed.error || !signed.data?.signedUrl) throw new Error("تعذر تحميل الملف.");
  await Linking.openURL(signed.data.signedUrl);
}
