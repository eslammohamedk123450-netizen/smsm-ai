#!/usr/bin/env node
// One bottom bar, one sheet, on every page of the Solina site.
//
// The canonical page is marketing/solina/contributions/index.html: it is the page the sheet
// block was written on. Every other page must carry the same <nav id="nav"> and the same
// <div class="sheet">, byte for byte, except for the single aria-current="page" that marks
// where the reader is. Anything else is a second menu, which is how two menus happened.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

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

function nav(html) {
  const m = html.match(/<nav id="nav"[\s\S]*?<\/nav>/);
  return m ? m[0] : null;
}

// The bar starts hidden on pages whose script reveals it after sign-in, and is visible on a
// static page that has no such script. That one attribute is the only difference allowed.
const norm = (s) => s === null ? null : s
  .replace(/<nav id="nav" hidden>/, '<nav id="nav">')
  .replace(/ aria-current="page"/g, '');
const route = (p) => '/' + relative(ROOT, p).replace(/index\.html$/, '');

if (!statSync(CANON, { throwIfNoEntry: false })) fail(`canonical page ${CANON} is not in the tree, so there is no sheet to check against`);
const canon = readFileSync(CANON, 'utf8');
const canonNav = nav(canon), canonSheet = sliceDiv(canon, '<div class="sheet"');
if (!canonNav) fail(`canonical page ${CANON} has no <nav id="nav">`);
if (!canonSheet) fail(`canonical page ${CANON} has no <div class="sheet">`);

const items = (s) => ({
  links: (s.match(/<a class="navi"/g) || []).length,
  buttons: (s.match(/<button class="navi"/g) || []).length,
});
const canonItems = items(canonNav);
if (canonItems.links !== 4 || canonItems.buttons !== 1)
  fail(`canonical bar is ${canonItems.links} links + ${canonItems.buttons} button, the rule is 4 + 1`);

// What the bar and the sheet must say, not just that the pages agree with each other. Sameness
// alone passes three publishes nobody wants: a sheet that loses a row everywhere at once, a bar
// that swaps one destination for another link, and a page deleted together with its row - in all
// three every remaining page still matches every other page. So the bar and the sheet are also
// asserted by name, against the list the reader actually has to be able to reach.
const BAR = ['/logins/', '/people/', '/invites/', '/account/'];  // the four destinations, in bar order
const SHEET = [
  ['/company/', 'الشركة'],
  ['/tasks/', 'المهام'],
  ['/goals/', 'أهدافي'],
  ['/memory/', 'ذاكرة سولينا'],
  ['/contributions/', 'ساهم في التغذية'],
  ['/work/', 'أعمال حقيقية'],
];

const barHrefs = [...canonNav.matchAll(/<a class="navi"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
if (barHrefs.join(' ') !== BAR.join(' '))
  fail(`canonical bar links are ${barHrefs.join(' ') || '(none)'}, the rule is ${BAR.join(' ')}`);

const sheetRows = [...canonSheet.matchAll(/<a class="row"[^>]*href="([^"]+)"[^>]*>[\s\S]*?<span class="k">([^<]*)<\/span>/g)]
  .map((m) => [m[1], m[2]]);
const wantRows = SHEET.map((r) => r.join(' ')).join(' | ');
const gotRows = sheetRows.map((r) => r.join(' ')).join(' | ');
if (gotRows !== wantRows)
  fail(`canonical sheet rows are: ${gotRows || '(none)'}\nthe rule is: ${wantRows}`);

// The forwarders are not pages: they take a minted token and send the reader on.
const FORWARDERS = new Set(['invite', 'vault', 'vault-permission']);
// /connect/ is the device pairing screen: it is reached from a QR code, carries its own single
// purpose design and no shell. Named here so the exception is a decision and not an oversight.
// /link/ is the Telegram link landing page: it is reached from a chat message, carries one form and
// no shell, and is served by the site rather than the function precisely because it must not render
// as source. Named here so the exception is a decision, not an oversight.
// /privacy/ and /terms/ are the two pages a person reads before signing in, and a reviewer reads
// without signing in at all. No bar and no sheet on purpose: a legal page with a bottom nav is a
// page that invites you to leave it.
const STANDALONE = new Set(['connect', 'link', 'privacy', 'terms']);

// The four destinations live in the bar, so they must not be rows. Every other page must be one:
// a page that exists and has no row is a page the reader cannot reach.
const DESTINATIONS = new Set(['/account/', '/logins/', '/people/', '/invites/']);

// The door. / is where a stranger lands and where the sign-in redirect returns, so it has to carry
// the chrome, but it is not somewhere the reader goes from the sheet - reaching / from inside the
// app would just be the account page by another address. Exempt from the row rule, nothing else.
const ENTRY = new Set(['/']);

// A page the sheet points at has to exist. Without this, deleting a page and its row together
// passes: the remaining pages still all match the canonical one.
const presentRoutes = new Set(pages(ROOT).map(route));
for (const [href] of SHEET)
  if (!presentRoutes.has(href))
    fail(`page ${href} is in the sheet rule but not in the tree`);

const allPages = pages(ROOT)
  .filter((p) => !FORWARDERS.has(relative(ROOT, p).split('/')[0]) && !STANDALONE.has(relative(ROOT, p).split('/')[0]))
  .map(route);

let bad = 0;
for (const page of pages(ROOT)) {
  const top = relative(ROOT, page).split('/')[0];
  if (FORWARDERS.has(top)) { console.log(`skip ${relative('.', page)} (forwarder)`); continue; }
  if (STANDALONE.has(top)) { console.log(`skip ${relative('.', page)} (standalone page)`); continue; }
  const html = readFileSync(page, 'utf8');
  const where = relative('.', page);
  const pnav = nav(html), psheet = sliceDiv(html, '<div class="sheet"');
  const problems = [];

  if (!pnav) problems.push('no <nav id="nav">');
  if (!psheet) problems.push('no <div class="sheet">');
  if (pnav) {
    const it = items(pnav);
    if (it.links !== 4 || it.buttons !== 1) problems.push(`bar has ${it.links} links + ${it.buttons} button, the rule is 4 + 1`);
    if (norm(pnav) !== norm(canonNav)) problems.push('bar differs from the canonical bar');
  }
  if (psheet) {
    if (norm(psheet) !== norm(canonSheet)) problems.push('sheet differs from the canonical sheet');
    const marks = (psheet.match(/ aria-current="page"/g) || []).length;
    if (marks > 1) problems.push(`${marks} rows marked aria-current, at most one`);
    const row = psheet.match(new RegExp(`<a [^>]*href="${route(page)}"[^>]*>`));
    if (row && !row[0].includes('aria-current="page"'))
      problems.push(`page ${route(page)} is in the sheet but not marked current`);
  }

  if (psheet) {
    const rows = [...psheet.matchAll(/<a [^>]*class="row"[^>]*href="([^"]+)"/g)].map(m => m[1]);
    for (const href of rows)
      if (DESTINATIONS.has(href)) problems.push(`row ${href} is a destination, it belongs in the bar`);
    const missing = allPages.filter((r) => !DESTINATIONS.has(r) && !ENTRY.has(r) && !rows.includes(r));
    for (const href of missing) problems.push(`page ${href} exists but has no row in the sheet`);
  }

  if (problems.length) { bad++; console.log(`FAIL ${where}\n  - ${problems.join('\n  - ')}`); }
  else console.log(`ok   ${where}`);
}

function fail(msg) { console.error(msg); process.exit(1); }
if (bad) { console.error(`\n${bad} page(s) carry a bar or sheet that is not the canonical one.`); process.exit(1); }
console.log(`\nEvery page carries the canonical bar and sheet: ${BAR.length} bar links and ${SHEET.length} rows, in the order the reader reaches them.`);
