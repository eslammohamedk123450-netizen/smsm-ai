import { looksLikeSvgUrl } from "./SvgAwareImage";

describe("looksLikeSvgUrl", () => {
  it("recognises an SVG file behind a signed URL", () => {
    expect(looksLikeSvgUrl("https://example.supabase.co/storage/v1/object/sign/media/logo.svg?token=abc")).toBe(true);
    expect(looksLikeSvgUrl("https://example.supabase.co/media/logo.SVG")).toBe(true);
  });

  it("recognises a transform that asks for SVG", () => {
    expect(looksLikeSvgUrl("https://example.supabase.co/render/image/public/media/logo.png?format=svg")).toBe(true);
  });

  it("leaves bitmaps alone", () => {
    expect(looksLikeSvgUrl("https://example.supabase.co/media/photo.png?token=abc")).toBe(false);
    expect(looksLikeSvgUrl("https://example.supabase.co/media/photo.jpg")).toBe(false);
    expect(looksLikeSvgUrl("https://example.supabase.co/media/report.pdf")).toBe(false);
  });
});
