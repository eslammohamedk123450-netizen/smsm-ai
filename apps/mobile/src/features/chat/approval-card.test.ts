import { approvalObject, buildApprovalFields, confirmSentence, destructiveKind, readServerApproval, serverApprovalObject, serverObjectDisplay } from "./approval-card";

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

describe("destructive actions", () => {
  test("a delete, a permission removal and a merge are destructive; a send and a share are not", () => {
    expect(destructiveKind({ message_id: "18f", subject: "الموعد" })).toBe("message");
    expect(destructiveKind({ file_id: "1AbC" })).toBe("file");
    expect(destructiveKind({ file_id: "1AbC", email: "a@b.co", role: "remove" })).toBe("permissions");
    expect(destructiveKind({ repo: "me/app", pull_number: 42 })).toBe("merge");
    expect(destructiveKind({ to: "a@b.co", subject: "s", body: "b" })).toBeNull();
    expect(destructiveKind({ file_id: "1AbC", email: "a@b.co", role: "reader" })).toBeNull();
    expect(destructiveKind({ repo: "me/app", branch: "feat/x", path: "a.ts", content: "x", message: "m" })).toBeNull();
  });

  test("the object string names the exact thing, taken from the server's preview", () => {
    expect(approvalObject({ message_id: "18f", subject: "الموعد" })).toBe('message 18f "الموعد"');
    expect(approvalObject({ message_id: "18f" })).toBe("message 18f");
    expect(approvalObject({ file_id: "1AbC", name: "report.pdf" })).toBe('file 1AbC "report.pdf"');
    expect(approvalObject({ file_id: "1AbC", email: "a@b.co", role: "remove" })).toBe("permissions 1AbC for a@b.co");
    expect(approvalObject({ repo: "me/app", pull_number: 42 })).toBe("pull request me/app#42");
    expect(approvalObject({ to: "a@b.co", subject: "s", body: "b" })).toBe("");
  });

  test("the second question names the object back in his own words", () => {
    const arabic = confirmSentence({ message_id: "18f", subject: "الموعد" }, true);
    expect(arabic).toContain("18f");
    expect(arabic).toContain("الموعد");
    expect(arabic).toContain("مش ممكن يترجع");
    const english = confirmSentence({ file_id: "1AbC", name: "report.pdf" }, false);
    expect(english).toContain("report.pdf");
    expect(english).toContain("cannot be undone");
    expect(confirmSentence({ to: "a@b.co", subject: "s", body: "b" }, true)).toBe("");
  });
});

describe("the server's object string wins", () => {
  test("echoes the server's object verbatim instead of rebuilding it", () => {
    const preview = { message_id: "18f", subject: "الموعد", object: 'message 18f "الموعد" sent 5 Dec' };
    expect(serverApprovalObject(preview)).toBe('message 18f "الموعد" sent 5 Dec');
    expect(approvalObject(preview)).toBe('message 18f "الموعد" sent 5 Dec');
  });

  test("falls back to its own construction when the preview carries no object", () => {
    expect(serverApprovalObject({ message_id: "18f", subject: "الموعد" })).toBe("");
    expect(approvalObject({ message_id: "18f", subject: "الموعد" })).toBe('message 18f "الموعد"');
  });

  test("accepts the other names the field may arrive under", () => {
    expect(serverApprovalObject({ file_id: "1AbC", approval_object: "file 1AbC" })).toBe("file 1AbC");
    expect(serverApprovalObject({ file_id: "1AbC", object_label: "file 1AbC" })).toBe("file 1AbC");
    expect(serverApprovalObject({ file_id: "1AbC", object: "   " })).toBe("");
  });
});

describe("the sentence reads the display form, the fields carry the binding string", () => {
  const preview = {
    message_id: "18f",
    subject: "الموعد",
    object: "message 18f \"الموعد\"",
    object_display: "الرسالة اللي بعتها لسارة يوم ٥ ديسمبر",
  };

  test("the two yeses echo the binding string, not the display form", () => {
    expect(serverApprovalObject(preview)).toBe('message 18f "الموعد"');
    expect(approvalObject(preview)).toBe('message 18f "الموعد"');
  });

  test("the question says the display form", () => {
    expect(serverObjectDisplay(preview)).toBe("الرسالة اللي بعتها لسارة يوم ٥ ديسمبر");
    expect(confirmSentence(preview, true)).toBe("متأكد إنك عايزني أمسح الرسالة اللي بعتها لسارة يوم ٥ ديسمبر؟ الإجراء ده مش ممكن يترجع.");
  });

  test("a preview with neither field still asks a correct, plainer question", () => {
    expect(confirmSentence({ message_id: "18f", subject: "الموعد" }, true)).toContain('message 18f "الموعد"');
  });
});

describe("the settled connector_approval_preview shape", () => {
  const info = {
    agent_status: "needs_confirmation",
    connector_approval_preview: {
      request_id: "6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11",
      original_text: "امسح رسالة فاتورة نوفمبر",
      payload: { message_id: "18c2f9", subject: "فاتورة نوفمبر" },
      object: "gmail.delete:18c2f9",
      object_display: "الرسالة «فاتورة نوفمبر» (رقم 18c2f9)",
      effect: "مسح",
      question: "متأكد إنك عايزني أمسح الرسالة «فاتورة نوفمبر» (رقم 18c2f9)؟ الإجراء ده مش ممكن يترجع، ومحتاج تأكيد تاني.",
    },
  };

  test("reads the payload, the binding string, the display form and the question", () => {
    const card = readServerApproval(info);
    expect(card).not.toBeNull();
    expect(card!.preview).toEqual({ message_id: "18c2f9", subject: "فاتورة نوفمبر" });
    expect(card!.object).toBe("gmail.delete:18c2f9");
    expect(card!.objectDisplay).toBe("الرسالة «فاتورة نوفمبر» (رقم 18c2f9)");
    expect(card!.question).toContain("تأكيد تاني");
    expect(card!.effect).toBe("مسح");
    expect(card!.requiresSecondConfirmation).toBe(true);
    expect(card!.requestId).toBe("6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11");
  });

  test("the binding string is what goes back twice, never the display form", () => {
    const card = readServerApproval(info)!;
    const echoed = card.object || approvalObject(card.preview);
    expect(echoed).toBe("gmail.delete:18c2f9");
    expect(echoed).not.toBe(card.objectDisplay);
  });

  test("a plain send needs no second yes even on the new shape", () => {
    const card = readServerApproval({
      connector_approval_preview: {
        request_id: "6f1f0a3c-6d59-4a2f-9a1b-2f0f5f6f7a11",
        original_text: "ابعت",
        payload: { to: "a@b.co", subject: "s", body: "b" },
        object: "gmail.send",
      },
    });
    expect(card!.requiresSecondConfirmation).toBe(false);
    expect(card!.object).toBe("gmail.send");
  });
});
