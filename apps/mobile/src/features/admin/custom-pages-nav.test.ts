import { resolveCustomPagesNav } from "./custom-pages-nav";

describe("resolveCustomPagesNav", () => {
  test("says the custom pages could not be loaded instead of silently hiding them", () => {
    const nav = resolveCustomPagesNav({ status: "rejected", reason: new Error("Could not find the function suly_admin_list_custom_pages") }, true);

    expect(nav.pages).toEqual([]);
    expect(nav.notice).toContain("الصفحات المخصصة");
  });

  test("keeps only published pages with a usable key and title", () => {
    const nav = resolveCustomPagesNav({
      status: "fulfilled",
      value: [
        { page_key: "offers", title: "العروض", status: "published" },
        { page_key: "draft", title: "مسودة", status: "draft" },
        { page_key: 7, title: "مكسور", status: "published" },
      ],
    }, true);

    expect(nav.pages).toEqual([{ page_key: "offers", title: "العروض" }]);
    expect(nav.notice).toBeNull();
  });

  test("caps the sidebar at thirty pages", () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({ page_key: `p${index}`, title: `P${index}`, status: "published" }));
    const nav = resolveCustomPagesNav({ status: "fulfilled", value: rows }, true);

    expect(nav.pages).toHaveLength(30);
  });

  test("has no notice when the list loads", () => {
    const nav = resolveCustomPagesNav({ status: "fulfilled", value: [] }, true);

    expect(nav.notice).toBeNull();
  });
});
