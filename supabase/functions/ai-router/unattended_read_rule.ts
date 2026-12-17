// His rule, 17 December: a scheduled task runs with nobody present, so it may not open a connected
// account.
//
// The queue is drained by `suly-agent-task-scheduler-every-minute`, a cron job that fires every
// minute whether or not he is there. Nothing in that path asks him anything, so a task row that
// said "read his mail" would read his mail. That is the same sentence he wrote on 14 December -
// «امنعيهم يفتحوا الجيميل غير بالطلب» - enforced at the level that actually executes it, instead of
// in a prompt.
//
// The rule: an unattended run may not touch a connected account. Mail, Drive, Calendar and GitHub
// are all accounts that belong to him, and the connector tools reach all of them. If a scheduled
// task needs one of them, it stops and waits for him; it does not read.
//
// Two places enforce it, because one is a surface and the other is a door:
//   * the tool surface an unattended run is offered is built without these tools, so a planner
//     never sees one to choose;
//   * execution refuses the name anyway, so a model that invents the name out of its own memory
//     gets a sentence rather than his mailbox.
//
// What this deliberately does not do: it does not try to judge whether a task "really" needed the
// read, and it does not look at the objective's wording. A rule that can be talked around by a
// cleverly worded task is not a rule, and the wording of a queued task is not his request.

/** The apps that are accounts belonging to him, by the prefix their tools carry. */
export const CONNECTED_ACCOUNT_TOOLKITS: readonly string[] = [
  // The skill ids and the connector's toolkit keys do not spell these the same way: the skills are
  // `drive.*` and `calendar.*`, the connector says `googledrive` and `googlecalendar`. Both spellings
  // are here because a rule that only knows one of them leaves the other door open.
  "gmail",
  "drive",
  "googledrive",
  "google_drive",
  "calendar",
  "googlecalendar",
  "github",
];

/**
 * The connector tools, which reach whichever account the caller names. `connected_app.status` is
 * not here: it reports whether an app is connected and never returns account content.
 */
const CONNECTOR_ACCOUNT_TOOLS: ReadonlySet<string> = new Set([
  "connected_app.read",
  "connected_app.read_multiple",
  "connected_app.write",
]);

/** The sentence a scheduled task gets instead of his mailbox. */
export const UNATTENDED_CONNECTED_ACCOUNT_REFUSAL =
  "المهمة دي بتشتغل من الشيدويلر ومفيش حد حاضر، فمش هفتح حساب موصول من غير طلب صريح منك في المحادثة. " +
  "هستنى لحد ما تطلبها بنفسك.";

/** True for a tool that reaches into one of his connected accounts. */
export function isConnectedAccountTool(name: string): boolean {
  const tool = typeof name === "string" ? name.trim() : "";
  if (!tool) return false;
  if (CONNECTOR_ACCOUNT_TOOLS.has(tool)) return true;
  const prefix = tool.split(".", 1)[0];
  return CONNECTED_ACCOUNT_TOOLKITS.includes(prefix);
}

/** The same surface, with every door into his accounts taken out. */
export function withoutConnectedAccountTools<T extends { name: string }>(tools: readonly T[]): T[] {
  return tools.filter((tool) => !isConnectedAccountTool(tool.name));
}

/**
 * The refusal for a name that reached execution anyway, or null when the call may proceed. The
 * caller passes `unattended` from the run it is executing, never from the tool's own arguments.
 */
export function unattendedConnectedAccountRefusal(name: string, unattended: boolean): string | null {
  return unattended && isConnectedAccountTool(name) ? UNATTENDED_CONNECTED_ACCOUNT_REFUSAL : null;
}
