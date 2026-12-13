# Deploy lanes

## A page is served from the site, never from a function

User-facing pages live on suly.cloud (marketing/solina, published to the domain by a marker). A page
calls the edge functions for data; it is never itself served by one.

The reason is the gateway, not taste. Supabase's edge gateway serves every route under
/functions/v1 with `Content-Type: text/plain` and a sandbox Content-Security-Policy, so an HTML page
returned from a function reaches the browser as source code: no styles, no script, no working
button, and Arabic text rendered as mojibake. The Telegram /link page was exactly that - it was
rendered inside telegram-webhook, and on every phone the person saw a wall of HTML instead of a
button to link their account.

So the split is: the site holds the page, the function holds the data. `/link/` is a page under
marketing/solina and calls telegram-webhook's `/link/complete` for the result; the function's own
`/link` route answers with a 302 to the page, so links already sitting in old chats land somewhere
usable.

A page that moves for this reason is published like any other page: it ships when a marker commit
carrying `.publish/approve` lands, and not before.
