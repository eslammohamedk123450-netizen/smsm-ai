import { buildCompany } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { queuedTask } from "./dispatch.ts";
import { queueCompanyParts } from "./queue.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

/**
 * A queued department part has to carry its task id in the column, not only in
 * the payload. `agent_task_execution_state` looks the job up by
 * `task_id = p_task_id`, so a row whose column is null can never be leased:
 * brain-router answers 409 and the desk fails a second after it starts, with no
 * model ever called. That failure is invisible from the page, which is why it
 * is held here rather than left to a live run.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Inserted = { table: string; row: Record<string, unknown> };

function fakeClient(): { client: SupabaseClient; inserted: Inserted[] } {
  const inserted: Inserted[] = [];
  const client = {
    from(table: string) {
      return {
        insert(row: Record<string, unknown>) {
          return {
            select() {
              return {
                single() {
                  inserted.push({ table, row });
                  return Promise.resolve({ data: { ...row, id: "job-1" }, error: null });
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { client, inserted };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

Deno.test("a company part job carries its task id in the column the lease check reads", async () => {
  const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
  const objective = "اعمل خطة تسويق للشهر الجاي";
  const route = routeCompanyTask(company, objective);
  const task = queuedTask({ company, taskId: "task_1", objective, route, at: "2026-12-13T02:00:00.000Z" });
  const { client, inserted } = fakeClient();

  const queued = await queueCompanyParts(client, { userId: "user-1", company, task });

  assert(queued === route.departmentKeys.length, `queued ${queued} of ${route.departmentKeys.length}`);
  assert(inserted.length === queued, `inserted ${inserted.length} rows for ${queued} parts`);
  for (const { table, row } of inserted) {
    assert(table === "agent_task_jobs", `wrong table: ${table}`);
    const payload = row.payload as Record<string, unknown>;
    assert(typeof row.task_id === "string", "the job row has no task_id column value");
    assert(UUID.test(String(row.task_id)), `task_id is not a uuid: ${String(row.task_id)}`);
    assert(row.task_id === payload.task_id, "the column and the payload disagree about the task id");
    assert(payload.company_task_id === "task_1", "the payload lost the company task id");
    assert(
      String(row.idempotency_key).startsWith("company:task_1:"),
      `idempotency key is not scoped to the company task: ${String(row.idempotency_key)}`,
    );
  }
});

Deno.test("two departments get two different task ids", async () => {
  const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
  const objective = "اعمل خطة تسويق وصوّر المنتجات";
  const route = routeCompanyTask(company, objective);
  const task = queuedTask({ company, taskId: "task_2", objective, route, at: "2026-12-13T02:00:00.000Z" });
  const { client, inserted } = fakeClient();

  await queueCompanyParts(client, { userId: "user-1", company, task });

  const ids = new Set(inserted.map((entry) => entry.row.task_id));
  assert(ids.size === inserted.length, "two parts share one task id");
});
