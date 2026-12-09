import type { TaskHistoryItem } from "../brain/task-service";

export type SettledTaskHistory =
  | { status: "fulfilled"; value: TaskHistoryItem[] }
  | { status: "rejected"; reason: unknown };

export interface TaskHistoryLoad {
  tasks: TaskHistoryItem[];
  notice: string | null;
}

/**
 * The conversations list is the screen; the task history is a second list on it.
 * When the task history cannot be read the conversations stay, and the screen
 * says the task log is unavailable instead of showing it as empty.
 */
export function resolveTaskHistoryLoad(settled: SettledTaskHistory, isArabic: boolean): TaskHistoryLoad {
  if (settled.status === "fulfilled") {
    return { tasks: settled.value, notice: null };
  }
  return {
    tasks: [],
    notice: isArabic
      ? "محادثاتك ظاهرة، لكن سجل المهام غير متاح على الخادم حاليًا."
      : "Your conversations are shown, but the task log is unavailable on the server right now.",
  };
}
