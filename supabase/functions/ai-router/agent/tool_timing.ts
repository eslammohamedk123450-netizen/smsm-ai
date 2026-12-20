/**
 * The two timestamps a tool call writes, from one clock.
 *
 * Measured 20 Dec: `agent_tool_execution_log` held 280 rows in seven days with `completed_at` before
 * `started_at`. The cause was two clocks in one row - `started_at` came from the database default at
 * insert time, `completed_at` from the function - so the row said the tool finished before it began,
 * and the time a search took could not be read at all. The owner's numbers for the turn come from the
 * server clock, not the client's, so both fields are written here from the server's own clock and the
 * order can never invert.
 */
export function toolTiming(
  startedAtMs: number | null | undefined,
  nowMs: number,
): { started_at: string; completed_at: string } {
  const start = typeof startedAtMs === "number" && Number.isFinite(startedAtMs) ? startedAtMs : nowMs;
  const end = Math.max(nowMs, start);
  return { started_at: new Date(start).toISOString(), completed_at: new Date(end).toISOString() };
}

/**
 * One start per call, in order, per tool.
 *
 * Two identical calls running at the same time are two calls. Keying them by the input hash gave the
 * second one the first one's start, and the first one ending deleted it, so the second row read as a
 * call that took no time at all - a measuring tool that records zero for work that took seconds.
 */
export class ToolStartQueue {
  #byTool = new Map<string, number[]>();

  begin(tool: string, atMs: number): void {
    const queue = this.#byTool.get(tool) ?? [];
    queue.push(atMs);
    this.#byTool.set(tool, queue);
  }

  current(tool: string): number | null {
    const queue = this.#byTool.get(tool);
    return queue && queue.length > 0 ? queue[0] : null;
  }

  end(tool: string): void {
    this.#byTool.get(tool)?.shift();
  }
}
