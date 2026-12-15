#!/usr/bin/env node
// One drawer, on every page of the Solina site that is inside the app.
//
// The bottom bar is gone: navigation is a drawer that slides in from the right, opened by the
// header button. The canonical page is marketing/solina/contributions/index.html, and every other
// page inside the app must carry the same <div class="sheet"> drawer, byte for byte, except for the
// single aria-current="page" that marks where the reader is.
//
// The drawer is also asserted by name, not only for sameness: a drawer that loses a row everywhere
// at once would still match every page. And a page that exists with no row in the drawer is a page
// the reader cannot reach.
import { readFileSync, readdirSync, statSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const ROOT = process.argv[2] || 'marketing/solina';
const CANON_PAGE = process.env.CANON_PAGE || 'contributions';
const CANON = CANON_PAGE.endsWith('.html')
  ? join(ROOT, CANON_PAGE)
  : (statSync(join(ROOT, CANON_PAGE, 'index.html'), { throwIfNoEntry: false })
      ? join(ROOT, CANON_PAGE, 'index.html')
      : join(ROOT, 'index.html'));

function pages(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) pages(p, out);
    else if (name === 'index.html') out.push(p);
  }
  return out.sort();
}

function sliceDiv(html, startTag) {
  const start = html.indexOf(startTag);
  if (start < 0) return null;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start;
  let depth = 0, m;
  while ((m = re.exec(html))) {
    if (m[0] === '</div>') { depth--; if (depth === 0) return html.slice(start, m.index + 6); }
    else depth++;
  }
  return null;
}

// The drawer starts hidden and is revealed by the header button, so hidden is the only attribute
// any page may carry.
const norm = (s) => s === null ? null : s
  .replace(/<div class="sheet" id="sheet" hidden>/, '<div class="sheet" id="sheet">')
  .replace(/ aria-current="page"/g, '');
const route = (p) => '/' + relative(ROOT, p).replace(/index\.html$/, '');

if (!statSync(CANON, { throwIfNoEntry: false })) fail(`canonical page ${CANON} is not in the tree, so there is no drawer to check against`);
const canon = readFileSync(CANON, 'utf8');
const canonSheet = sliceDiv(canon, '<div class="sheet"');
if (!canonSheet) fail(`canonical page ${CANON} has no <div class="sheet">`);
if (/<nav id="nav"/.test(canon)) fail(`canonical page ${CANON} still carries the old bottom bar`);

// What the drawer must say, in the order the reader reaches it: the four destinations first, then
// the rest of the product.
const DRAWER = [
  ['/chat/', 'محادثة'],
  ['/connections/', 'الاتصالات'],
  ['/skills/', 'المهارات'],
  ['/memory/', 'ذاكرة سولينا'],
  ['/learn/', 'قسم التعلم'],
  ['/worklog/', 'سجل الشغل'],
  ['/logins/', 'الخزنة'],
  ['/company/', 'شركاتي'],
  ['/tasks/', 'مهامي المجدولة'],
  ['/goals/', 'أهدافي'],
  ['/corner/', 'الركن الهادي'],
  ['/people/', 'الناس اللي معاك'],
  ['/invites/', 'الدعوات'],
  ['/account/', 'الحساب'],
  ['/contributions/', 'ساهم في التغذية'],
  ['/work/', 'أعمال حقيقية'],
];
const DESTINATIONS = new Set(['/account/', '/logins/', '/people/', '/invites/']);

const drawerRows = [...canonSheet.matchAll(/<a class="row"[^>]*href="([^"]+)"[^>]*>[\s\S]*?<span class="k">([^<]*)<\/span>/g)]
  .map((m) => [m[1], m[2]]);
const wantRows = DRAWER.map((r) => r.join(' ')).join(' | ');
const gotRows = drawerRows.map((r) => r.join(' ')).join(' | ');
if (gotRows !== wantRows)
  fail(`canonical drawer rows are: ${gotRows || '(none)'}\nthe rule is: ${wantRows}`);
if (!/data-act="signout"/.test(canonSheet))
  fail('canonical drawer has no sign-out row');

// The forwarders are not pages: they take a minted token and send the reader on.
const FORWARDERS = new Set(['invite', 'vault', 'vault-permission']);
// Pages that are reached from outside the app and carry their own single-purpose design:
// /connect/ is the device pairing screen, /link/ is the Telegram link landing page, /vault-handoff/ is
// opened by whoever was handed a one-time key and is not signed in at all, /privacy/ and
// /terms/ are read before signing in, /work/ is the public showcase with its own header and its own
// way in. None of them carries the drawer, and each is named here so the exception is a decision.
//
// Two pages are standalone and still carry the drawer: /vault-handoff/ and /vault-deposit/ are opened by
// whoever holds a one-time token, so they look like the site
// a one-time key, so it looks like the site, but it is deliberately not a row in the drawer - a menu
// entry that lands everyone else on "this link is incomplete" is a dead end. Its drawer is still
// checked against the canonical one below; only the row requirement is waived.
const STANDALONE = new Set(['connect', 'link', 'privacy', 'terms', 'work', 'vault-handoff', 'vault-deposit']);
// Standalone pages that carry the canonical drawer and are checked for it, but have no row of their own.
const DRAWER_WITHOUT_ROW = new Set(['vault-handoff', 'vault-deposit']);

// The door. / is where a stranger lands and where the sign-in redirect returns, so it carries the
// chrome, but it is not somewhere the drawer sends the reader.
const ENTRY = new Set(['/']);

// A page the drawer points at has to exist. Without this, deleting a page and its row together
// passes: the remaining pages still all match the canonical one.
const presentRoutes = new Set(pages(ROOT).map(route));
for (const [href] of DRAWER)
  if (!presentRoutes.has(href))
    fail(`page ${href} is in the drawer rule but not in the tree`);

const allPages = pages(ROOT)
  .filter((p) => !FORWARDERS.has(relative(ROOT, p).split('/')[0]) && !STANDALONE.has(relative(ROOT, p).split('/')[0]))
  .map(route);

// A page that renders nothing is the worst thing this site can produce, and a syntax error in any
// one script block does exactly that - the browser stops at the first parse error and draws an empty
// body. So every block on every page is parsed here, not just the last one, and not by hand.
const SYNTAX_DIR = mkdtempSync(join(tmpdir(), 'solina-syntax-'));
function checkScriptBlocks(file) {
  const html = readFileSync(file, 'utf8');
  const blocks = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const problems = [];
  blocks.forEach((body, i) => {
    if (!body.trim()) return;
    const tmp = join(SYNTAX_DIR, `block-${i}.js`);
    writeFileSync(tmp, body);
    const run = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
    if (run.status !== 0) {
      const first = (run.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'syntax error';
      problems.push(`script block ${i + 1} of ${blocks.length} does not parse: ${first.trim()}`);
    }
  });
  return problems;
}

let bad = 0;
for (const page of pages(ROOT)) {
  const top = relative(ROOT, page).split('/')[0];
  /* Every page, including the ones that carry no drawer: a page that does not parse renders blank,
     and that is worse than a page with the wrong menu. */
  const syntax = checkScriptBlocks(page);
  if (syntax.length) {
    bad++;
    console.log(`FAIL ${relative('.', page)}\n  - ${syntax.join('\n  - ')}`);
    continue;
  }
  if (FORWARDERS.has(top)) { console.log(`skip ${relative('.', page)} (forwarder)`); continue; }
  if (STANDALONE.has(top)) {
    const html = readFileSync(page, 'utf8');
    const psheet = sliceDiv(html, '<div class="sheet"');
    if (!DRAWER_WITHOUT_ROW.has(top) || !psheet) { console.log(`skip ${relative('.', page)} (standalone page)`); continue; }
    const where = relative('.', page);
    if (/<nav id="nav"/.test(html)) { bad++; console.log(`FAIL ${where}\n  - still carries the old bottom bar`); continue; }
    if (norm(psheet) !== norm(canonSheet)) { bad++; console.log(`FAIL ${where}\n  - drawer differs from the canonical drawer`); continue; }
    console.log(`ok   ${where} (standalone, canonical drawer, no row)`);
    continue;
  }
  const html = readFileSync(page, 'utf8');
  const where = relative('.', page);
  const psheet = sliceDiv(html, '<div class="sheet"');
  const problems = [];

  if (/<nav id="nav"/.test(html)) problems.push('still carries the old bottom bar');
  if (!psheet) problems.push('no <div class="sheet">');
  if (psheet) {
    if (norm(psheet) !== norm(canonSheet)) problems.push('drawer differs from the canonical drawer');
    const marks = (psheet.match(/ aria-current="page"/g) || []).length;
    if (marks > 1) problems.push(`${marks} rows marked aria-current, at most one`);
    const rows = [...psheet.matchAll(/<a [^>]*class="row"[^>]*href="([^"]+)"/g)].map(m => m[1]);
    const missing = allPages.filter((r) => !ENTRY.has(r) && !rows.includes(r));
    for (const href of missing) problems.push(`page ${href} exists but has no row in the drawer`);
  }

  if (problems.length) { bad++; console.log(`FAIL ${where}\n  - ${problems.join('\n  - ')}`); }
  else console.log(`ok   ${where}`);
}

rmSync(SYNTAX_DIR, { recursive: true, force: true });
function fail(msg) { console.error(msg); process.exit(1); }
if (bad) { console.error(`\n${bad} page(s) carry a drawer that is not the canonical one.`); process.exit(1); }
console.log(`\nEvery page inside the app carries the canonical drawer: ${DRAWER.length} rows in the order the reader reaches them.`);
