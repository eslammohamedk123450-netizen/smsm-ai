import { parseInline } from "./markdown-inline";

describe("parseInline", () => {
  it("keeps a bold run as a bold token instead of dropping it", () => {
    const tokens = parseInline("في حدود تتراوح بين **49.80 إلى نحو 52.85 جنيه** حسب الفترة");
    expect(tokens.map((token) => token.type)).toEqual(["text", "bold", "text"]);
    expect(tokens[1].text).toBe("49.80 إلى نحو 52.85 جنيه");
    expect(tokens[0].text).toContain("تتراوح بين");
    expect(tokens[2].text).toContain("حسب الفترة");
  });

  it("keeps italics, inline code, links and images", () => {
    expect(parseInline("a *b* c")[1]).toEqual({ type: "italic", text: "b" });
    expect(parseInline("a _b_ c")[1]).toEqual({ type: "italic", text: "b" });
    expect(parseInline("a `x = 1` b")[1]).toEqual({ type: "code", text: "x = 1" });
    expect(parseInline("انظر [هنا](https://example.com/x) الآن")[1]).toEqual({ type: "link", text: "هنا", url: "https://example.com/x" });
    expect(parseInline("![شعار](https://example.com/a.png)")[0]).toEqual({ type: "image", text: "شعار", url: "https://example.com/a.png" });
  });

  it("turns a bare url into a link and keeps trailing punctuation", () => {
    const tokens = parseInline("المصدر https://example.com/x.");
    expect(tokens[1]).toEqual({ type: "link", text: "https://example.com/x", url: "https://example.com/x" });
    expect(tokens[2]).toEqual({ type: "text", text: "." });
  });

  it("leaves plain Arabic text as one text run", () => {
    const tokens = parseInline("الدولار بكام النهاردة في مصر؟");
    expect(tokens).toEqual([{ type: "text", text: "الدولار بكام النهاردة في مصر؟" }]);
  });
});
