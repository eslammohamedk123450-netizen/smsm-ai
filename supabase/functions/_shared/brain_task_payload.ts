export type BrainTaskPayload = {
  userId: string;
  taskId: string;
  jobId: string;
  objective: string;
  /**
   * True when this job is one department's part of a company task. The part is written work, so the
   * router must not treat its answer as a promise of a tool that never ran.
   */
  companyPart: boolean;
};

export type BrainTaskQueueRecord = {
  id: string;
  user_id: string;
  payload: unknown;
};

export function readBrainTaskPayload(job: BrainTaskQueueRecord): BrainTaskPayload | null {
  const payload = job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
    ? job.payload as Record<string, unknown>
    : {};
  const userId = typeof payload.user_id === "string" ? payload.user_id : "";
  const taskId = typeof payload.task_id === "string" ? payload.task_id : "";
  const jobId = typeof (job as BrainTaskQueueRecord & { id?: unknown }).id === "string" ? (job as BrainTaskQueueRecord & { id: string }).id : "";
  const objective = typeof payload.objective === "string" ? payload.objective.trim() : "";
  const companyPart = payload.company_part === true;

  const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  if (userId !== job.user_id || !isUuid(taskId) || !isUuid(jobId) || !objective || objective.length > 50_000) return null;

  return { userId, taskId, jobId, objective, companyPart };
}
