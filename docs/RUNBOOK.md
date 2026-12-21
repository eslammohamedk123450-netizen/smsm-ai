# RUNBOOK

Rules that exist because a gate or a check lied, and what each gate covers.

## A gate that measures one path of three is not a gate

21 Dec: the `document_prompt` gate recorded whether a turn carried a file. It fired only when the
`<<solina-file` envelope was in the message, and that envelope is built on one path of three:

- **envelope** (`ai-router/index.ts`): the router parses the file and puts a block in front of the user
  message. Covered.
- **attachment** (same file, the attachments block): the extracted text is appended straight to the user
  message, `pendingDocument` and `documentBlock` stay empty. **Not covered**, and this is the path the
  benchmark turn took.
- **telegram** (`telegram-webhook/handler.ts`): the surface folds `[محتوى الملف: name]\n<text>` into the
  message before the router sees it. **Not covered.**

So a file could be read in full, the model could answer from it, and the gate wrote nothing. The gate was
not wrong about what it measured; it was wrong about how much of the turn it measured.

**The rule.** Every new gate is written with the list of paths it covers, in the same change, and what is
not covered is said in words rather than left to be discovered. A gate whose list has one entry on a
three-path turn is a gate that reassures.

**Covered by the document gate now** (asserted in `_shared/document_gate_test.ts`, one case per path):
envelope, attachment, telegram, and a fileless turn that must write no row. If a fourth path starts
carrying files, it goes into that test in the same change that adds it.
