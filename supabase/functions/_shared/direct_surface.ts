// supabase/functions/_shared/direct_surface.ts
//
// The direct path's tool surface was assembled from three places and declared in none: four tools
// from direct_loop_tools.ts, work.open from the same file but pushed only when a work door is
// wired, and file.make from documents_delivery.ts. Nothing compared the list a turn was offered
// against the list anyone believed it had, so a tool could exist in a module and never reach the
// model - or reach it and never be named anywhere. Measured on 16 Dec: the file.make step row
// existed while direct_loop_tools.ts named no such tool, and finding out which list was true took
// reading both modules.
//
// This is the declared list. The test beside it fails when a module's own tools and this list
// disagree, which is the only way to keep a surface honest that is built by pushing into an array.

/** On every direct turn: the tool is built from a dependency the path always has. */
export const DIRECT_SURFACE_REQUIRED = [
  "document.read",
  "web.search",
  "task.create",
  "memory.save",
  "file.make",
  "gmail.read",
  "calendar.read",
  "drive.read",
] as const;

/** Present only when the path was given something to wire it to (the work door). */
export const DIRECT_SURFACE_OPTIONAL = ["work.open"] as const;

export const DIRECT_SURFACE_TOOLS: readonly string[] = [...DIRECT_SURFACE_REQUIRED, ...DIRECT_SURFACE_OPTIONAL];

/**
 * What the assembled surface is missing, and what it carries that nobody declared.
 * A non-empty answer is a defect: the first means a turn cannot do what the list promises, the
 * second means a tool reached the model without anyone writing down that it would.
 */
export function directSurfaceGaps(
  names: readonly string[],
  options: { withOptional?: boolean } = {},
): { missing: string[]; undeclared: string[] } {
  const have = new Set(names);
  const declared = new Set(DIRECT_SURFACE_TOOLS);
  const required: readonly string[] = options.withOptional
    ? [...DIRECT_SURFACE_REQUIRED, ...DIRECT_SURFACE_OPTIONAL]
    : [...DIRECT_SURFACE_REQUIRED];
  return {
    missing: required.filter((name) => !have.has(name)),
    undeclared: [...have].filter((name) => !declared.has(name)),
  };
}

