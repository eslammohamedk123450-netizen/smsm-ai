import { noteStep, safeStepLabel, type StepLine } from "./step-list";

describe("step list", () => {
  it("adds a step once and updates its status in place", () => {
    let steps: StepLine[] = [];
    steps = noteStep(steps, { task: "بناء ملف Word", status: "running" });
    steps = noteStep(steps, { task: "كتابة نص المستند", status: "completed" });
    steps = noteStep(steps, { task: "بناء ملف Word", status: "completed" });
    expect(steps).toEqual([
      { label: "بناء ملف Word", status: "completed" },
      { label: "كتابة نص المستند", status: "completed" },
    ]);
  });
  it("never keeps a link, a sandbox path or a key-like token in a label", () => {
    expect(safeStepLabel("رفع https://x.supabase.co/storage/v1/object/sign/a?token=abc")).toBe("رفع");
    expect(safeStepLabel("ملف sandbox:/a.docx")).toBe("ملف");
    expect(safeStepLabel("key sk-abcdefghijklmnopqrstuvwxyz")).toBe("key");
    expect(noteStep([], { task: "https://evil.example/x", status: "running" })).toEqual([]);
  });
});
