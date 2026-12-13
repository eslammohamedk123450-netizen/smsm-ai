/**
 * A local preview of the company page, for looking at it before anything is
 * deployed.
 *
 * The page, the roster, the routing, the review and the task lifecycle are the
 * real modules: this script only stands in for two things that are not running
 * on a laptop, the Supabase function host and the model behind a department.
 * The department writer below is scripted on purpose, so what you see in a
 * screenshot is the page and the mechanism, not a model's prose.
 *
 *   deno run --allow-net --allow-read scripts/company-preview.ts
 */

import { addDepartment, buildCompany } from "../supabase/functions/_shared/company/roster.ts";
import { normalizeText } from "../supabase/functions/_shared/company/text.ts";
import { queuedTask } from "../supabase/functions/_shared/company/dispatch.ts";
import { routeCompanyTask } from "../supabase/functions/_shared/company/routing.ts";
import { partObjective } from "../supabase/functions/_shared/company/dispatch.ts";
import {
  applyTaskToDaybook,
  assignmentsFromTask,
  buildDayView,
  dayInCairo,
  orderFromTask,
} from "../supabase/functions/_shared/company/daybook.ts";
import type { AssignmentRow, OrderRow } from "../supabase/functions/_shared/company/daybook.ts";
import { buildDailyReport } from "../supabase/functions/_shared/company/report.ts";
import { normalizedTime, resumeSchedule, stopSchedule } from "../supabase/functions/_shared/company/schedules.ts";
import type { CompanySchedule } from "../supabase/functions/_shared/company/schedules.ts";
import { addEmployeeSkill, hireEmployee, suggestEmployees } from "../supabase/functions/_shared/company/hiring.ts";
import { handleCompanyRequest } from "../supabase/functions/_shared/company/handler.ts";
import { runCompanyTask } from "../supabase/functions/_shared/company/run.ts";
import type { CompanyRunDeps } from "../supabase/functions/_shared/company/run.ts";
import { createMemoryBoard } from "../supabase/functions/_shared/agent_team/board.ts";
import { joinTeamResults } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberRunInput } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberOutcome } from "../supabase/functions/_shared/agent_team/types.ts";
import type { Company, CompanyTaskResult } from "../supabase/functions/_shared/company/types.ts";

const PORT = Number(Deno.env.get("PORT") ?? 8099);
const PAGE = new URL("../marketing/solina/company/index.html", import.meta.url);

/**
 * One world per company, because the page now holds more than one. `currentId`
 * is the one the preview opens in, and the switcher moves it - the same shape
 * the real endpoint answers with.
 */
type PreviewWorld = {
  company: Company;
  tasks: CompanyTaskResult[];
  orders: OrderRow[];
  assignments: AssignmentRow[];
};

const worlds = new Map<string, PreviewWorld>();
// The company's clock, per company, with the same pure rules the server uses.
const clocks = new Map<string, CompanySchedule[]>();
let currentId = "";

function current(): PreviewWorld | null {
  return worlds.get(currentId) ?? null;
}

/** The preview keeps the day book in memory, with the same pure rules the server uses. */
function recordTask(company: Company, task: CompanyTaskResult): void {
  const world = worlds.get(company.id);
  if (!world) return;
  const at = new Date().toISOString();
  const existing = world.orders.find((order) => order.id === task.id);
  const order = existing ?? orderFromTask({ task, company, userId: "preview-user", at });
  const assignments = existing
    ? world.assignments.filter((row) => row.orderId === task.id)
    : assignmentsFromTask({
        task,
        company,
        userId: "preview-user",
        briefFor: (key) => partObjective(company, key, task.objective),
        at,
      });
  const folded = applyTaskToDaybook({ order, assignments, task, at });
  world.orders = [...world.orders.filter((row) => row.id !== folded.order.id), folded.order];
  world.assignments = [
    ...world.assignments.filter((row) => row.orderId !== folded.order.id),
    ...folded.assignments,
  ];
}

function scriptedWork(member: MemberRunInput, companyName: string): string {
  const key = member.member.id.replace("dept:", "");
  const objective = member.task;
  const name = companyName ? ` (${companyName})` : "";
  switch (key) {
    case "marketing":
      return [
        "الخطة:",
        "- أختار عرض واحد واضح وأبنيه على القنوات اللي فيها عميل فعلاً.",
        "- أجهز 3 منشورات ورسالة واحدة للعملاء القدام.",
        "الشغل:",
        `خطة تسويق${name}: ${objective}`,
        "- الجمهور: اللي بيطلب أونلاين وبيتابع الحساب.",
        "- القنوات: 3 منشورات في الأسبوع، ورسالة واحدة للعملاء القدام.",
        "- الرسالة: العرض في أول سطر، والسعر في آخر سطر.",
        "- القياس: عدد الرسائل اللي جاية من الحساب كل أسبوع.",
      ].join("\n");
    case "sales":
      return [
        "الخطة:",
        "- أفهم احتياج العميل الأول، وبعدين أبني العرض على اللي قاله.",
        "الشغل:",
        "عرض الباكدج الشهري:",
        "- 4 منشورات وإدارة صفحة ورد على الرسائل.",
        "- السعر بيتحدد بعد ما نعرف عدد المنصات.",
        "- الخطوة الجاية: مكالمة قصيرة نتفق فيها على التفاصيل.",
      ].join("\n");
    case "support":
      return [
        "الرد على الشكوى:",
        "- إيه حصل: الطلب اتأخر يوم عن الموعد.",
        "- ليه: ضغط على المطبخ في وقت الذروة.",
        "- اللي هيتعمل: الطلب الجاي عليه خصم 15%، واتأكدنا من الميعاد قبل الخروج.",
      ].join("\n");
    case "design":
      return [
        "الشكل:",
        "- صفحة واحدة، صورة كبيرة في الأول، والسعر تحت الصورة على طول.",
        "- الألوان من هوية المكان: بني غامق وكريمي.",
        "- المقاسات: الموبايل الأول، والأزرار 44 بكسل على الأقل.",
      ].join("\n");
    case "development":
      return [
        "الخطة:",
        "- أبدأ بالصفحة اللي العميل هيشوفها، وأجربها على الموبايل قبل أي حاجة.",
        "الشغل:",
        "الصفحة:",
        "- قسم واحد فيه المنتجات والسعر وزر الطلب.",
        "- بتفتح على الموبايل الأول، والزر بيوصل للفورم.",
        "- اللي اتجرب: الفتح على 390 بكسل والضغط على الزر.",
      ].join("\n");
    case "accounts":
      return [
        "الحساب:",
        "- التكلفة الشهرية: إعلان 2000 جنيه + تصميم 800 جنيه.",
        "- الهامش المتوقع: 35% لو الطلبات 120 في الشهر.",
        "- الافتراض: متوسط الطلب 250 جنيه.",
      ].join("\n");
    case "hr":
      return [
        "الدور: مسؤول تسويق.",
        "- بيعمل إيه: خطة المحتوى والرد على الرسائل.",
        "- بيتبع مين: المدير.",
        "- اللي بيتقاس: عدد الرسائل اللي بقت طلبات.",
      ].join("\n");
    case "legal":
      return [
        "الشروط:",
        "- الطرف الأول بيوفر المحتوى، والثاني بيدفع شهرياً.",
        "- مدة العقد 3 شهور، والإلغاء بإشعار 14 يوم.",
        "- البنود الضريبية محتاجة محامي مرخص يراجعها.",
      ].join("\n");
    default:
      return [
        "الجدول:",
        "- مهمة: خطة الشهر، مسؤول: التسويق، موعد: آخر الأسبوع.",
        "- مهمة: مراجعة الأرقام، مسؤول: الحسابات، موعد: أول الشهر.",
      ].join("\n");
  }
}

function previewDeps(companyName = ""): CompanyRunDeps {
  return {
    board: createMemoryBoard(),
    runMember: async (input: MemberRunInput): Promise<MemberOutcome> => {
      // The scripted department takes a moment on purpose, and a different
      // moment per department: an instant reply would report every desk as
      // finishing in a second, and one constant would report every desk at the
      // same duration. Both are fixture artifacts, not something he should see.
      const stagger = [...input.slot.slotKey].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 4;
      await new Promise((resolve) => setTimeout(resolve, 1200 + stagger * 900));
      return {
        memberId: input.member.id,
        memberName: input.member.name,
        slotKey: input.slot.slotKey,
        status: "completed",
        content: scriptedWork(input, companyName),
        calls: 1,
        artifactKey: `part:${input.slot.slotKey}`,
      };
    },
    join: joinTeamResults,
  };
}

const SHIM = (empty: boolean, scroll: number, open: string, fresh: boolean, pick: number, bottom: boolean) => `<script>
(function(){
  var realFetch = window.fetch.bind(window);
  var fake = { access_token: 'preview', user: { id: 'preview-user' } };
  var real = null;
  Object.defineProperty(window, 'supabase', {
    configurable: true,
    get: function(){
      if (!real) return undefined;
      return { createClient: function(url, key, opts){
        var client = real.createClient(url, key, opts);
        client.auth.getSession = function(){ return Promise.resolve({ data: { session: fake }, error: null }); };
        client.auth.signInWithOAuth = function(){ return Promise.resolve(); };
        client.auth.signOut = function(){ return Promise.resolve(); };
        return client;
      } };
    },
    set: function(value){ real = value; }
  });
  window.fetch = function(input, init){
    var url = typeof input === 'string' ? input : (input && input.url);
    if (url && url.indexOf('/functions/v1/company') !== -1) {
      var body = init && init.body ? JSON.parse(init.body) : {};
      if (${empty} && body.action === 'state') { body.empty = true; }
      return realFetch('/functions/v1/company', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }
    return realFetch(input, init);
  };
  setTimeout(function(){
    var brand = document.querySelector('.brand');
    if (brand) {
      var badge = document.createElement('span');
      badge.textContent = 'معاينة محلية';
      badge.style.cssText = 'margin-inline-start:8px;font:500 9.5px/1 sans-serif;background:#8A5316;color:#fff;border-radius:999px;padding:3px 8px;white-space:nowrap';
      brand.appendChild(badge);
    }
    if (${bottom}) window.scrollTo(0, document.documentElement.scrollHeight);
    else if (${scroll} > 0) window.scrollTo(0, ${scroll});
    if (${JSON.stringify(open)}) {
      var button = document.querySelector('[data-persona="' + ${JSON.stringify(open)} + '"]');
      if (button) button.click();
    }
    if (${fresh}) {
      var freshButton = document.getElementById('newCompany');
      if (freshButton) freshButton.click();
    }
    if (${pick} >= 0) {
      var pills = document.querySelectorAll('[data-company]');
      if (pills[${pick}]) pills[${pick}].click();
    }
  }, 600);
})();
</script>
<span id="preview-badge"></span>`;

async function page(empty: boolean, scroll: number, open: string, fresh: boolean, pick: number, bottom: boolean): Promise<Response> {
  const html = await Deno.readTextFile(PAGE);
  const injected = html.replace("</nav>", "</nav>\n" + SHIM(empty, scroll, open, fresh, pick, bottom));
  return new Response(injected, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/** The handler's view of one preview company, backed by the in-memory world. */
function previewStore(world: World) {
  return {
    loadCompany: async () => world.company,
    saveCompany: async (_userId: string, company: typeof world.company) => { world.company = company; },
    listTasks: async (_userId: string, limit: number) => world.tasks.slice(0, limit),
    // Saving the same task twice is one task, as the table's primary key makes it.
    saveTask: async (_userId: string, task: (typeof world.tasks)[number]) => {
      const at = world.tasks.findIndex((existing) => existing.id === task.id);
      if (at >= 0) world.tasks[at] = task;
      else world.tasks.unshift(task);
    },
  };
}

async function api(request: Request): Promise<Response> {
  const body = await request.json().catch(() => ({}));
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

  const companies = [...worlds.values()].map((world) => world.company);

  if (body.action === "companies") return json({ companies });

  if (body.action === "state") {
    if (body.empty) return json({ company: null, companies: [], tasks: [], day: null });
    const world = (typeof body.companyId === "string" && body.companyId
      ? worlds.get(body.companyId)
      : current()) ?? null;
    if (world) currentId = world.company.id;
    const day = world
      ? buildDayView({
          day: dayInCairo(new Date().toISOString()),
          orders: world.orders,
          assignments: world.assignments,
          departments: world.company.departments.map((department) => ({ key: department.key, name: department.name })),
        })
      : null;
    return json({
      company: world?.company ?? null,
      companies,
      tasks: world?.tasks ?? [],
      day,
      schedules: world ? clocks.get(world.company.id) ?? [] : [],
    });
  }

  if (body.action === "create") {
    const company = buildCompany({ name: body.name, field: body.field });
    // Creating a name he already has updates that company, as the server does.
    const existing = companies.find((candidate) => candidate.name === company.name);
    if (existing) {
      const world = worlds.get(existing.id);
      if (world) world.company = { ...company, id: existing.id };
      currentId = existing.id;
      return json({ company: worlds.get(existing.id)?.company ?? company });
    }
    worlds.set(company.id, { company, tasks: [], orders: [], assignments: [] });
    currentId = company.id;
    return json({ company });
  }

  if (body.action === "hiring.suggest") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    if (!world) return json({ error: "اعمل الشركة الأول." }, 400);
    try {
      // Same rule as the handler: a department he typed by name is added to the
      // company before anybody is suggested for it.
      const typed = typeof body.departmentName === "string" ? body.departmentName.trim() : "";
      const picked = typeof body.departmentKey === "string" ? body.departmentKey.trim() : "";
      let target = world.company;
      let departmentKey = picked;
      if (!departmentKey && typed) {
        const existing = world.company.departments.find(
          (department) => department.key === typed || normalizeText(department.name) === normalizeText(typed),
        );
        if (existing) {
          departmentKey = existing.key;
        } else {
          target = addDepartment(world.company, { name: typed });
          departmentKey = target.departments[target.departments.length - 1].key;
          world.company = target;
        }
      }
      const suggestions = suggestEmployees(target, {
        departmentKey,
        count: typeof body.count === "number" ? body.count : 1,
      });
      return json({ suggestions, company: target });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  if (body.action === "hiring.hire") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    if (!world) return json({ error: "اعمل الشركة الأول." }, 400);
    try {
      world.company = hireEmployee(world.company, { employee: (body.employee ?? {}) as never });
      return json({ company: world.company });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  if (body.action === "hiring.skill") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    if (!world) return json({ error: "اعمل الشركة الأول." }, 400);
    try {
      world.company = addEmployeeSkill(world.company, {
        employeeId: String(body.employeeId ?? ""),
        skill: String(body.skill ?? ""),
      });
      return json({ company: world.company });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  if (body.action === "schedule.create") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    if (!world) return json({ error: "اعمل الشركة الأول." }, 400);
    const objective = String(body.objective ?? "").trim();
    if (!objective) return json({ error: "اكتب الأمر اللي المفروض يتنفذ في الميعاد ده." }, 400);
    let atTime = "";
    try {
      atTime = normalizedTime(String(body.atTime ?? ""));
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
    const row: CompanySchedule = {
      id: crypto.randomUUID(),
      companyId: world.company.id,
      userId: "preview-user",
      objective,
      atTime,
      timezone: "Africa/Cairo",
      status: "active",
      stoppedReason: null,
      stoppedAt: null,
      lastRunAt: null,
      lastTaskId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const list = clocks.get(world.company.id) ?? [];
    // Saving the same time and objective twice is one schedule, as the unique
    // index on the table makes it.
    const existing = list.findIndex((entry) => entry.atTime === row.atTime && entry.objective === row.objective);
    if (existing >= 0) list[existing] = { ...row, id: list[existing].id };
    else list.push(row);
    clocks.set(world.company.id, list);
    return json({ schedule: row });
  }

  if (body.action === "schedule.stop") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    const list = world ? clocks.get(world.company.id) ?? [] : [];
    const at = list.findIndex((entry) => entry.id === body.scheduleId);
    if (!world || at < 0) return json({ error: "الميعاد ده مش موجود في الشركة دي." }, 404);
    try {
      list[at] = stopSchedule(list[at], body.reason, new Date().toISOString());
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
    clocks.set(world.company.id, list);
    return json({ schedule: list[at] });
  }

  if (body.action === "schedule.resume") {
    const world = (typeof body.companyId === "string" && body.companyId ? worlds.get(body.companyId) : current()) ?? null;
    const list = world ? clocks.get(world.company.id) ?? [] : [];
    const at = list.findIndex((entry) => entry.id === body.scheduleId);
    if (!world || at < 0) return json({ error: "الميعاد ده مش موجود في الشركة دي." }, 404);
    list[at] = resumeSchedule(list[at], new Date().toISOString());
    clocks.set(world.company.id, list);
    return json({ resumed: list[at].id });
  }

  if (body.action === "task") {
    const world = (typeof body.companyId === "string" && body.companyId
      ? worlds.get(body.companyId)
      : current()) ?? null;
    if (!world) return json({ error: "اعمل الشركة الأول." }, 400);
    // The order goes through the same handler the deployed function uses, so
    // what this preview proves is the path that ships: routing, the day book
    // write, the idempotency key and the reviewer's refusal all come from that
    // one place. A preview that runs its own path teaches the wrong thing.
    const response = await handleCompanyRequest({
      body,
      userId: "preview-user",
      store: previewStore(world),
      runDepartment: async (input) => {
        const outcome = await previewDeps(world.company.name).runMember({
          member: { id: `dept:${input.departmentKey}`, name: input.departmentKey, persona: "", tools: [] } as never,
          slot: { slotKey: input.departmentKey, brief: input.brief } as never,
        });
        return { content: outcome.content, calls: outcome.calls };
      },
      now: () => new Date().toISOString(),
      writeDaybook: async ({ company, task }) => { recordTask(company, task); },
    });
    return json(response.body, response.status);
  }

  return json({ error: "action غير معروف" }, 400);
}

async function seed(): Promise<void> {
  // Two companies, because the switcher is the point of this screen: one person
  // with a cafe and a studio, each with its own day.
  const cafe = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة قهوة" });
  const studio = buildCompany({ name: "استوديو نور", field: "تصميم جرافيك وهوية بصرية" });
  for (const company of [cafe, studio]) {
    worlds.set(company.id, { company, tasks: [], orders: [], assignments: [] });
  }
  currentId = cafe.id;

  // One task in the state the production server returns the moment the parts
  // are queued: the departments are working in the background and the page is
  // free to close.
  const queuedObjective = "جهز خطة تسويق وموقع للمتجر";
  const queuedRoute = routeCompanyTask(cafe, queuedObjective);
  const working = queuedTask({
    company: cafe,
    taskId: "task_preview_queued",
    objective: queuedObjective,
    route: queuedRoute,
    at: new Date().toISOString(),
  });
  worlds.get(cafe.id)?.tasks.push(working);
  recordTask(cafe, working);

  for (const objective of [
    "اعمل خطة تسويق للشهر الجاي للعرض الجديد",
    "اعمل عرض سعر للباكدج الشهري",
  ]) {
    const task = await runCompanyTask({ company: cafe, objective, userId: "preview-user", deps: previewDeps(cafe.name) });
    worlds.get(cafe.id)?.tasks.unshift(task);
    recordTask(cafe, task);
  }
  // One person hired at the cafe, so the section shows somebody on the payroll
  // next to somebody still only suggested.
  const [cafeOffer] = suggestEmployees(cafe, { departmentKey: "marketing", count: 1 });
  const cafeWorld = worlds.get(cafe.id);
  if (cafeWorld) cafeWorld.company = hireEmployee(cafeWorld.company, { employee: cafeOffer });

  const now = new Date().toISOString();
  clocks.set(cafe.id, [
    {
      id: "sched_cafe_evening",
      companyId: cafe.id,
      userId: "preview-user",
      objective: "ابعت تقرير المبيعات وتكلفة الإعلانات",
      atTime: "20:00",
      timezone: "Africa/Cairo",
      status: "active",
      stoppedReason: null,
      stoppedAt: null,
      lastRunAt: null,
      lastTaskId: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "sched_cafe_morning",
      companyId: cafe.id,
      userId: "preview-user",
      objective: "راجع أرقام الإعلانات من امبارح",
      atTime: "09:00",
      timezone: "Africa/Cairo",
      status: "stopped",
      stoppedReason: "وقفته لأني مش عايز مصاريف إعلانات وأنا مسافر",
      stoppedAt: now,
      lastRunAt: null,
      lastTaskId: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  clocks.set(studio.id, [
    {
      id: "sched_studio_noon",
      companyId: studio.id,
      userId: "preview-user",
      objective: "جهز مسودة عرض للعميل الجديد",
      atTime: "12:30",
      timezone: "Africa/Cairo",
      status: "active",
      stoppedReason: null,
      stoppedAt: null,
      lastRunAt: null,
      lastTaskId: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  for (const objective of ["صمم لوجو وهوية بصرية للعميل الجديد", "اعمل خطة محتوى للحساب"]) {
    const task = await runCompanyTask({ company: studio, objective, userId: "preview-user", deps: previewDeps(studio.name) });
    worlds.get(studio.id)?.tasks.unshift(task);
    recordTask(studio, task);
  }
}

await seed();

Deno.serve({ port: PORT }, async (request) => {
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/functions/v1/company") return await api(request);
  if (url.pathname === "/" ) return Response.redirect(`http://localhost:${PORT}/company/`, 302);
  if (url.pathname === "/company" ) return Response.redirect(`http://localhost:${PORT}/company/`, 302);
  if (url.pathname === "/company/report/" || url.pathname === "/company/report") {
    // The 8pm message, exactly as it would be sent, so it can be read here
    // before anyone is sent anything.
    const world = current();
    const view = world
      ? buildDayView({
          day: dayInCairo(new Date().toISOString()),
          orders: world.orders,
          assignments: world.assignments,
          departments: world.company.departments.map((department) => ({ key: department.key, name: department.name })),
        })
      : null;
    const report = view ? buildDailyReport(view) : null;
    return new Response(report ? report.text : "مفيش شركة في البريفيو.", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (url.pathname === "/company/" ) {
    return await page(
      url.searchParams.has("empty"),
      Number(url.searchParams.get("scroll") ?? 0),
      url.searchParams.get("open") ?? "",
      url.searchParams.has("new"),
      Number(url.searchParams.get("switch") ?? -1),
      url.searchParams.has("bottom"),
    );
  }
  return new Response("not found", { status: 404 });
});
