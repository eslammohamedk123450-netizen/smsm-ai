import { AttachmentUploadError, attachmentUploadFailedNotice, uploadFailureReason } from "./upload-failure";

const withCode = (code: string, message: string): Error => Object.assign(new Error(message), { code });

describe("uploadFailureReason", () => {
  it("reads the upload's own codes before its words", () => {
    expect(uploadFailureReason(withCode("too_large", "whatever"))).toBe("too_large");
    expect(uploadFailureReason(withCode("unauthenticated", "whatever"))).toBe("signed_out");
    expect(uploadFailureReason(withCode("register_failed", "whatever"))).toBe("not_saved");
    expect(uploadFailureReason(withCode("sign_failed", "whatever"))).toBe("network");
  });

  it("falls back to the message when there is no code", () => {
    expect(uploadFailureReason(new Error("Payload Too Large"))).toBe("too_large");
    expect(uploadFailureReason(new Error("Failed to fetch"))).toBe("network");
    expect(uploadFailureReason(new Error("new row violates row-level security policy"))).toBe("unknown");
    expect(uploadFailureReason(undefined)).toBe("unknown");
  });
});

describe("attachmentUploadFailedNotice", () => {
  it("names the file and the reason in plain Arabic", () => {
    const notice = attachmentUploadFailedNotice("تقرير.pdf", withCode("too_large", "413 payload too large"), true);
    expect(notice).toContain("«تقرير.pdf»");
    expect(notice).toContain("حجمه أكبر من المسموح");
    // Nothing technical, no count, no raw error text.
    expect(notice).not.toContain("413");
    expect(notice).not.toMatch(/payload|upload_failed|too_large|supabase|storage/i);
    expect(notice).not.toMatch(/\d/);
  });

  it("never passes the error's own message through, whatever language it is in", () => {
    const raw = "new row violates row-level security policy for table \"media_assets\"";
    const notice = attachmentUploadFailedNotice("photo.jpg", new Error(raw), true);
    expect(notice).not.toContain("row-level security");
    expect(notice).not.toContain("media_assets");
    expect(notice).toContain("«photo.jpg»");
    expect(notice).toContain("حصلت مشكلة");
  });

  it("says the connection dropped when it did, and offers the retry", () => {
    const notice = attachmentUploadFailedNotice("voice.m4a", new Error("Failed to fetch"), true);
    expect(notice).toContain("«voice.m4a»");
    expect(notice).toContain("النت قطع");
    expect(notice).toContain("جرّب تاني");
  });

  it("still reads as a sentence when the file has no name", () => {
    const notice = attachmentUploadFailedNotice("", withCode("empty", ""), true);
    expect(notice).toContain("الملف");
    expect(notice).not.toContain("«»");
  });

  it("keeps an English sentence for the English interface, with the same file named", () => {
    const notice = attachmentUploadFailedNotice("photo.jpg", withCode("too_large", ""), false);
    expect(notice).toContain("\"photo.jpg\"");
    expect(notice).toContain("bigger than what is allowed");
    expect(notice).not.toContain("too_large");
  });

  it("carries the sentence as the error the banner shows", () => {
    const cause = withCode("too_large", "413");
    const error = new AttachmentUploadError(attachmentUploadFailedNotice("a.png", cause, true), cause);
    expect(error.message).toContain("«a.png»");
    expect(error.original).toBe(cause);
    expect(error.name).toBe("AttachmentUploadError");
  });
});
