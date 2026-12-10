import { retryFailureNotice } from "./retry-failure";
import { GENERIC_FAILURE_SENTENCE } from "../../lib/errors/failure-sentences";

describe("retryFailureNotice", () => {
  it("keeps one of our own sentences as the reason", () => {
    expect(retryFailureNotice(GENERIC_FAILURE_SENTENCE, true)).toContain(GENERIC_FAILURE_SENTENCE);
    expect(retryFailureNotice(GENERIC_FAILURE_SENTENCE, true).startsWith("تعذر إكمال الرد بعد إعادة المحاولة:")).toBe(true);
  });

  it("never prints the platform's own English after an Arabic prefix", () => {
    const raw = "TypeError: Failed to fetch";
    expect(retryFailureNotice(raw, true)).toBe("تعذر إكمال الرد بعد إعادة المحاولة. يمكنك المحاولة مرة أخرى.");
    expect(retryFailureNotice(raw, false)).toBe("The response could not be completed after retry. You can try again.");
  });

  it("says the plain sentence when there is no reason at all", () => {
    expect(retryFailureNotice("", true)).toBe("تعذر إكمال الرد بعد إعادة المحاولة. يمكنك المحاولة مرة أخرى.");
    expect(retryFailureNotice("   ", true)).toBe("تعذر إكمال الرد بعد إعادة المحاولة. يمكنك المحاولة مرة أخرى.");
  });
});
