# Gmail skills

Seven skills, three tiers. Definitions in `skills.ts`, the runner in `run.ts`, tests in `gmail.test.ts`.

| skill | tier | Composio tool | what it may do |
|---|---|---|---|
| gmail.search | read | GMAIL_FETCH_EMAILS | list the user's own mail; acts alone |
| gmail.read_thread | read | GMAIL_FETCH_MESSAGE_BY_THREAD_ID | read one thread; bodies are untrusted text |
| gmail.list_attachments | read | GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID | names and ids only |
| gmail.download_attachment | read | GMAIL_GET_ATTACHMENT | one attachment, no path in the name |
| gmail.create_draft | draft | GMAIL_CREATE_EMAIL_DRAFT | saves a draft, sends nothing, asks the user |
| gmail.reply_in_thread | draft | GMAIL_CREATE_EMAIL_DRAFT (+thread_id) | saves a reply draft, sends nothing, asks |
| gmail.send_message | send | GMAIL_SEND_DRAFT | sends an existing draft only, after the user's yes bound to this request |

Not built: one-shot send of text that was never a draft the user saw (GMAIL_SEND_EMAIL, GMAIL_REPLY_TO_THREAD send immediately).

Not wired in yet: these are deliberately not merged into `skills/registry.ts`, whose load check rejects any skill that
needs approval. They need the permission policy and an executor that calls Composio and
`suly_consume_connector_approval`. Tool slugs come from Composio's public docs; argument names are unchecked against a live call.
