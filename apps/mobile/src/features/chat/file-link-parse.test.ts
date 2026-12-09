import { fileRefPath, hasFileLink, splitFileLinks } from "./file-link-parse";

describe("file links in a reply", () => {
  test("a file reference becomes a card with the name and our own handle", () => {
    const parts = splitFileLinks("الملف جاهز: خطة.pdf\n[خطة.pdf](solina-file:user%2Fskills%2Fchat%2Fid%2F%D8%AE%D8%B7%D8%A9.pdf)");
    const file = parts.find((part) => part.file)?.file;
    expect(file?.name).toBe("خطة.pdf");
    expect(fileRefPath(file!.href)).toBe("user/skills/chat/id/خطة.pdf");
    expect(parts[0].text).toContain("الملف جاهز");
  });

  test("an older storage link is still a card, so its host is never printed", () => {
    const href = "https://example.supabase.co/storage/v1/object/sign/suly-media/a/b.pdf?token=x";
    const parts = splitFileLinks(`جاهز\n[ب.pdf](${href})`);
    expect(parts.find((part) => part.file)?.file?.href).toBe(href);
    expect(fileRefPath(href)).toBeNull();
  });

  test("plain prose has no file", () => {
    expect(hasFileLink("تمام، الملف جاهز")).toBe(false);
    expect(hasFileLink("[اسم](solina-file:a/b.pdf)")).toBe(true);
  });

  test("a reference that tries to climb out of the bucket is refused", () => {
    expect(fileRefPath("solina-file:..%2F..%2Fetc%2Fpasswd")).toBeNull();
  });
});
