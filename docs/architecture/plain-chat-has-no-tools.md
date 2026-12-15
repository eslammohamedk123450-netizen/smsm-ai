# Plain chat has no tools

`execution_mode: "chat"` is not the agent with fewer tools. It is a different path:

- `index.ts` sets `basicChatOnly` for it, builds a short prompt from the user's own context, and
  sends the conversation to the model. The agent loop is never entered, and no tool list is passed.
- The model therefore knows only what the prompt tells it. A feature that exists only as a tool is
  invisible to it, and the honest-sounding answer it gives is that the feature does not exist.

That is not a model failure. It is what the path can know. The vault showed it: the owner asked
"إيه اللي في خزنتي؟" in a normal chat and was told there was no such thing, while the screen sat in
Settings two taps away.

## What to do about it

Pick one, in this order:

1. **Answer it on the server.** If the question is about a fact the server holds (metadata, counts,
   where a screen lives), answer it before the model is called, the way
   `_shared/vault_chat_context.ts` does for the vault and `getIdentityAnswer` /
   `getSulyProductAnswer` do for identity and product questions. No model call, no guessing.
2. **Say the feature exists and hand off.** If the answer needs a tool, the chat prompt has to know
   the feature exists and that the work happens in Agent mode, so the reply offers that instead of
   denying the feature. `vaultChatInstruction()` is the shape: three lines, not a policy document.
3. **Never** rely on the model discovering a tool-only feature by itself in chat. It cannot.

## The way out of chat

A plain turn cannot do work, so it hands work off instead: one fenced `work` block at the end of the
reply, which the server reads and the person never sees. It has its own switch, `S0LY_CHAT_WORK`
(default on). See [chat-work-handoff.md](chat-work-handoff.md).

## When a chat reply may write

Chat has no tool path, so a write there is server code you chose to run, not a tool the model picked.
The bar for adding one:

- the person's message asks for it in plain words, every time, with no offer that executes later;
- it touches only the person's own account;
- it cannot reveal a stored value or spend money;
- it is bounded: one call, no retry loop, an expiry on whatever it creates;
- it says plainly what it created and what it did not.

The vault's capture link is the worked example: `planVaultChatQuestion` decides from the message
alone, one link is minted per ask, it expires in minutes and allows one use, and the reply carries
the URL, the expiry, the ceiling and the rule that the value is typed on the page, never in the chat.
