// Device family. What is proven here: a person with no machine is told how to connect one instead
// of being guessed at, two machines are never guessed between, a file read comes back from the
// machine's own answer, and a refusal from the machine reaches the conversation as words.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";
import { deviceOnline, pickDevice } from "../families/device.ts";

/** A skill context whose only interesting part is the service client. */
function ctxWith(supabase: unknown) {
  const { ctx } = stubCtx();
  (ctx as unknown as { supabase: unknown }).supabase = supabase;
  return { ctx };
}

const ONLINE = () => new Date().toISOString();
const OFFLINE = () => new Date(Date.now() - 10 * 60_000).toISOString();

function machine(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "OMAR-PC",
    platform: "win32 10.0",
    last_seen_at: ONLINE(),
    disconnected_at: null,
    ...overrides,
  };
}

/**
 * A stand-in for the two tables: the machines this account owns, and a job that answers with the
 * outcome the machine would have written.
 */
function fakeBackend(input: {
  devices?: Record<string, unknown>[];
  outcome?: { status: string; output?: string; error?: string | null };
  pollsBeforeAnswer?: number;
}) {
  const devices = input.devices ?? [];
  const inserts: Record<string, unknown>[] = [];
  const outcome = input.outcome ?? { status: "done", output: "محتوى الملف", error: null };
  let polls = 0;
  const pollsBeforeAnswer = input.pollsBeforeAnswer ?? 0;

  return {
    inserts,
    from(table: string) {
      if (table === "device_bridge_devices") {
        const query: any = {
          select: () => query,
          eq: () => query,
          is: () => Promise.resolve({ data: devices, error: null }),
        };
        return query;
      }
      if (table === "device_bridge_jobs") {
        const state: { inserted: Record<string, unknown> | null } = { inserted: null };
        const query: any = {
          insert: (row: Record<string, unknown>) => {
            inserts.push(row);
            state.inserted = { id: "22222222-2222-4222-8222-222222222222", ...row };
            const afterInsert: any = {
              select: () => afterInsert,
              single: () => Promise.resolve({ data: state.inserted, error: null }),
            };
            return afterInsert;
          },
          select: () => query,
          eq: () => query,
          maybeSingle: () => {
            polls += 1;
            if (polls <= pollsBeforeAnswer) {
              return Promise.resolve({ data: { id: "22222222-2222-4222-8222-222222222222", status: "running", result: null }, error: null });
            }
            return Promise.resolve({
              data: { id: "22222222-2222-4222-8222-222222222222", status: outcome.status, result: outcome },
              error: null,
            });
          },
        };
        return query;
      }
      return { select: () => ({ eq: () => ({ is: () => Promise.resolve({ data: [], error: null }) }) }) };
    },
  };
}

Deno.test("device.list: no machine is a sentence with the way to connect one", async () => {
  const { ctx } = ctxWith(fakeBackend({ devices: [] }));
  const result = await runSkill("device.list", {}, ctx);
  assert(result.ok, "listing nothing is still an answer");
  assert(result.text.includes("ربط الكمبيوتر"), `should point at the page: ${result.text}`);
});

Deno.test("device.list: every machine is named with its state", async () => {
  const { ctx } = ctxWith(fakeBackend({ devices: [machine(), machine({ id: "3", name: "LAPTOP", last_seen_at: OFFLINE() })] }));
  const result = await runSkill("device.list", {}, ctx);
  assert(result.text.includes("OMAR-PC") && result.text.includes("LAPTOP"), result.text);
  assert(result.text.includes("1 متصل من 2"), result.text);
});

Deno.test("device.read_file: the machine's own answer comes back", async () => {
  const backend = fakeBackend({ devices: [machine()], outcome: { status: "done", output: "سطر من الملف" } });
  const { ctx } = ctxWith(backend);
  const result = await runSkill("device.read_file", { path: "C:\\Users\\me\\notes.txt" }, ctx);
  assert(result.ok, result.text);
  assertEquals(result.text, "سطر من الملف");
  assertEquals(backend.inserts[0].action, "fs.read");
  assertEquals(backend.inserts[0].approval, "auto", "a read is queued without an approval");
  assertEquals((backend.inserts[0].args as Record<string, unknown>).path, "C:\\Users\\me\\notes.txt");
});

Deno.test("device.read_file: two machines are never guessed between", async () => {
  const backend = fakeBackend({ devices: [machine(), machine({ id: "3", name: "LAPTOP" })] });
  const { ctx } = ctxWith(backend);
  const result = await runSkill("device.read_file", { path: "~/notes.txt" }, ctx);
  assertEquals(result.ok, false);
  assert(result.text.includes("OMAR-PC") && result.text.includes("LAPTOP"), result.text);
  assertEquals(backend.inserts.length, 0, "nothing is queued when the machine is ambiguous");
});

Deno.test("device.read_file: naming the machine picks it", async () => {
  const backend = fakeBackend({ devices: [machine(), machine({ id: "3", name: "LAPTOP" })], outcome: { status: "done", output: "من اللابتوب" } });
  const { ctx } = ctxWith(backend);
  const result = await runSkill("device.read_file", { path: "~/notes.txt", device: "laptop" }, ctx);
  assert(result.ok, result.text);
  assertEquals(backend.inserts[0].device_id, "3");
});

Deno.test("device.read_file: a refusal from the machine reaches the person as words", async () => {
  const backend = fakeBackend({
    devices: [machine()],
    outcome: { status: "error", output: "", error: "المسار ده برّه الأماكن المسموح بيها" },
  });
  const { ctx } = ctxWith(backend);
  const result = await runSkill("device.read_file", { path: "/etc/passwd" }, ctx);
  assertEquals(result.ok, false);
  assert(result.text.includes("برّه الأماكن"), result.text);
});

Deno.test("device.info: asks the machine about itself", async () => {
  const backend = fakeBackend({ devices: [machine()], outcome: { status: "done", output: "hostname: OMAR-PC\nplatform: Windows" } });
  const { ctx } = ctxWith(backend);
  const result = await runSkill("device.info", {}, ctx);
  assert(result.ok, result.text);
  assertEquals(backend.inserts[0].action, "sys.info");
});

Deno.test("device.list: a machine that has not spoken for a minute is not online", () => {
  assertEquals(deviceOnline(machine(), Date.now()), true);
  assertEquals(deviceOnline(machine({ last_seen_at: OFFLINE() }), Date.now()), false);
  assertEquals(deviceOnline(machine({ disconnected_at: ONLINE() }), Date.now()), false);
  assertEquals(deviceOnline(machine({ last_seen_at: null }), Date.now()), false);
});

Deno.test("device.list: a single machine needs no name, and a name that matches nothing says so", () => {
  assertEquals(pickDevice([machine()]).device?.name, "OMAR-PC");
  const missing = pickDevice([machine()], "DESKTOP-XYZ");
  assertEquals(missing.device, undefined);
  assert(String(missing.reason).includes("OMAR-PC"), String(missing.reason));
});

// The router offers the planner exactly what is registered. If the device family is dropped from
// the registry, the agent silently stops being able to reach a person's machine, so that is a test.
Deno.test("device.list: the family is offered to the planner", async () => {
  const { SKILLS } = await import("../registry.ts");
  const ids = SKILLS.filter((skill) => skill.family === "device").map((skill) => skill.id).sort();
  assertEquals(ids, ["device.info", "device.list", "device.read_file"]);
});
