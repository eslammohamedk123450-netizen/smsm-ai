import { DIRECT_SURFACE_OPTIONAL, DIRECT_SURFACE_REQUIRED, DIRECT_SURFACE_TOOLS, directSurfaceGaps } from "./direct_surface.ts";
import { directLoopTools, workOpenTool } from "./direct_loop_tools.ts";
import { documentsDeliveryTool } from "./documents_delivery.ts";
import { gmailReadTool } from "./gmail_read.ts";
import { calendarReadTool } from "./calendar_read.ts";
import { driveReadTool } from "./drive_read.ts";

const stubDeps = {
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "test-key",
  fetchImpl: (() => Promise.resolve(new Response("{}"))) as unknown as typeof fetch,
  client: {} as never,
  searchKey: (() => Promise.resolve({ endpoint: "", key: "" })) as never,
};

/**
 * The direct path's surface is built by pushing into an array in minimal_chat, from four modules.
 * Measured on 16 Dec: gmail.read reached his turn and appeared in no list anyone could read, and
 * file.make showed up in a step row while direct_loop_tools.ts named no such tool. So every factory
 * is asked for its tool here and the names are held against the declared list in both directions.
 */
function surfaceFromTheModules(): string[] {
  return [
    ...directLoopTools(stubDeps).map((tool) => tool.name),
    workOpenTool((() => Promise.resolve({ enqueued: true })) as never).name,
    documentsDeliveryTool({} as never).name,
    gmailReadTool({} as never).name,
    calendarReadTool({} as never).name,
    driveReadTool({} as never).name,
  ];
}

Deno.test("every module's tool is declared, and every declared tool has a module", () => {
  const gaps = directSurfaceGaps(surfaceFromTheModules(), { withOptional: true });
  if (gaps.undeclared.length > 0) {
    throw new Error(`a tool reaches the turn without being declared: ${gaps.undeclared.join(", ")}`);
  }
  if (gaps.missing.length > 0) {
    throw new Error(`a declared tool has no module behind it: ${gaps.missing.join(", ")}`);
  }
  if (DIRECT_SURFACE_TOOLS.length !== DIRECT_SURFACE_REQUIRED.length + DIRECT_SURFACE_OPTIONAL.length) {
    throw new Error("the declared list is its two halves, nothing else");
  }
});

Deno.test("the gap check names what is wrong in both directions", () => {
  const stray = directSurfaceGaps([...DIRECT_SURFACE_REQUIRED, ...DIRECT_SURFACE_OPTIONAL, "silent.new_tool"], { withOptional: true });
  if (stray.undeclared.join(",") !== "silent.new_tool") throw new Error("an undeclared tool must be named");
  const short = directSurfaceGaps(DIRECT_SURFACE_REQUIRED.filter((name) => name !== "gmail.read"), { withOptional: false });
  if (short.missing.join(",") !== "gmail.read") throw new Error("a declared tool that no module provides must be named");
});

Deno.test("work.open is the only optional one", () => {
  const withoutDoor = directSurfaceGaps(DIRECT_SURFACE_REQUIRED, { withOptional: false });
  if (withoutDoor.missing.length) throw new Error("a turn with no work door still has every required tool");
  const expectingDoor = directSurfaceGaps(DIRECT_SURFACE_REQUIRED, { withOptional: true });
  if (expectingDoor.missing.join(",") !== "work.open") throw new Error("with a door wired, work.open must be present");
});
