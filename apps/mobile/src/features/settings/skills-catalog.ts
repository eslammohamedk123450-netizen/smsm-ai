import { supabase } from "../../lib/supabase/client";
import { SKILLS_CATALOG_FIXTURE } from "./skills-catalog.fixture";

/** One skill as the skills-catalog function reports it. Availability is decided server-side. */
export type CatalogSkill = {
  id: string;
  title: string;
  description: string;
  family: string;
  runner: string;
  status: string;
  available: boolean;
  reasonAr: string | null;
  needs: string[];
  /**
   * The connected account this row waits on, as a Composio toolkit slug, or null when a connection
   * is not what is missing. The screen needs the slug to start the right flow.
   */
  connectToolkit: string | null;
};

export type CatalogFamily = {
  key: string;
  labelAr: string;
  labelEn: string;
  total: number;
  available: number;
  skills: CatalogSkill[];
};

export type CatalogView = {
  families: CatalogFamily[];
  counts: { total: number; available: number };
  generatedAt: string;
};

/**
 * Where the skills screen reads its list. This is the one line to change: false reads the live
 * function, true reads the saved response in skills-catalog.fixture.ts while the function is not
 * deployed. The screen states plainly on the page when it is showing the saved copy.
 */
export const USE_SAVED_SKILLS_CATALOG = false;

export const SKILLS_CATALOG_FUNCTION = "skills-catalog";
export const SKILLS_CATALOG_IS_FIXTURE: boolean = USE_SAVED_SKILLS_CATALOG;

function isCatalogView(value: unknown): value is CatalogView {
  const view = value as CatalogView | null;
  return Boolean(
    view
      && Array.isArray(view.families)
      && view.families.every((family) => Array.isArray(family?.skills))
      && typeof view.counts?.total === "number"
      && typeof view.counts?.available === "number",
  );
}

export async function loadSkillsCatalog(): Promise<CatalogView> {
  if (USE_SAVED_SKILLS_CATALOG) return SKILLS_CATALOG_FIXTURE;
  const { data, error } = await supabase.functions.invoke(SKILLS_CATALOG_FUNCTION, { body: {} });
  if (error) throw error;
  if (!isCatalogView(data)) throw new Error("catalog_unavailable");
  return data;
}
