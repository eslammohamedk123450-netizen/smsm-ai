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

import { buildCompany } from "../supabase/functions/_shared/company/roster.ts";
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
import { runCompanyTask } from "../supabase/functions/_shared/company/run.ts";
import type { CompanyRunDeps } from "../supabase/functions/_shared/company/run.ts";
import { createMemoryBoard } from "../supabase/functions/_shared/agent_team/board.ts";
import { joinTeamResults } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberRunInput } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberOutcome } from "../supabase/functions/_shared/agent_team/types.ts";
import type { Company, CompanyTaskResult } from "../supabase/functions/_shared/company/types.ts";

const PORT = Number(Deno.env.get("PORT") ?? 8099);
const PAGE = new URL("../marketing/solina/company/index.html", import.meta.url);

const store: {
  company: Company | null;
  tasks: CompanyTaskResult[];
  orders: OrderRow[];
  assignments: AssignmentRow[];
} = { company: null, tasks: [], orders: [], assignments: [] };

/** The preview keeps the day book in memory, with the same pure rules the server uses. */
function recordTask(company: Company, task: CompanyTaskResult): void {
  const at = new Date().toISOString();
  const existing = store.orders.find((order) => order.id === task.id);
  const order = existing ?? orderFromTask({ task, company, userId: "preview-user", at });
  const assignments = existing
    ? store.assignments.filter((row) => row.orderId === task.id)
    : assignmentsFromTask({
        task,
        company,
        userId: "preview-user",
        briefFor: (key) => partObjective(company, key, task.objective),
        at,
      });
  const folded = applyTaskToDaybook({ order, assignments, task, at });
  store.orders = [...store.orders.filter((row) => row.id !== folded.order.id), folded.order];
  store.assignments = [
    ...store.assignments.filter((row) => row.orderId !== folded.order.id),
    ...folded.assignments,
  ];
}

function scriptedWork(member: MemberRunInput): string {
  const key = member.member.id.replace("dept:", "");
  const objective = member.task;
  switch (key) {
    case "marketing":
      return [
        "الخطة:",
        "- أختار عرض واحد واضح وأبنيه على القنوات اللي فيها عميل فعلاً.",
        "- أجهز 3 منشورات ورسالة واحدة للعملاء القدام.",
        "الشغل:",
        `خطة تسويق: ${objective}`,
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

function previewDeps(): CompanyRunDeps {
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
        content: scriptedWork(input),
        calls: 1,
        artifactKey: `part:${input.slot.slotKey}`,
      };
    },
    join: joinTeamResults,
  };
}

const SHIM = (empty: boolean, scroll: number, open: string) => `<script>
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
    if (${scroll} > 0) window.scrollTo(0, ${scroll});
    if (${JSON.stringify(open)}) {
      var button = document.querySelector('[data-persona="' + ${JSON.stringify(open)} + '"]');
      if (button) button.click();
    }
  }, 600);
})();
</script>
<span id="preview-badge"></span>`;

async function page(empty: boolean, scroll: number, open: string): Promise<Response> {
  const html = await Deno.readTextFile(PAGE);
  const injected = html.replace("</nav>", "</nav>\n" + SHIM(empty, scroll, open));
  return new Response(injected, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function api(request: Request): Promise<Response> {
  const body = await request.json().catch(() => ({}));
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

  if (body.action === "state") {
    if (body.empty) return json({ company: null, tasks: [], day: null });
    const day = store.company
      ? buildDayView({
          day: dayInCairo(new Date().toISOString()),
          orders: store.orders,
          assignments: store.assignments,
          departments: store.company.departments.map((department) => ({ key: department.key, name: department.name })),
        })
      : null;
    return json({ company: store.company, tasks: store.tasks, day });
  }

  if (body.action === "create") {
    store.company = buildCompany({ name: body.name, field: body.field });
    store.tasks = [];
    store.orders = [];
    store.assignments = [];
    return json({ company: store.company });
  }

  if (body.action === "task") {
    if (!store.company) return json({ error: "اعمل الشركة الأول." }, 400);
    const task = await runCompanyTask({
      company: store.company,
      objective: String(body.objective ?? ""),
      userId: "preview-user",
      deps: previewDeps(),
    });
    store.tasks.unshift(task);
    recordTask(store.company, task);
    return json({ task });
  }

  return json({ error: "action غير معروف" }, 400);
}

async function seed(): Promise<void> {
  store.company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة قهوة" });
  // One task in the state the production server returns the moment the parts
  // are queued: the departments are working in the background and the page is
  // free to close.
  const queuedObjective = "جهز خطة تسويق وموقع للمتجر";
  const queuedRoute = routeCompanyTask(store.company, queuedObjective);
  const working = queuedTask({
    company: store.company,
    taskId: "task_preview_queued",
    objective: queuedObjective,
    route: queuedRoute,
    at: new Date().toISOString(),
  });
  store.tasks.push(working);
  recordTask(store.company, working);

  for (const objective of [
    "اعمل خطة تسويق للشهر الجاي للعرض الجديد",
    "اعمل عرض سعر للباكدج الشهري",
    "اعمل حاجة كويسة للشركة",
  ]) {
    const task = await runCompanyTask({ company: store.company, objective, userId: "preview-user", deps: previewDeps() });
    store.tasks.unshift(task);
    recordTask(store.company, task);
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
    const view = store.company
      ? buildDayView({
          day: dayInCairo(new Date().toISOString()),
          orders: store.orders,
          assignments: store.assignments,
          departments: store.company.departments.map((department) => ({ key: department.key, name: department.name })),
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
    );
  }
  return new Response("not found", { status: 404 });
});
