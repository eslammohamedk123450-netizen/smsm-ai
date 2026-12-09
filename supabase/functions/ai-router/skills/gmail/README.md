# Gmail skills

Eleven skills, four tiers (read, draft, modify, send). Every write skill is `requiresApproval`. Definitions in `skills.ts`, the runner in `run.ts`, tests in `gmail.test.ts`.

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

Run path: `family.ts` registers the skills, `executor.ts` runs one Composio tool for the signed-in user on their single active Gmail
account (none or two means no call), `run.ts` enforces the tier. send and modify consume the request's approval
(`suly_consume_connector_approval`) before the call.

Not built: one-shot send of text that was never a draft the user saw (GMAIL_SEND_EMAIL, GMAIL_REPLY_TO_THREAD send immediately).

Tool slugs come from Composio's public docs; argument names are unchecked against a live call.
