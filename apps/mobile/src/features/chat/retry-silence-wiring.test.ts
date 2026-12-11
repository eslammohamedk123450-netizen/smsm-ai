// Row 12 of the failure matrix: a stream that ends with no closing event is retried once, and the
// retry is not silent.
//
// The screen cannot be rendered in this suite, so the wiring is read from the source and the parts
// that carry the behaviour are pinned by pattern. Proven by removal: delete the wait, the retry call,
// or the banner and one of these fails.
import { readFileSync } from "fs";
import { join } from "path";

const screen = readFileSync(join(__dirname, "../../../app/(protected)/chat.tsx"), "utf8");

describe("row 12: the retry after an incomplete stream", () => {
  it("waits, then retries the assistant once, without resending the user's message", () => {
    const waitThenRetry = /setTimeout\(resolve, 1_500\)[\s\S]{0,220}retryAssistant\(/;
    expect(waitThenRetry.test(screen)).toBe(true);
    // The user's row is already saved; a resend would duplicate it.
    const branch = screen.slice(screen.search(waitThenRetry));
    const upToCatch = branch.slice(0, branch.indexOf("} catch (retryCause)"));
    expect(upToCatch).not.toContain("sendMessage(");
  });

  it("does not retry when the stream completed or nothing was saved", () => {
    expect(screen).toMatch(/savedUserMessage && savedUserMessageId && id && !streamCompleted && !writeApproval/);
  });

  it("the retry is not silent: a second failure sets the banner and its retry action", () => {
    expect(screen).toMatch(/setRetryFailure\(\{ conversationId: id, userMessageId: savedUserMessageId \}\)/);
    expect(screen).toMatch(/setError\(retryFailureNotice\(/);
    // The banner is rendered only while that state is set, and it carries the action.
    expect(screen).toMatch(/retryFailure \? <View style=\{styles\.retryWarning\}/);
    expect(screen).toMatch(/accessibilityLabel=\{isArabic \? "إعادة محاولة الرد" : "Retry response"\}/);
  });

  it("the banner's sentence is one of ours, never the platform's English", () => {
    // The reason goes through retryFailureNotice, which keeps only our own sentences.
    const call = /setError\(retryFailureNotice\(retryCause instanceof Error \? retryCause\.message : "", isArabic\)\)/;
    expect(call.test(screen)).toBe(true);
    expect(screen).not.toMatch(/setError\(retryCause\.message\)/);
  });
});
