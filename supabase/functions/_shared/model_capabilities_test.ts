import { capabilityDeclaredByAnyModel, capabilityForMime, isUndeliverableAttachment, modelCapabilitiesForAttachments, parseModelCapabilities, supportsModelCapabilities } from "./model_capabilities.ts";

Deno.test("legacy model capabilities remain text-chat capable by default", () => {
  const capabilities = parseModelCapabilities('{"streaming":true}');
  if (!capabilities.chat || capabilities.vision || capabilities.pdf || capabilities.word || capabilities.video) {
    throw new Error("Legacy catalog entries must remain text-only unless a capability is explicitly enabled.");
  }
});

Deno.test("multimodal routing requires every declared capability", () => {
  const model = '{"chat":true,"vision":true,"pdf":true,"word":false,"video":false}';
  if (!supportsModelCapabilities(model, ["chat", "vision", "pdf"])) throw new Error("Expected compatible image/PDF model.");
  if (supportsModelCapabilities(model, ["chat", "vision", "word"])) throw new Error("A model without Word support must not be selected.");
  if (supportsModelCapabilities(null, ["vision"])) throw new Error("Legacy text models must not receive image requests.");
});

Deno.test("connector routing requires the explicitly assigned connector capability", () => {
  const gmailModel = '{"chat":true,"gmail":true}';
  if (!supportsModelCapabilities(gmailModel, ["chat", "gmail"])) throw new Error("Expected Gmail-capable model.");
  if (supportsModelCapabilities(gmailModel, ["chat", "github"])) throw new Error("A Gmail-only model must not receive GitHub data.");
});

Deno.test("file MIME/name identifies its routing capability", () => {
  const cases: Array<[string, string, string | null]> = [
    ["image/jpeg", "photo.jpg", "vision"],
    ["application/pdf", "report.pdf", "pdf"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "report.docx", "word"],
    ["video/mp4", "clip.mp4", "video"],
    ["text/plain", "notes.txt", "chat"],
    ["application/octet-stream", "archive.bin", null],
  ];
  for (const [mime, name, expected] of cases) {
    if (capabilityForMime(mime, name) !== expected) throw new Error(`Unexpected capability for ${mime} ${name}.`);
  }
});

Deno.test("a capability no model declares is never required", () => {
  if (capabilityDeclaredByAnyModel([], "google_calendar")) throw new Error("No models must declare nothing");
  if (capabilityDeclaredByAnyModel(['{"chat":true,"gmail":true}'], "google_calendar")) {
    throw new Error("A model without the calendar capability must not make it required");
  }
  if (!capabilityDeclaredByAnyModel(['{"chat":true}', null, '{"chat":true,"google_calendar":true}'], "google_calendar")) {
    throw new Error("One declaring model is enough to make the capability usable");
  }
  if (!parseModelCapabilities('{"google_calendar":true}').google_calendar) {
    throw new Error("The calendar capability must parse from capabilities_json");
  }
});

// A turn carrying a document needs the model to read text, not to accept a document: the file is
// converted to text at intake. Measured 2026-12-15: the PDF requirement took the eligible set to
// zero, and a PDF turn answered no_eligible_model while the same sentence without the file worked.
Deno.test("only media the model actually receives is required of the model", () => {
  if (modelCapabilitiesForAttachments([{ capability: "pdf" }]).length !== 0) {
    throw new Error("A PDF is extracted to text at intake, so it must not require a model capability");
  }
  if (modelCapabilitiesForAttachments([{ capability: "word" }, { capability: "chat" }]).length !== 0) {
    throw new Error("Word and text files are extracted too, and must not require a model capability");
  }
  const mixed = modelCapabilitiesForAttachments([{ capability: "pdf" }, { capability: "vision" }, { capability: "vision" }]);
  if (mixed.join(",") !== "vision") throw new Error("Only delivered media may be required, and once each");
  if (modelCapabilitiesForAttachments([{ capability: "video" }]).join(",") !== "video") {
    throw new Error("A video is delivered as media, so it is still required");
  }
});

Deno.test("a PDF turn finds the pool, and an image turn still does not", () => {
  // The shape of every automatically placed row: the probe proves the model answers, nothing else.
  const poolRow = '{"chat":true,"catalog_discovered":true}';
  if (supportsModelCapabilities(poolRow, ["chat", "pdf"])) throw new Error("the old requirement could never be met");
  if (!supportsModelCapabilities(poolRow, ["chat", ...modelCapabilitiesForAttachments([{ capability: "pdf" }])])) {
    throw new Error("a PDF is text by the time a model sees it, so the pool can serve it");
  }
  if (supportsModelCapabilities(poolRow, ["chat", ...modelCapabilitiesForAttachments([{ capability: "vision" }])])) {
    throw new Error("an image really does need a vision model, and the pool has none");
  }
});

Deno.test("a media type that is accepted but never delivered is refused at intake", () => {
  if (!isUndeliverableAttachment("audio")) throw new Error("Audio is transcribed at intake and never reaches a model, so it is never a required capability");
  if (isUndeliverableAttachment("vision") || isUndeliverableAttachment("pdf")) {
    throw new Error("Only the undelivered type is refused");
  }
});
