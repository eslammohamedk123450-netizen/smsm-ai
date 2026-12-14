import { ComposioRequestError, composioRequest, listComposioAccounts, createComposioConnectLink, disconnectComposioAccount, getComposioConnectionStatus, runComposioReadOnlyTask, runComposioWriteTask, composioToolCatalogParams, connectorSearchQuery, detectComposioMultiReadRequest, detectComposioToolkitRequest, detectComposioToolkitRequestFromConversation, hasExplicitComposioExecutionSuccess, hasVerifiableComposioReadResult, isComposioToolAllowed, isGmailTaglessToolAllowlisted, isMultiToolkitComposioRequest, shapeComposioReadResult } from "./composio.ts";

Deno.test("allows only the exact Gmail fallback tool names without Composio tags", () => {
  if (!isGmailTaglessToolAllowlisted("GMAIL_GET_MESSAGE", "read")) throw new Error("GMAIL_GET_MESSAGE should be allowed as a tagless read");
  if (!isGmailTaglessToolAllowlisted("GMAIL_SEND_MESSAGE", "write")) throw new Error("GMAIL_SEND_MESSAGE should be allowed as a tagless write");
  if (isGmailTaglessToolAllowlisted("GMAIL_DELETE_MESSAGE", "write")) throw new Error("Unlisted Gmail writes must remain rejected");
  if (isGmailTaglessToolAllowlisted("GMAIL_SEND_MESSAGE", "read")) throw new Error("A write tool must not be allowed as a read");
  if (!isComposioToolAllowed("gmail", "GMAIL_GET_MESSAGE", "read")) throw new Error("GMAIL_GET_MESSAGE must satisfy the Gmail read safety pattern");
  if (!isComposioToolAllowed("gmail", "GMAIL_SEND_MESSAGE", "write")) throw new Error("GMAIL_SEND_MESSAGE must satisfy the Gmail write safety pattern");
  if (isComposioToolAllowed("gmail", "GMAIL_SEND_MESSAGE", "read")) throw new Error("A send action must not satisfy the Gmail read safety pattern");
  if (isGmailTaglessToolAllowlisted("GMAIL_GET_MESSAGE", "write")) throw new Error("A read tool must not be allowed as a write");
});

Deno.test("searches Composio for the canonical Gmail email-fetch action", () => {
  const query = connectorSearchQuery("gmail", "Tell me about the latest email from Mim");
  if (!query.includes("GMAIL_FETCH_EMAILS") || !query.toLowerCase().includes("fetch up to")) {
    throw new Error(`Expected canonical Gmail fetch action in catalog query, got ${query}`);
  }
  if (!query.includes("latest email from Mim")) throw new Error("The original Gmail request should be preserved in the tool-search query");
  if (!isGmailTaglessToolAllowlisted("GMAIL_FETCH_EMAILS", "read")) throw new Error("Canonical fetch action should be allowed without tags for reads");
  if (isGmailTaglessToolAllowlisted("GMAIL_FETCH_EMAILS", "write")) throw new Error("Fetch action must not be allowed as a write");
});

Deno.test("requests GMAIL_FETCH_EMAILS directly from the Composio catalog", () => {
  const gmail = composioToolCatalogParams("gmail", "Tell me the latest email from Mim");
  if (gmail.tool_slugs !== "GMAIL_FETCH_EMAILS") throw new Error(`Expected direct Gmail slug lookup, got ${JSON.stringify(gmail)}`);
  if (gmail.query !== undefined) throw new Error("Gmail catalog lookup must not depend on a free-text query");
  if (gmail.limit !== "20") throw new Error("The Gmail tool catalog page should keep a fixed page limit, independent of message count");
  const many = composioToolCatalogParams("gmail", "هات آخر 10 رسائل فاشلة");
  if (many.limit !== "20" || !connectorSearchQuery("gmail", "هات آخر 10 رسائل فاشلة").includes("no more than 10")) {
    throw new Error(`The catalog limit must not be confused with the requested message count: ${JSON.stringify(many)}`);
  }

  const drive = composioToolCatalogParams("googledrive", "Find the latest file");
  if (drive.tool_slugs !== undefined || !drive.query?.includes("googledrive")) {
    throw new Error(`Google Drive catalog search should remain unchanged, got ${JSON.stringify(drive)}`);
  }
});

Deno.test("detects Arabic Gmail lookup as a read, not a write", () => {
  const request = detectComposioToolkitRequest("دورلي على آخر ايميل من الشركة");
  if (request?.toolkit !== "gmail" || request.intent !== "read") {
    throw new Error(`Expected Gmail read, got ${JSON.stringify(request)}`);
  }
});

Deno.test("detects an explicit email send as a Gmail write", () => {
  const request = detectComposioToolkitRequest("ابعت ايميل إلى أحمد أقول له الاجتماع الساعة ٣");
  if (request?.toolkit !== "gmail" || request.intent !== "write") {
    throw new Error(`Expected Gmail write, got ${JSON.stringify(request)}`);
  }
});

Deno.test("detects an upload request as a Google Drive write", () => {
  const request = detectComposioToolkitRequest("ارفع الملف ده على Google Drive");
  if (request?.toolkit !== "googledrive" || request.intent !== "write") {
    throw new Error(`Expected Google Drive write, got ${JSON.stringify(request)}`);
  }
});

Deno.test("detects issue creation as a GitHub write", () => {
  const request = detectComposioToolkitRequest("Create an issue in my GitHub repository");
  if (request?.toolkit !== "github" || request.intent !== "write") {
    throw new Error(`Expected GitHub write, got ${JSON.stringify(request)}`);
  }
});

Deno.test("rejects one action that targets multiple connected-app toolkits", () => {
  const text = "Find an email in Gmail and create an issue on GitHub";
  if (!isMultiToolkitComposioRequest(text)) throw new Error("Expected a multi-toolkit request");
  if (detectComposioToolkitRequest(text) !== null) throw new Error("A multi-toolkit request must not dispatch to one connector");
});

Deno.test("allows multi-toolkit reads only and rejects mixed read/write requests", () => {
  const toolkits = detectComposioMultiReadRequest("Find the latest email in Gmail, the latest file in Google Drive, and recent issues in GitHub");
  if (JSON.stringify(toolkits) !== JSON.stringify(["gmail", "googledrive", "github"])) {
    throw new Error(`Expected the three explicitly mentioned read sources, got ${JSON.stringify(toolkits)}`);
  }
  if (detectComposioMultiReadRequest("Find an email in Gmail and create an issue on GitHub") !== null) {
    throw new Error("Mixed multi-toolkit reads and writes must not be dispatched as a multi-read");
  }
  if (detectComposioMultiReadRequest("Send an email from Gmail and upload a file to Drive") !== null) {
    throw new Error("Multi-toolkit writes must remain unsupported");
  }
});

Deno.test("normalizes Gmail read output, enforces requested result count, and filters returned failure records", () => {
  const shaped = shapeComposioReadResult("gmail", "Find the last 2 failed emails", {
    messages: [
      { from: "ops@example.com", subject: "Delivery failure", date: "2026-11-13", body: "The message failed." },
      { from: "team@example.com", subject: "Weekly update", date: "2026-11-12", body: "All systems are well." },
      { from: "alerts@example.com", subject: "Failure notice", date: "2026-11-11", body: "A failure was detected." },
    ],
  });
  const records = shaped.records as Array<Record<string, string>>;
  if (records.length !== 2 || shaped.requested_limit !== 2) throw new Error(`Expected at most two filtered records, got ${JSON.stringify(shaped)}`);
  if (records[0].sender !== "ops@example.com" || records[0].title !== "Delivery failure" || records[0].date !== "2026-11-13" || !records[0].content.includes("failed")) {
    throw new Error(`Expected normalized sender, title, date, and content fields, got ${JSON.stringify(records[0])}`);
  }
  if (shaped.filter_scope !== "returned records only") throw new Error("The result must not imply filtering beyond records actually returned by Composio");
});

Deno.test("inherits Gmail for a follow-up that says use the same tool", () => {
  const request = detectComposioToolkitRequestFromConversation("استخدم نفس الأداة وهات آخر 5 رسائل", ["شوف آخر رسالة على Gmail"]);
  if (request?.toolkit !== "gmail" || request.intent !== "read") throw new Error(`Expected contextual Gmail read, got ${JSON.stringify(request)}`);
});

Deno.test("requires an explicit successful tool result, not only an HTTP-shaped response", () => {
  if (!hasExplicitComposioExecutionSuccess({ successful: true, data: { messages: [] } })) throw new Error("Explicit success should be accepted");
  if (hasExplicitComposioExecutionSuccess({ data: { messages: [] } })) throw new Error("A 200-style data object without successful=true must be rejected");
  if (hasExplicitComposioExecutionSuccess({ successful: false, data: {} })) throw new Error("Explicit failure must be rejected");
  if (hasExplicitComposioExecutionSuccess({ successful: "true" })) throw new Error("Success must be boolean true");
});

Deno.test("accepts an empty read list as a verified no-results response", () => {
  if (!hasVerifiableComposioReadResult([])) throw new Error("An empty successful list can mean no matching email exists");
  if (hasVerifiableComposioReadResult({ successful: true })) throw new Error("A success marker without returned data is not verifiable");
  if (hasVerifiableComposioReadResult({ error: "read failed" })) throw new Error("Error payloads are not read data");
  if (!hasVerifiableComposioReadResult({ messages: [] })) throw new Error("A structured empty messages field is still a valid response");
});

Deno.test("detects a calendar request so it reaches the calendar skills", () => {
  const arabic = detectComposioToolkitRequest("مواعيدي بكرة إيه؟");
  if (arabic?.toolkit !== "googlecalendar" || arabic.intent !== "read") {
    throw new Error(`Expected a calendar read, got ${JSON.stringify(arabic)}`);
  }
  const english = detectComposioToolkitRequest("What's on my Google Calendar tomorrow?");
  if (english?.toolkit !== "googlecalendar" || english.intent !== "read") {
    throw new Error(`Expected a calendar read, got ${JSON.stringify(english)}`);
  }
  const write = detectComposioToolkitRequest("انشئ اجتماع بكرة الساعة ٥ على الكالندر");
  if (write?.toolkit !== "googlecalendar" || write.intent !== "write") {
    throw new Error(`Expected a calendar write, got ${JSON.stringify(write)}`);
  }
});

Deno.test("calendar slugs stay unreachable from the natural-language allowlist", () => {
  if (isComposioToolAllowed("googlecalendar", "GOOGLECALENDAR_EVENTS_LIST", "read")) {
    throw new Error("Calendar reads must go through the named skills, not the intent-picked connector");
  }
  if (isComposioToolAllowed("googlecalendar", "GOOGLECALENDAR_CREATE_EVENT", "write")) {
    throw new Error("Calendar writes must go through the named skills, not the intent-picked connector");
  }
});

Deno.test("a request naming calendar and another app still dispatches to no connector", () => {
  const mixed = detectComposioToolkitRequest("شوف مواعيدي بكرة وابعت ايميل لأحمد");
  if (mixed !== null) throw new Error(`A two-app request must not pick one connector, got ${JSON.stringify(mixed)}`);
});

Deno.test("a refused Composio call names the field, and never the payload", async () => {
  const realFetch = globalThis.fetch;
  const answer = (status: number, body: unknown) => {
    globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as typeof fetch;
    return composioRequest("key", "/v3.1/tools/execute/GMAIL_FETCH_EMAILS", { method: "POST", body: "{}" })
      .then(() => "resolved")
      .catch((error: Error) => error.message)
      .finally(() => { globalThis.fetch = realFetch; });
  };
  const named = await answer(400, { error: { message: "Invalid arguments: arguments.max_results", slug: "BAD_REQUEST" }, data: { subject: "his private mail" } });
  if (!String(named).includes("HTTP 400")) throw new Error(`the status was lost: ${named}`);
  if (!String(named).includes("Invalid arguments")) throw new Error(`the vendor's reason was lost: ${named}`);
  if (String(named).includes("his private mail")) throw new Error(`the payload leaked into the error: ${named}`);
  const quiet = await answer(400, { data: { subject: "his private mail" } });
  if (String(quiet) !== "Composio returned HTTP 400.") throw new Error(`a body with no error field should name only the status: ${quiet}`);
});

Deno.test("a refused call says which call broke, as a field not a sentence", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ error: { message: "Invalid arguments", slug: "BAD_REQUEST" } }), { status: 400 }))) as typeof fetch;
  let caught: unknown = null;
  try {
    await composioRequest("key", "/v3.1/tools/execute/GMAIL_FETCH_EMAILS", { method: "POST", body: "{}" });
  } catch (error) {
    caught = error;
  } finally {
    globalThis.fetch = realFetch;
  }
  if (!(caught instanceof ComposioRequestError)) throw new Error("the error did not carry its fields");
  const refused = caught as ComposioRequestError;
  if (refused.status !== 400) throw new Error(`wrong status: ${refused.status}`);
  if (refused.call !== "POST /v3.1/tools/execute/GMAIL_FETCH_EMAILS") throw new Error(`wrong call: ${refused.call}`);
  if (!refused.reason.includes("Invalid arguments")) throw new Error(`wrong reason: ${refused.reason}`);
});

Deno.test("a request to draft mail is a write request, not a conversation", () => {
  // The exact sentence that produced no tool call at all on 13 Dec: connector_status null, zero steps.
  const asked = detectComposioToolkitRequest("اعمل مسودة إيميل لنفسي عنوانها تجربة سولينا ومكتوب فيها: دي مسودة اختبار، مش هتبعت");
  if (!asked || asked.toolkit !== "gmail" || asked.intent !== "write") throw new Error(`a draft request was not a gmail write: ${JSON.stringify(asked)}`);
  const read = detectComposioToolkitRequest("هاتلي آخر إيميل وصلني");
  if (!read || read.toolkit !== "gmail" || read.intent !== "read") throw new Error(`a read request changed intent: ${JSON.stringify(read)}`);
  const plain = detectComposioToolkitRequest("اعمل مسودة في دفتر");
  if (plain !== null) throw new Error(`a draft outside a connected app became a connector call: ${JSON.stringify(plain)}`);
});

Deno.test("the vendor refuses GitHub by name, before any network call", async () => {
  // GitHub is our own app. Every vendor entry point that takes a toolkit must refuse it, so a
  // stale caller cannot reach a leftover vendor-side account for it.
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = (async () => {
    called += 1;
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const failures: string[] = [];
  try {
    for (const attempt of [
      () => createComposioConnectLink("qa-key", "github", "user-1"),
      () => runComposioReadOnlyTask("qa-key", "user-1", "github", "list my repositories"),
      () => runComposioWriteTask("qa-key", "user-1", "github", "create an issue"),
      () => disconnectComposioAccount("qa-key", "user-1", "github", "ca-github-0"),
    ]) {
      try {
        await attempt();
        failures.push("a github call reached the vendor");
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("our own app")) {
          failures.push(`wrong refusal: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  if (failures.length > 0) throw new Error(failures.join("; "));
  if (called !== 0) throw new Error(`the vendor was called ${called} time(s) for github`);
});

Deno.test("the vendor's connection status never claims github is not connected", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  try {
    const status = await getComposioConnectionStatus("qa-key", "user-1");
    if (status.github.status !== "retired") throw new Error(`github was reported as ${JSON.stringify(status.github)}`);
    if (status.gmail.connected !== false) throw new Error("gmail should read as not connected for an empty account list");
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("his sentence about his last email is a Gmail read", () => {
  // 14 Dec 14:29, his exact words. The mention list knew «بريدي» and «البريد» but not the bare «بريد»,
  // so the sentence was never a connector request: no read was offered, no answer was composed from
  // the rows, and a model was left to narrate his mailbox in prose instead.
  const asked = detectComposioToolkitRequest("عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟");
  if (!asked || asked.toolkit !== "gmail" || asked.intent !== "read") {
    throw new Error(`his mail question was not a gmail read: ${JSON.stringify(asked)}`);
  }
  const bare = detectComposioToolkitRequest("آخر رسالة على البريد من مين؟");
  if (!bare || bare.toolkit !== "gmail" || bare.intent !== "read") {
    throw new Error(`a bare «البريد» read was lost: ${JSON.stringify(bare)}`);
  }
});

Deno.test("an account list we cannot read is a failed read, never an empty one", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    // A 200 whose body carries no items: the shape changed, the read did not succeed.
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  let threw = false;
  try {
    await listComposioAccounts("qa-key", "user-1");
  } catch {
    threw = true;
  } finally {
    globalThis.fetch = realFetch;
  }
  if (!threw) throw new Error("an unreadable list was reported as an account list with nothing in it");
  if (calls !== 1) throw new Error(`an unreadable 200 must not be retried, calls=${calls}`);
});

Deno.test("a connection read that breaks in transit is asked once more", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) return new Response("{}", { status: 503 });
    return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    const accounts = await listComposioAccounts("qa-key", "user-1");
    if (accounts.length !== 0) throw new Error("expected no accounts from the retried read");
    if (calls !== 2) throw new Error(`a transient failure was not retried, calls=${calls}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("a mailbox that exists but is not ACTIVE is not 'not connected'", async () => {
  const realFetch = globalThis.fetch;
  const answerWith = (items: unknown[]) => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ items }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  };
  try {
    // A token refresh in flight: the account is there, just not ACTIVE this second.
    answerWith([{ id: "ca-1", status: "INITIATED", is_disabled: false, toolkit: { slug: "gmail" }, updated_at: "2026-12-14T09:32:00Z" }]);
    const refreshing = await runComposioReadOnlyTask("qa-key", "user-1", "gmail", "آخر بريد جالي");
    if (!("unavailable" in refreshing) || refreshing.unavailable !== "account_not_active") {
      throw new Error(`a refresh window read as a missing mailbox: ${JSON.stringify(refreshing)}`);
    }
    // No account at all is still a missing mailbox, and still gets the connect link.
    answerWith([]);
    const missing = await runComposioReadOnlyTask("qa-key", "user-1", "gmail", "آخر بريد جالي");
    if (!("unavailable" in missing) || missing.unavailable !== "not_connected") {
      throw new Error(`a missing mailbox stopped reading as missing: ${JSON.stringify(missing)}`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("«آخر بريد» asks for one message, not ten", () => {
  // 14 Dec: the Arabic turn listed ten emails for a question about the last one, then said it had only
  // read part of the result. The singular test knew «إيميل» and «رسالة» but not «بريد».
  const shaped = shapeComposioReadResult("gmail", "عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟", {
    messages: Array.from({ length: 12 }, (_, index) => ({
      sender: `sender${index}@example.com`,
      subject: `subject ${index}`,
      messageTimestamp: `2026-12-${String(20 - index).padStart(2, "0")}T09:00:00Z`,
    })),
  });
  if (shaped.requested_limit !== 1) throw new Error(`asked the vendor for ${shaped.requested_limit} messages`);
  if ((shaped.records as unknown[]).length !== 1) throw new Error("the answer carried more than one message");
  const english = shapeComposioReadResult("gmail", "what was my last email and who from?", {
    messages: [{ sender: "a@example.com", subject: "one" }, { sender: "b@example.com", subject: "two" }],
  });
  if (english.requested_limit !== 1) throw new Error(`the English question asked for ${english.requested_limit}`);
});
