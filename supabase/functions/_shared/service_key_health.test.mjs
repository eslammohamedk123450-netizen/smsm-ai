import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyProbe,
  nextStatus,
  redactSecret,
  serviceForSlot,
  SERVICE_PROBES,
  UNWATCHABLE_SERVICES,
} from "./service_key_health.ts";

// The bodies below are the real answers recorded on 2026-12-09/10 from the
// owner's own keys, so these tests describe the providers, not an assumption.

test("a send-only Resend key is alive, not dead", () => {
  const body = '{"statusCode":401,"message":"This API key is restricted to only send emails","name":"restricted_api_key"}';
  const verdict = classifyProbe("resend", 401, body);
  assert.equal(verdict.outcome, "restricted");
  assert.equal(nextStatus(verdict.outcome, "working"), "working");
});

test("an empty Resend send is a free auth check", () => {
  const body = '{"message":"Missing `to` field.","name":"missing_required_field","statusCode":422}';
  assert.equal(classifyProbe("resend", 422, body).outcome, "ok");
});

test("a rejected Speechify key stops the key", () => {
  assert.equal(classifyProbe("speechify", 401, '{"error":{"code":"unauthorized"}}').outcome, "auth_failed");
});

test("a proxy page never condemns a key", () => {
  const cloudflare = "<html><title>Error</title>https://developers.cloudflare.com/support/troubleshooting/http-status-codes/</html>";
  const verdict = classifyProbe("groq", 403, cloudflare);
  assert.equal(verdict.outcome, "unreachable");
  assert.equal(nextStatus(verdict.outcome, "stopped"), "stopped");
});

test("a missing query is not a missing key", () => {
  assert.equal(classifyProbe("serper", 400, '{"message":"Missing query parameter","statusCode":400}').outcome, "ok");
});

test("the empty-body checks only pass on the provider's own rejection", () => {
  assert.equal(classifyProbe("rime", 400, "request body is required").outcome, "ok");
  assert.equal(classifyProbe("voyage", 400, '{"detail":"The request body is not valid JSON"}').outcome, "ok");
  assert.equal(
    classifyProbe("veryfi", 400, '{"status":"fail","error":"Malformed parameters"}').outcome,
    "ok",
  );
});

test("Gemini's invalid-key answer is a dead key, its model list is not", () => {
  assert.equal(classifyProbe("gemini", 200, '{"models":[]}').outcome, "ok");
  assert.equal(
    classifyProbe("gemini", 400, '{"error":{"status":"INVALID_ARGUMENT","message":"API key not valid. Please pass a valid API key."}}')
      .outcome,
    "auth_failed",
  );
});

test("a server error is inconclusive, not a verdict", () => {
  assert.equal(classifyProbe("tavily", 503, "upstream down").outcome, "provider_error");
  assert.equal(classifyProbe("tavily", null, "").outcome, "unreachable");
  assert.equal(nextStatus("provider_error", "working"), "working");
});

test("the service behind a slot is the longest known prefix", () => {
  assert.equal(serviceForSlot("resend"), "resend");
  assert.equal(serviceForSlot("resend-solina"), "resend");
  assert.equal(serviceForSlot("speechify-solina-2"), "speechify");
  assert.equal(serviceForSlot("serper-pkpl8116"), "serper");
  assert.equal(serviceForSlot("tavily"), "tavily");
});

test("every probe is https, and no probe posts to a spending endpoint without an empty body", () => {
  const spending = ["/chat/completions", "/listen", "/text-to-speech", "/search"];
  for (const [service, probe] of Object.entries(SERVICE_PROBES)) {
    const request = probe.build("test-secret-value");
    assert.ok(request, `${service} must build a request`);
    const built = request instanceof Promise ? null : request;
    if (!built) continue;
    assert.ok(built.url.startsWith("https://"), `${service} must use https`);
    if (built.method === "POST") {
      const url = new URL(built.url);
      // A POST may carry an empty JSON body, or a form body that only reads an
      // account. It may never carry content to bill for.
      const emptyJson = built.body === "{}";
      const accountRead = service === "uptimerobot"
        && url.pathname.endsWith("/getAccountDetails")
        && (built.body ?? "").includes("format=json")
        && !(built.body ?? "").includes("type=");
      assert.ok(emptyJson || accountRead, `${service} may only POST an empty body or an account read`);
      for (const path of spending) {
        assert.ok(
          !url.pathname.endsWith(path) || service === "serper" || service === "exa",
          `${service} must not post to ${path}`,
        );
      }
    }
  }
});

test("an unwatchable service says why instead of guessing", () => {
  const verdict = classifyProbe("openverse", null, "");
  assert.equal(verdict.outcome, "probe_undefined");
  assert.ok(verdict.note.length > 10);
  assert.ok(Object.keys(UNWATCHABLE_SERVICES).includes("openverse"));
});

test("redaction removes a secret and both halves of a JSON credential", () => {
  const secret = '{"access_key_id":"tid_abcdefgh12345678","secret_access_key":"tsec_zyxwvuts98765432"}';
  const text = `Authorization failed for tid_abcdefgh12345678 and tsec_zyxwvuts98765432`;
  const clean = redactSecret(text, secret);
  assert.ok(!clean.includes("tid_abcdefgh12345678"));
  assert.ok(!clean.includes("tsec_zyxwvuts98765432"));
});
