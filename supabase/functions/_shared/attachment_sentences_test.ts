// A sentence must never promise that trying again will fix a missing capability.
import { ATTACHMENT_SENTENCES, attachmentSentenceForMissingCapabilities } from "./attachment_sentences.ts";

Deno.test("an image turn names the missing capability instead of asking to retry", () => {
  const sentence = attachmentSentenceForMissingCapabilities(["chat", "vision"]);
  if (sentence !== ATTACHMENT_SENTENCES.vision) throw new Error("An image turn must get the vision sentence");
  if (sentence?.includes("جرّب تاني")) throw new Error("A missing capability must never read as a temporary fault");
});

Deno.test("the sentence is used only when the medium is the whole cause", () => {
  if (attachmentSentenceForMissingCapabilities(["chat"]) !== null) throw new Error("A plain turn has no attachment sentence");
  if (attachmentSentenceForMissingCapabilities(["chat", "vision", "gmail"]) !== null) {
    throw new Error("With a connector also missing, the cause is not the image");
  }
  if (attachmentSentenceForMissingCapabilities(["chat", "video"]) !== null) {
    throw new Error("Video has no sentence of its own yet, so it falls back rather than borrowing the image one");
  }
});

Deno.test("audio has its own words, and they do not promise a retry", () => {
  if (!ATTACHMENT_SENTENCES.audio.includes("الصوتية")) throw new Error("The audio sentence must name audio");
  if (ATTACHMENT_SENTENCES.audio.includes("جرّب تاني")) throw new Error("Audio is unfinished, not temporarily down");
});
