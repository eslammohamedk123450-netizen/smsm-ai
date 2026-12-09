import { resolveTaskHistoryLoad } from "./task-history-load";
import type { TaskHistoryItem } from "../brain/task-service";

const item: TaskHistoryItem = {
  id: "job-1",
  taskId: "task-1",
  status: "completed",
  result: null,
  updatedAt: "2026-12-09T00:00:00.000Z",
  completedAt: "2026-12-09T00:00:00.000Z",
  objective: "ملخص",
  complexity: "simple",
  estimatedSteps: 1,
} as unknown as TaskHistoryItem;

describe("resolveTaskHistoryLoad", () => {
  test("says the task log is unavailable instead of showing it empty", () => {
    const load = resolveTaskHistoryLoad({ status: "rejected", reason: new Error("permission denied for table agent_task_jobs") }, true);

    expect(load.tasks).toEqual([]);
    expect(load.notice).toContain("سجل المهام");
  });

  test("returns the rows with no notice when the task log loads", () => {
    const load = resolveTaskHistoryLoad({ status: "fulfilled", value: [item] }, true);

    expect(load.tasks).toHaveLength(1);
    expect(load.notice).toBeNull();
  });
});
