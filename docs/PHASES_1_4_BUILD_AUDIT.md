# SULY — Phases 1–4 Build Audit & Baseline

**Date:** 2026-11-16  
**Branch:** `develop`  
**Baseline commit before this audit:** `d925a70502ee16197348d3f914c1ff2748a2c101`  
**Purpose:** Record the source-level system inventory and the existing implementation evidence used to continue the first four build phases. This is an engineering inventory, not a penetration-test, production-acceptance, or device-test certificate.

## Repository and runtime inventory

The repository tree at the baseline contains 604 entries. The active product is the Expo Router application in `apps/mobile/`; `supabase/` contains PostgreSQL migrations, RLS/security regressions, Edge Functions, and the server-side AI runtime. The root Node package is a pinned esbuild bundle tool, not a second client application.

| Area | Main source locations | Current responsibility |
|---|---|---|
| Application shell and routes | `apps/mobile/app/`, `src/components/navigation/MainNavigation.tsx` | Expo Router auth/protected routes, web/mobile navigation, deep links |
| Authentication | `src/features/auth/`, `src/lib/supabase/` | Supabase Auth session, callback, protected route state |
| Chat and conversations | `src/features/chat/`, `app/(protected)/chat.tsx` | Messages, SSE streaming, conversation history, attachments, retry |
| Central agent and durable tasks | `supabase/functions/ai-router/`, `brain-router/`, `agent-task-worker/`, `agent-task-scheduler/`, `_shared/agent_task_queue.ts` | One central request router, bounded planning/execution, durable queue, cancellation, usage settlement |
| Media and Studio | `src/features/media/`, `src/features/studio/`, `media-gateway/`, `image-generator/` | User media uploads/delivery, Studio entry points, provider-backed generation guardrails |
| Library and storage | `src/features/media/media-service.ts`, `global_media_assets`, Cloudinary delivery helpers | Owned media metadata, signed/authenticated delivery |
| Projects | `src/features/projects/`, `src/features/chat/chat-service.ts`, `suly_projects` migration/tests | Owner-scoped project CRUD and optional conversation association |
| Billing and credits | `src/features/credits/`, `src/features/billing/`, `suly_credit_*`, usage ledger functions | Holds, transactions, daily grants, plan/entitlement and usage settlement |
| Ads and rewards | `src/features/ads/`, `suly_rewarded_ad_claims` | Reward UI and claims; claims are not verified ad-network revenue |
| Theme and localization | `src/theme/ThemeProvider.tsx`, `colors.ts`, `LocaleProvider.tsx`, `PremiumText.tsx` | Light/dark/system theme, Arabic/English locale, shared semantic palette and typography |
| Deployment and checks | `.github/workflows/`, `apps/mobile/package.json`, root `package.json` | Expo typecheck, Jest, web/Android/iOS exports, Deno tests/typecheck, Pages/Edge deployment workflows |

## Critical flow ownership and evidence matrix

| Critical flow | UI/client owner | Server/data owner | Baseline status and evidence |
|---|---|---|---|
| Sign-in/session | Auth screens and `auth-provider.tsx` | Supabase Auth and profile policies | Existing auth regression tests; current device/session UX remains for Track B |
| Normal chat | `chat-service.ts`, chat route and SSE manager | `ai-router/index.ts`, provider adapters | Existing chat/retry tests; authenticated live provider E2E not established by source review |
| Complex agent task | Chat/Brain task services | Central Agent, task worker/scheduler, queue and usage ledger | Durable queue, cancellation, fencing and settlement regression suites exist |
| Provider/model routing | Chat model selector and admin screens | Route assignments, profiles, eligibility, capability evidence | Existing route governance and evidence registries; provider assignment changes intentionally excluded from this pass |
| Credits and settlement | Balance/upgrade/admin credit screens | Credit holds, transaction ledger, usage settlement RPCs | Regression SQL exists; no balances or pricing changed |
| Media upload/delivery | Attachments, Studio, Library | `media-gateway`, Cloudinary, `global_media_assets` | Authenticated delivery path present; live media acceptance remains separate |
| Projects/conversation linking | Projects screen and chat service | Owner RLS and composite project-owner FK | Source and rollback-only isolation test present; PR #83 remains open/non-mergeable and must be reconciled before closure |
| Admin operations | Admin shell and feature screens | Guarded admin RPCs and audit tables | Broad foundation exists; exhaustive route/RPC/RLS matrix remains a later admin audit item |
| Theme/locale | Shared theme and locale providers | Local persisted preference only | Light/dark/system and Arabic/English foundations exist; full screen contrast/accessibility review remains |


Source review confirms these safeguards already exist on `develop`:

- Activation codes are stored as SHA-256 hashes; the raw bearer code is returned only by the guarded creation RPC and the list RPC returns no plaintext code.
- Admin code creation/listing checks the database-backed admin predicate.
- Activation attempts use a service-role-only per-user limiter with a 15-minute window, a five-attempt cap, a three-second minimum interval, and row locking.
- The central AI router checks explicit resource intent before loading feature context. General study explanations and greetings are covered by regression tests and should remain ordinary chat.

**Known security item for targeted review:** the activation-code creation RPC currently uses an `ON CONFLICT (code_hash) DO UPDATE` path that can reactivate/update an existing hash. Do not reuse an old bearer code to reset its usage/disabled state. A safer duplicate-code policy needs a reviewed migration and rollback regression; it was not changed in this audit because schema migration tooling/verification must be completed before changing live authorization behavior.

## Phase 4 shared design baseline

- `ThemeProvider` supports `system`, `light`, and `dark`, persists the user's choice, and resolves a semantic palette.
- `colors.ts` provides matching semantic keys for dark and light palettes (surface, text, muted text, primary, status colors, borders, cards, inputs, overlays).
- `PremiumText` standardizes Cairo regular/bold typography; reusable `SulyButton`, `SulyCard`, and `SulyScreen` components exist.
- The current roadmap's approved visual direction is a restrained black/white light-and-dark foundation. Do not reintroduce an older gold palette unless the owner explicitly changes the approved direction.

## Baseline verification and constraints

- GitHub Actions run `43896682177` succeeded on code commit `e9908464835e2fce8d78762a24ccd3700135ca9d`: Expo TypeScript typecheck, selected mobile auth/chat/project tests, static Expo Web export, Android and iOS JS bundle exports, Deno Agent/scheduler regression tests, and Deno typecheck.
- The current `develop` head at audit start was `d925a70502ee16197348d3f914c1ff2748a2c101`; the successful run above is a nearby prior code baseline, not a check on this audit commit.
- No browser automation, installed native app, or real Android/iOS device was available in this audit; no visual or device pass is claimed.
- PR #83 remains open and non-mergeable. Its unique patch must be reconciled; do not close/delete it based only on the project files already present.

## Phase 1 disposition

The source inventory, critical-flow ownership matrix, and baseline evidence are now recorded in this maintained document. The inventory is source-level and intentionally records unverified runtime journeys as such. Continue updating it as implementation reveals more dependencies; do not convert an unverified flow to PASS without evidence.


## Execution update — 2026-11-16

### Phase 1 — source inventory disposition
- **DONE — VERIFIED (source-level).** The inventory and critical-flow ownership/evidence matrix above meet the repository/source audit deliverable. It does not certify live end-to-end behavior; those gaps remain in their owning phases.

Read-only checks against Supabase project `razvryvazmqvvqkzetuo` confirmed:
- `suly_activation_codes`, `suly_feature_activations`, and `suly_feature_resources` have RLS enabled.
- Direct anon/authenticated table privileges are denied for these three tables.
- The client-deny policies on activation-code and activation tables are explicitly false for all client operations.
- `suly_activate_feature(uuid,text)` is SECURITY DEFINER with a fixed search_path and is not executable by anon or authenticated; the central server path is the only permitted caller.
- Admin code create/list/resource-management RPCs are executable by authenticated callers but contain server-side `auth.uid()` plus `suly_is_admin()` checks. `suly_my_feature_resources` is authenticated-only and returns resources for the current user.
- Resource table SELECT is protected by an active-resource policy and no direct authenticated table SELECT privilege is granted; the approved bounded RPC remains the student path.

**Confirmed defect:** the deployed `suly_admin_create_activation_code` still uses `ON CONFLICT (code_hash) DO UPDATE`, which can reactivate or mutate an existing bearer code and reset its configured limits. This is not acceptable for a one-time bearer credential.

**Committed but not yet applied/executed:**

The migration source and rollback-only regression are implementation artifacts committed to `develop`. Applying the migration in an isolated test environment, running the SQL regression, reviewing rollback, and any live student/admin journey checks are deferred to Track B. No hosted schema changes were made.

### Phase 3 — student journey
- Source-level parser, intent, and protected-resource paths are present.
- Real student login/activation and actual lecture delivery are **DEFERRED TO TRACK B**; use dedicated test accounts and approved lecture/content source at that time. No passwords or secrets should be sent in chat.

### Phase 4 — design system
- Existing theme provider supports system/light/dark and persisted preference; shared tokens and reusable `SulyButton`, `SulyCard`, and `SulyScreen` primitives exist.
- Muted text tokens were updated to dark `#888888` and light `#6B6B6B`.
- Automated contrast coverage now checks primary/secondary/muted text against background, surface, elevated surface, card, and input backgrounds, plus primary button foreground/background.
- The test file is included in the existing GitHub Actions Jest command. Current-commit CI execution, full visual browser review, and Android/iOS device review are **DEFERRED TO TRACK B**.

### Current first-four-phase implementation disposition
- Phase 1: implementation/source inventory complete.
- Phase 4: shared semantic theme tokens, core-surface migration, and automated contrast regression source committed; full screen/device/accessibility validation deferred to Track B.

**Rule:** Do not keep a build phase open only because its comprehensive tests have not yet run. Record all such tests in Track B. If Track B discovers a defect, create a linked implementation fix in Track A/develop and rerun the relevant case. This document records implementation status, not a claim that the product has passed comprehensive testing.


- فحص صلاحيات القراءة أكد RLS ومنع صلاحيات الجدول المباشرة عن anon/authenticated لجداول الأكواد والاستحقاقات والموارد، وقصر `suly_activate_feature` على service_role.
- فحص دوال الإدارة أكد وجود تحقق `auth.uid()` و`suly_is_admin()` في الدوال المفحوصة؛ لا تُسقط تحذيرات Advisor على أنها ثغرات مثبتة دون تدقيق كل دالة.
- لم يُنفذ اختبار SQL متغير للبيانات لأن Supabase project لا يحتوي حاليًا على فرع تطوير معزول؛ لم تُجرَ أي كتابة جديدة على قاعدة البيانات في هذه الدفعة.
- **خطر متبقٍ:** سباق كودين مختلفين للمستخدم نفسه قد يزيد `used_count` للكود الثاني رغم أن إدخال الاستحقاق قد اصطدم بقيد فريد. يلزم اختبار متزامن وإصلاح ذري بهجرة جديدة في بيئة معزولة قبل إغلاق Phase 2.
- Phase 3: تنفيذ المصدر في المحادثة العادية موجود؛ قبول طالب/مدير حقيقي وتسليم محتوى فعلي يظل BLOCKED حتى توفير حسابات اختبار ومحتوى معتمد.
- Advisor snapshot الحالي: 12 RLS-without-policy informational findings، 2 extensions-in-public warnings، 1 anon SECURITY DEFINER public-share warning، 61 authenticated SECURITY DEFINER warnings، وleaked-password protection disabled. لم يتم تغيير أي إعداد منها في هذه الدفعة.


### تحديث التحقق الآلي — 2026-11-16
- سجل المحاولات السابقة: `43960322088` فشل بسبب syntax error في الاختبار، و`43960664237` فشل بسبب تهيئة npm type dependencies في Deno. أُصلح السببان وأعيد التشغيل؛ لا يُخفى سجل الفشل.
- لا يزال سباق تفعيل كودين مختلفين لنفس المستخدم بحاجة إلى إصلاح ذري واختبار تزامن في بيئة Supabase معزولة.


### Phase 4 — shared monochrome palette implementation — 2026-11-16
- Updated shared Light/Dark semantic tokens to neutral grayscale while preserving token names and component contracts.
- Updated web document shell colors and project creation default color; user-customized project colors and database records were not changed.
- Added grayscale assertions to existing contrast tests and a CI job for Jest + Expo TypeScript.
- GitHub Actions run `43961210070` **SUCCESS** on `6678011330c4f0083321d3486f0c460126627940`; theme/project test job and TypeScript check passed.
- Remaining: screen-by-screen visual QA, native-device QA, accessibility review beyond shared text contrast, and review of any legacy per-record project colors. No DB migration/data update was made.
