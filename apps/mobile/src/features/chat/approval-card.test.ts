import { buildApprovalFields, readServerApproval } from "./approval-card";

const REQUEST_ID = "6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11";

describe("readServerApproval", () => {
  test("shows the exact recipient, subject and body the server sent", () => {
    const card = readServerApproval({
      agent_status: "needs_confirmation",
      approval: {
        tool: "gmail_send_email",
        request_id: REQUEST_ID,
        original_text: "ابعت للدكتور أحمد إيميل تأكيد بكرة",
        preview: { to: "ahmed@clinic.example", subject: "تأكيد الموعد", body: "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥." },
      },
    });
    expect(card).not.toBeNull();
    expect(card!.requestId).toBe(REQUEST_ID);
    expect(card!.originalText).toBe("ابعت للدكتور أحمد إيميل تأكيد بكرة");
    expect(card!.toolLabel).toBe("Gmail");
    expect(card!.hasComposedMessage).toBe(true);
    expect(card!.missingFields).toEqual([]);
    expect(card!.preview).toEqual({ to: "ahmed@clinic.example", subject: "تأكيد الموعد", body: "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥." });
    expect(card!.fields).toEqual([
      { key: "to", label: "recipient", value: "ahmed@clinic.example" },
      { key: "subject", label: "subject", value: "تأكيد الموعد" },
      { key: "body", label: "body", value: "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥." },
    ]);
  });

  test("keeps a toolkit-only preview visible and says no message was composed", () => {
    const card = readServerApproval({
      approval: { tool: "connected_app.write", request_id: REQUEST_ID, original_text: "اعمل حدث", preview: { toolkit: "googlecalendar" } },
    });
    expect(card).not.toBeNull();
    expect(card!.hasComposedMessage).toBe(false);
    expect(card!.fields).toEqual([{ key: "toolkit", label: "toolkit", value: "googlecalendar" }]);
    expect(card!.missingFields).toEqual(["recipient", "subject", "body"]);
  });

  test("refuses a payload it cannot bind to a request", () => {
    expect(readServerApproval({ approval: { tool: "gmail_send_email", request_id: "not-a-uuid", original_text: "x", preview: {} } })).toBeNull();
    expect(readServerApproval({ approval: { tool: "gmail_send_email", request_id: REQUEST_ID, original_text: "  ", preview: {} } })).toBeNull();
    expect(readServerApproval({ agent_status: "completed" })).toBeNull();
    expect(readServerApproval(null)).toBeNull();
  });
});

describe("buildApprovalFields", () => {
  test("renders a calendar write from the server's own fields", () => {
    const { fields, hasComposedMessage, missingFields } = buildApprovalFields({
      summary: "مراجعة أسبوعية",
      start: "2026-12-10T10:00:00+02:00",
      end: "2026-12-10T10:30:00+02:00",
      attendees: ["a@example.com", "b@example.com"],
      description: "أجندة الأسبوع",
    });
    expect(hasComposedMessage).toBe(false);
    expect(missingFields).toEqual(["recipient", "subject", "body"]);
    expect(fields.map((field) => field.label)).toEqual(["title", "start", "end", "attendees", "description"]);
    expect(fields[3].value).toBe("a@example.com, b@example.com");
  });

  test("keeps unknown server fields instead of dropping them", () => {
    const { fields } = buildApprovalFields({ toolkit: "gmail", draft_id: "d-91", priority: 2 });
    expect(fields).toEqual([
      { key: "toolkit", label: "toolkit", value: "gmail" },
      { key: "draft_id", label: "draft id", value: "d-91" },
      { key: "priority", label: "priority", value: "2" },
    ]);
  });

  test("skips empty values and non-object previews", () => {
    expect(buildApprovalFields(null).fields).toEqual([]);
    expect(buildApprovalFields("gmail").fields).toEqual([]);
    expect(buildApprovalFields({ to: "", subject: null, body: "نص" }).fields).toEqual([
      { key: "body", label: "body", value: "نص" },
    ]);
  });
});
