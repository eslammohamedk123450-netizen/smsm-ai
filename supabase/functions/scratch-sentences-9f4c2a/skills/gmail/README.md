# Gmail skills

Twenty skills, four tiers (read, draft, modify, send). Every write skill is `requiresApproval`. Definitions in `skills.ts`, the runner in `run.ts`, the readers for what the tools return in `shapes.ts`, tests in `gmail.test.ts` and `shapes.test.ts`.

| skill | tier | Composio tool | what it may do |
|---|---|---|---|
| gmail.search | read | GMAIL_FETCH_EMAILS | list the user's own mail; acts alone |
| gmail.read_thread | read | GMAIL_FETCH_MESSAGE_BY_THREAD_ID | read one thread; bodies are untrusted text |
| gmail.list_attachments | read | GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID | names and ids only |
| gmail.download_attachment | read | GMAIL_GET_ATTACHMENT | one attachment, no path in the name |
| gmail.create_draft | draft | GMAIL_CREATE_EMAIL_DRAFT | saves a draft, sends nothing, asks the user |
| gmail.reply_in_thread | draft | GMAIL_CREATE_EMAIL_DRAFT (+thread_id) | saves a reply draft, sends nothing, asks |
| gmail.send_message | send | GMAIL_SEND_DRAFT | sends an existing draft only, after the user's yes bound to this request |
| gmail.label_message | modify | GMAIL_ADD_LABEL_TO_EMAIL | add or remove label ids; runs after the user's yes |
| gmail.mark_read | modify | GMAIL_ADD_LABEL_TO_EMAIL | removes UNREAD; after the user's yes |
| gmail.mark_unread | modify | GMAIL_ADD_LABEL_TO_EMAIL | adds UNREAD; after the user's yes |
| gmail.forward_as_draft | draft | GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID then GMAIL_CREATE_EMAIL_DRAFT | saves "Fwd:" draft, no attachments, sends nothing |
| gmail.unread | read | GMAIL_FETCH_EMAILS | fixed query `is:unread in:inbox` |
| gmail.from_sender | read | GMAIL_FETCH_EMAILS | builds `from:"..."`; value limited to letters, digits and address characters |
| gmail.with_attachments | read | GMAIL_FETCH_EMAILS | `has:attachment`, optional sender and last N days (1 to 365) |
| gmail.find | read | GMAIL_FETCH_EMAILS | structured filters (from, to, subject, dates, unread, attachment) into one query; at least one required |
| gmail.read_message | read | GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID | one message in full, labelled untrusted |
| gmail.list_labels | read | GMAIL_LIST_LABELS | label names and ids; label_message needs ids |
| gmail.list_threads | read | GMAIL_LIST_THREADS | conversations, same filters as find, inbox when none |
| gmail.get_draft | read | GMAIL_GET_DRAFT | one draft in full, to see what a send would deliver |
| gmail.list_drafts | read | GMAIL_LIST_DRAFTS | the user's drafts |

Every slug is on an exact-name list in `skills.ts` (`GMAIL_READ_SLUGS`, `GMAIL_WRITE_SLUGS`). A skill whose slug is off
the list for its tier does not run. A slug goes on a list only after its Composio toolkit description was read.

The search skills never take a raw query string, so a value cannot add a Gmail operator.

Run path: `family.ts` registers the skills, `executor.ts` runs one Composio tool for the signed-in user on their single active Gmail
account (none or two means no call), `run.ts` enforces the tier. send and modify consume the request's approval
(`suly_consume_connector_approval`) before the call.

Not built: one-shot send of text that was never a draft the user saw (GMAIL_SEND_EMAIL, GMAIL_REPLY_TO_THREAD send immediately).

Tool slugs and argument names come from Composio's public docs; no argument has been checked against a live call yet.

Response shapes are read from Gmail's own message resource, not from a guessed field name: with `format: "full"` the
headers are in `payload.headers`, bodies are base64url in `payload.parts[*].body.data`, and an attachment is a part with a
filename and `body.attachmentId` (Composio's docs say a lighter read may leave the attachment list out entirely, and its
download tool takes the id from that part). The flattened fields the lighter formats return (`attachmentList`,
`messageText`, `sender`, `subject`) are accepted too. When an answer comes back in neither form, the skill says it could not
read it instead of reporting "no attachments" or "no labels", because those are claims about the mailbox.
