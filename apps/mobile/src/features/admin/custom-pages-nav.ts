export interface CustomPageNavItem {
  page_key: string;
  title: string;
}

export type SettledCustomPages =
  | { status: "fulfilled"; value: unknown }
  | { status: "rejected"; reason: unknown };

export interface CustomPagesNav {
  pages: CustomPageNavItem[];
  notice: string | null;
}

const MAX_PAGES = 30;

/**
 * Custom pages are admin-built pages that appear in the sidebar. When the list
 * cannot be read the sidebar must say so: an admin who built a page and cannot
 * find it cannot tell a permission problem from a deleted page.
 */
export function resolveCustomPagesNav(settled: SettledCustomPages, isArabic: boolean): CustomPagesNav {
  if (settled.status === "rejected") {
    return {
      pages: [],
      notice: isArabic
        ? "تعذر تحميل الصفحات المخصصة، فهي غير ظاهرة في القائمة الآن."
        : "The custom pages could not be loaded, so they are not listed right now.",
    };
  }
  const rows = Array.isArray(settled.value) ? settled.value as Array<Record<string, unknown>> : [];
  const pages = rows
    .filter((row) => row?.status === "published" && typeof row.page_key === "string" && typeof row.title === "string")
    .slice(0, MAX_PAGES)
    .map((row) => ({ page_key: row.page_key as string, title: row.title as string }));
  return { pages, notice: null };
}
