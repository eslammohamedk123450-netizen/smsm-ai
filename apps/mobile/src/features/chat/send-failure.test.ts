// Row 39 of the failure matrix. The old test asserted the Arabic sentence was present in the branch,
// which it was - in a branch a rejected fetch never reaches, because `cause` is an Error. These cases
// go through the same path the screen does.
import { noticeFor, sendFailureNotice } from "./send-failure";
import { GENERIC_FAILURE_SENTENCE } from "../../lib/errors/failure-sentences";

describe("sendFailureNotice", () => {
  it("an offline fetch never shows the platform's own English", () => {
    for (const raw of ["TypeError: Failed to fetch", "Network request failed", "AbortError"]) {
      const notice = sendFailureNotice(raw, true);
      expect(notice).toBe("تعذر إرسال الرسالة. تحقق من الاتصال وحاول مجددًا.");
      expect(/[A-Za-z]/.test(notice)).toBe(false);
    }
  });

  it("keeps one of our own sentences as the reason", () => {
    expect(sendFailureNotice(GENERIC_FAILURE_SENTENCE, true)).toBe(`تعذر إرسال الرسالة: ${GENERIC_FAILURE_SENTENCE}`);
  });

  it("says the plain sentence when there is no reason at all", () => {
    expect(sendFailureNotice("", true)).toBe("تعذر إرسال الرسالة. تحقق من الاتصال وحاول مجددًا.");
    expect(sendFailureNotice("   ", false)).toBe("Could not send the message. Check your connection and try again.");
  });
});

describe("noticeFor", () => {
  it("never prints a thrown Error's English", () => {
    const fallback = { ar: "تعذر تحميل المحادثة.", en: "Could not load conversation." };
    expect(noticeFor(new TypeError("Failed to fetch"), true, fallback)).toBe("تعذر تحميل المحادثة.");
    expect(noticeFor(new TypeError("Failed to fetch"), false, fallback)).toBe("Could not load conversation.");
  });

  it("keeps one of our own sentences, and nothing else", () => {
    const fallback = { ar: "تعذر تحميل المحادثة.", en: "Could not load conversation." };
    expect(noticeFor(new Error(GENERIC_FAILURE_SENTENCE), true, fallback)).toBe(GENERIC_FAILURE_SENTENCE);
    expect(noticeFor("TypeError: x", true, fallback)).toBe("تعذر تحميل المحادثة.");
    expect(noticeFor(undefined, true, fallback)).toBe("تعذر تحميل المحادثة.");
  });
});
