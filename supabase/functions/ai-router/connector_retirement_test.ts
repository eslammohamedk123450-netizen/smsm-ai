// GitHub must never be forced down the vendor connector path.
//
// The connector path is forced: a message that names an app and a read verb calls
// `connected_app.read` for that app before the model plans. That was correct while GitHub lived at
// the vendor. Now the vendor holds no GitHub account for anyone, so the forced call can only answer
// "not connected" and offer a connect link for an app the person already installed. These tests hold
// the retirement at the one place that decides it.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { detectComposioMultiReadRequest, detectComposioToolkitRequest } from "../_shared/composio.ts";
import { retireOwnAppConnector, retireOwnAppToolkits } from "./connector_retirement.ts";

Deno.test("a GitHub read is not a vendor connector request any more", () => {
  const detected = detectComposioToolkitRequest("هات آخر issues في ريبو smsm-ai");
  assertEquals(detected?.toolkit, "github", "the words are still recognised");
  assertEquals(retireOwnAppConnector(detected), null, "but they no longer reach the vendor");
});

Deno.test("a GitHub write is not a vendor connector request either", () => {
  const detected = detectComposioToolkitRequest("Create an issue in my GitHub repository");
  assertEquals(detected?.intent, "write");
  assertEquals(retireOwnAppConnector(detected), null);
});

Deno.test("Gmail and Drive keep the connector path", () => {
  const gmail = detectComposioToolkitRequest("هات آخر ٣ رسائل من جيميل");
  assertEquals(retireOwnAppConnector(gmail)?.toolkit, "gmail");
  const drive = detectComposioToolkitRequest("اقرأ آخر ملف على جوجل درايف");
  assertEquals(retireOwnAppConnector(drive)?.toolkit, "googledrive");
});

Deno.test("a multi-app read keeps the other apps and drops GitHub", () => {
  const detected = detectComposioMultiReadRequest(
    "Find the latest email in Gmail, the latest file in Google Drive, and recent issues in GitHub",
  );
  assertEquals(detected, ["gmail", "googledrive", "github"]);
  assertEquals(retireOwnAppToolkits(detected), ["gmail", "googledrive"]);
});

Deno.test("a multi-app read that was only GitHub and one other app is no longer a multi-read", () => {
  assertEquals(retireOwnAppToolkits(["gmail", "github"]), null);
  assertEquals(retireOwnAppToolkits(["github"]), null);
  assertEquals(retireOwnAppToolkits(null), null);
});
