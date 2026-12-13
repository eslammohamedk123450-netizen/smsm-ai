// A failure record without the turn's request id is a record nobody can follow up. The screen captures
// it from the send and hands it to every failure record it writes.
import { readFileSync } from "fs";
import { join } from "path";

const screen = readFileSync(join(__dirname, "../../../app/(protected)/chat.tsx"), "utf8");

describe("client failure records carry the request id", () => {
  it("captures the id the service generates for the send", () => {
    expect(screen).toMatch(/onRequestId\(requestId\) \{\s*requestIdRef\.current = requestId;/);
  });

  it("hands it to all four failure records", () => {
    // The four records, by the fragment that identifies each one exactly. "send_failed" is a substring
    // of "send_failed_after_retry" and is an errorCode rather than a step key, so a loose match made
    // the first version of this test pass while one record had lost the id.
    const fragments = [
      'stepKey: "send_failed_after_retry"',
      'errorCode: "send_failed"',
      'errorCode: "retry_failed"',
      'stepKey: "response"',
    ];
    for (const fragment of fragments) {
      const line = screen.split("\n").find((row) => row.includes("logFrictionEvent") && row.includes(fragment));
      expect(line).toBeDefined();
      expect(line).toContain("requestId: requestIdRef.current");
    }
  });
});
