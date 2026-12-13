// File builders, ported from the Studio repo unchanged in behaviour.
//   Word   studio/agent/docx.ts          (markdown -> OOXML, zip store)
//   Excel  studio/research/xlsx.ts       (inline strings, RTL sheets)
//   Slides studio/documents/deck.ts      (ten native-shape layouts, RTL-first)
//   PDF    studio/documents/pdf.ts       (pdf-lib + Amiri/Naskh, Arabic reshaping)
import { buildDocx } from "../studio/agent/docx.ts";
import { buildXlsx, type Sheet } from "../studio/research/xlsx.ts";
import { buildRichPptx, coerceSlide, type DeckSlide, type SlideLayout } from "../studio/documents/deck.ts";
// The PDF writer is the only module in the skills tree that needs npm packages (pdf-lib and
// fontkit), so it is imported on the first PDF a skill builds, not when the router boots.

export const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const EXCEL_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const SLIDES_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const PDF_MIME = "application/pdf";

export function word(title: string, content: string, options?: { pageSize?: "a4" | "letter"; orientation?: "portrait" | "landscape"; toc?: boolean }): Uint8Array {
  return buildDocx(title, content, options ?? {});
}

export function excel(sheets: Sheet[]): Uint8Array {
  return buildXlsx(sheets);
}

export interface SimpleSlide {
  title?: string;
  bullets?: string[];
  body?: string;
}

/**
 * A deck from plain material: a hero slide, one cards slide per group of up to three points, and a
 * closing slide. coerceSlide is the Studio validator, so a slide that cannot be drawn is dropped
 * here rather than producing a broken file.
 */
export function slides(input: { title: string; subtitle?: string; slides: SimpleSlide[] }): Uint8Array {
  const built: DeckSlide[] = [];
  const hero = coerceSlide({ title: input.title, subtitle: input.subtitle }, "hero");
  if (hero) built.push(hero);
  for (const slide of input.slides) {
    const points = (slide.bullets ?? []).map((b) => String(b).trim()).filter(Boolean);
    const title = String(slide.title ?? "").trim();
    if (points.length >= 2) {
      const cards = points.slice(0, 3).map((point) => {
        const [head, ...rest] = point.split(/\s*[:：\-–]\s*/);
        return { title: (head ?? point).slice(0, 60), body: (rest.join(" - ") || point).slice(0, 220) };
      });
      const cardSlide = coerceSlide({ title, cards }, "cards");
      if (cardSlide) built.push(cardSlide);
      continue;
    }
    // A slide with one point gets the statement layout: large type and the accent rule under it.
    // It used to go to the grid layout with a single item, which grid refuses (it needs two), so
    // every thin slide vanished from the deck while the skill still reported success.
    const text = (points[0] ?? slide.body ?? "").trim();
    const statement = text
      ? coerceSlide({ kicker: title, statement: text }, "statement")
      : coerceSlide({ statement: title }, "statement");
    if (statement) built.push(statement);
  }
  const closing = coerceSlide({ title: "شكراً" }, "closing");
  if (closing) built.push(closing);
  const deck = { title: input.title, subtitle: input.subtitle, slides: built };
  return buildRichPptx(deck as any, { rtl: true });
}

export async function pdf(title: string, content: string, options: { toc?: boolean } = {}): Promise<Uint8Array> {
  const { buildPdf, DEFAULT_FORMAT } = await import("../studio/documents/pdf.ts");
  return await buildPdf(title, content, DEFAULT_FORMAT, { toc: options.toc === true });
}

export function slideLayouts(): SlideLayout[] {
  return ["hero", "agenda", "cards", "stat", "columns", "timeline", "compare", "quote", "grid", "statement", "closing"];
}
