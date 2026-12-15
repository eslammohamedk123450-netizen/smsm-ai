// The boundary of what she may do inside a turn, written down so it is not re-litigated.
//
// The line is not "does it write a row". A task in his own list is one tap to remove, and it is the
// thing he keeps asking her to do; refusing that turns her back into a chatbot. The line is "does it
// leave his account or take something from him": the loop may write inside his account, and may
// never act outside it. Nothing it can call sends to another person, spends, or deletes.
//
// This file is the list. A sixth tool fails here until someone writes down which side of the line it
// is on, which is the whole point: the surface grows by decision, not by drift.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { directLoopTools, workOpenTool } from "./direct_loop_tools.ts";
import { assertNoCommittingTool } from "./direct_loop.ts";

/** What the loop may call, and why each one is on the inside. */
const SHIPPED: { name: string; kind: string; why: string }[] = [
  { name: "task.create", kind: "write-own", why: "a task in his own list, one tap to remove" },
  { name: "document.read", kind: "read", why: "reads a file that is already in his conversation" },
  { name: "web.search", kind: "read", why: "reads the public web; nothing of his leaves with it" },
  { name: "memory.save", kind: "write-own", why: "a fact in his own memory, not a message to anyone" },
];

/** The fifth, and the only one a surface has to be given: a door, or no tool. */
const WITH_DOOR = { name: "work.open", kind: "write-own", why: "a job row of his own, so a promise has something behind it" };

function surface() {
  return directLoopTools({
    supabaseUrl: "https://project.test",
    serviceRoleKey: "service-key",
    fetchImpl: (async () => new Response("{}", { status: 200 })) as never,
    client: {
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: () => {
        throw new Error("the surface test touches no table");
      },
    },
  });
}

Deno.test("the loop's surface is these four, and the door adds the fifth", () => {
  const tools = surface();
  assertEquals(tools.map((tool) => tool.name), SHIPPED.map((entry) => entry.name));
  for (const tool of tools) {
    assertEquals(tool.kind, SHIPPED.find((entry) => entry.name === tool.name)?.kind, `${tool.name} changed kind`);
  }
  // No door, no tool: a surface that cannot open work must not offer the block that claims it did.
  assert(!tools.some((tool) => tool.name === WITH_DOOR.name), "work.open appeared without a door");

  const opened = workOpenTool(() => Promise.resolve({ enqueued: true, jobId: "j1" }));
  assertEquals(opened.name, WITH_DOOR.name);
  assertEquals(opened.kind, WITH_DOOR.kind);
});

Deno.test("every tool on the surface is on the inside of the line", () => {
  const tools = surface();
  const opened = workOpenTool(() => Promise.resolve({ enqueued: true }));
  for (const tool of [...tools, opened]) {
    const known = SHIPPED.find((entry) => entry.name === tool.name) ?? (tool.name === WITH_DOOR.name ? WITH_DOOR : null);
    assert(known, `${tool.name} is not in the boundary list; decide which side of the line it is on`);
    assertEquals(tool.kind, known.kind, `${tool.name} changed kind`);
  }
  // And the mechanical half: a committing kind or a committing name throws.
  assertNoCommittingTool([...tools, opened]);
});

Deno.test("the line is his account, not his approval: writing inside it is allowed, acting outside it is not", () => {
  const tools = surface();
  const opened = workOpenTool(() => Promise.resolve({ enqueued: true }));
  // The writes are the ones that belong to him alone.
  assertNoCommittingTool([...tools, opened].filter((tool) => tool.kind === "write-own"));
  // And a tool that acts outside his account is refused even though it is the same shape.
  for (const outside of ["mail.send", "whatsapp.send", "card.pay", "file.delete", "person.invite"]) {
    let threw = false;
    try {
      assertNoCommittingTool([{ ...tools[0], name: outside }]);
    } catch {
      threw = true;
    }
    assert(threw, `${outside} acts outside his account and must be refused`);
  }
});
