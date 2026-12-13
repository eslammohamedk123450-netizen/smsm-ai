// The screen must not print a thrown message directly: that is how row 39 was broken while its test
// passed. Read the source and pin the call.
import { readFileSync } from "fs";
import { join } from "path";

const screen = readFileSync(join(__dirname, "../../../app/(protected)/chat.tsx"), "utf8");

describe("row 39 wiring", () => {
  it("the send-failure branch routes the reason through sendFailureNotice", () => {
    expect(screen).toContain("setError(sendFailureNotice(cause instanceof Error ? cause.message : \"\", isArabic))");
  });

  it("no banner on the screen prints a thrown Error's message directly", () => {
    // Every one of these used to read `cause instanceof Error ? cause.message : <Arabic fallback>`,
    // which means the Arabic fallback only ran when the thrown value was not an Error at all.
    expect(screen).not.toMatch(/setError\(cause instanceof Error \? cause\.message/);
    expect(screen).not.toMatch(/show\(cause instanceof Error \? cause\.message/);
    expect(screen).not.toMatch(/cause instanceof Error && cause\.message\.trim\(\)/);
    const guarded = (screen.match(/noticeFor\(cause, isArabic/g) ?? []).length;
    expect(guarded).toBeGreaterThanOrEqual(6);
  });
});
