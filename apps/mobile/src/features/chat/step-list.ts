// The steps a reply went through, built only from the task events the server sends.
// A step is a short label and a status. It never carries a link, a path or a key: anything that
// looks like one is dropped here as well, so the list is safe even if a label ever held one.
export type StepStatus = "pending" | "running" | "completed" | "failed";
export interface StepLine { label: string; status: StepStatus }

const UNSAFE = /(?:https?:\/\/\S+|sandbox:\S+|\b(?:sk|sb|eyJ)[-_A-Za-z0-9.]{12,}|[A-Za-z0-9_-]{32,})/gi;

export function safeStepLabel(raw: string): string {
  return String(raw ?? "").replace(UNSAFE, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Adds a step or updates the status of the step with the same label. Order is first-seen order. */
export function noteStep(steps: StepLine[], task: { task: string; status: StepStatus }): StepLine[] {
  const label = safeStepLabel(task.task);
  if (!label) return steps;
  const index = steps.findIndex((step) => step.label === label);
  if (index < 0) return [...steps, { label, status: task.status }];
  return steps.map((step, i) => (i === index ? { label, status: task.status } : step));
}
