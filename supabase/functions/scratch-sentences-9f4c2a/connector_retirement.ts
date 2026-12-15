// GitHub never enters the vendor connector path again.
//
// The natural-language connector path is forced, not suggested: when a message names an app and a
// read verb, the turn calls `connected_app.read` for that app before the model has a say. That was
// right while GitHub lived at the vendor. It is wrong now: the vendor has no GitHub account for
// anyone, so the forced call can only answer "not connected" and hand out a connect link for an app
// the person has already installed. GitHub requests are answered by the github skills, which use the
// token we stored when he installed our own app.
//
// These helpers are the single place that decides it, so the executor, the tool surface, the model
// capability list and the approval gate all agree without each one re-deriving the rule.
import type { ComposioToolkitKey } from "../_shared/composio.ts";

export type ConnectorRequest = { toolkit: ComposioToolkitKey; intent: "read" | "write" };

/** The app whose connection is ours, and whose requests must reach the skills instead. */
export const OWN_APP_TOOLKITS: ReadonlyArray<ComposioToolkitKey> = ["github"];

/** True for the app whose connection is ours, so no vendor call may be made for it. */
export function isOwnAppToolkit(toolkit: string): boolean {
  return (OWN_APP_TOOLKITS as ReadonlyArray<string>).includes(toolkit);
}

/** The detected connector request, or null when it names an app we do not reach through a vendor. */
export function retireOwnAppConnector(request: ConnectorRequest | null): ConnectorRequest | null {
  if (!request) return null;
  return isOwnAppToolkit(request.toolkit) ? null : request;
}

/**
 * A multi-app read with our own app taken out. Two or more remaining apps still run as a multi-read;
 * fewer than two is no longer a multi-read at all, so it returns null and the turn plans normally.
 */
export function retireOwnAppToolkits(toolkits: ComposioToolkitKey[] | null): ComposioToolkitKey[] | null {
  if (!toolkits) return null;
  const kept = toolkits.filter((toolkit) => !isOwnAppToolkit(toolkit));
  return kept.length > 1 ? kept : null;
}
