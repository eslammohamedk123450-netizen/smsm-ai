/* The service worker decides whether a publish is visible on the next load or sits behind a
 * ten-minute browser cache. That is worth a test that runs with the rest, not a look at the file.
 *
 * The checks below load sw.js into a sandbox with a fake cache and a fake network, and assert the
 * behaviour a person would feel: a navigation goes to the network with the HTTP cache bypassed, a
 * remembered page is used only when the network fails, a fresh answer always beats the remembered
 * one, an offline tap lands on our own page rather than a browser error, and a new worker takes
 * over on the next load instead of waiting for every tab to close.
 *
 * Run: node scripts/check-solina-sw.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../marketing/solina/sw.js', import.meta.url), 'utf8');

function makeEnv({ network } = {}) {
  const handlers = {};
  const store = new Map();      // cacheName -> Map(url -> Response)
  const fetched = [];
  const cacheApi = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return {
        addAll: async (urls) => { for (const u of urls) m.set(new URL(u, 'https://solina.suly.cloud').toString(), new Response('asset:' + u, { status: 200 })); },
        put: async (req, res) => { m.set(typeof req === 'string' ? req : req.url, res); },
        match: async (req) => m.get(typeof req === 'string' ? req : req.url),
      };
    },
    keys: async () => [...store.keys()],
    delete: async (k) => store.delete(k),
    match: async (req, opts = {}) => {
      const key = typeof req === 'string' ? req : req.url;
      if (opts.cacheName) { const m = store.get(opts.cacheName); return m ? m.get(key) : undefined; }
      for (const m of store.values()) if (m.has(key)) return m.get(key);
      return undefined;
    },
  };
  const self = {
    location: { origin: 'https://solina.suly.cloud' },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: async () => { self._skipped = true; },
    clients: { claim: async () => { self._claimed = true; } },
  };
  const ctx = {
    self,
    caches: cacheApi,
    Response,
    URL,
    console,
    fetch: async (req, init = {}) => {
      fetched.push({ url: typeof req === 'string' ? req : req.url, init });
      return network(req, init);
    },
  };
  ctx.self.self = ctx.self;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { handlers, store, fetched, self };
}

function navRequest(url) {
  const req = new Request(url, { method: 'GET' });
  Object.defineProperty(req, 'mode', { value: 'navigate' });
  Object.defineProperty(req, 'destination', { value: 'document' });
  return req;
}

async function respond(env, request) {
  let out;
  env.handlers.fetch({ request, respondWith: (p) => { out = p; } });
  return out === undefined ? null : await out;
}

const results = [];
function check(name, ok, detail = '') { results.push({ name, ok, detail }); }

// 1. install and activate: skipWaiting, claim, old caches pruned
{
  const env = makeEnv({ network: async () => new Response('x') });
  const ip = []; env.handlers.install({ waitUntil: (p) => ip.push(p) });
  await Promise.all(ip);
  check('install calls skipWaiting', env.self._skipped === true);
  await env.store.set('solina-2-static', new Map());          // an old version's cache
  const ap = []; env.handlers.activate({ waitUntil: (p) => ap.push(p) });
  await Promise.all(ap);
  check('activate claims clients', env.self._claimed === true);
  check('activate deletes old version caches', !env.store.has('solina-2-static') && env.store.has('solina-3-static'));
}

// 2. a navigation goes to the network with the HTTP cache bypassed
{
  const env = makeEnv({ network: async () => new Response('fresh page', { status: 200 }) });
  const res = await respond(env, navRequest('https://solina.suly.cloud/connections/'));
  check('navigation hits the network', env.fetched.length === 1);
  check('navigation bypasses the HTTP cache', env.fetched[0].init && env.fetched[0].init.cache === 'no-store', JSON.stringify(env.fetched[0].init));
  check('navigation returns the fresh page', (await res.text()) === 'fresh page');
  await new Promise((r) => setTimeout(r, 10));
  const pages = env.store.get('solina-3-pages');
  check('the fresh page is kept for offline', pages && pages.size === 1);
}

// 3. the network failing falls back to the remembered page, not to a stale-first policy
{
  let first = true;
  const env = makeEnv({
    network: async () => {
      if (first) { first = false; return new Response('published v1', { status: 200 }); }
      throw new Error('offline');
    },
  });
  const url = 'https://solina.suly.cloud/connections/';
  await respond(env, navRequest(url));
  await new Promise((r) => setTimeout(r, 10));
  const res = await respond(env, navRequest(url));
  check('offline navigation serves the remembered page', (await res.text()) === 'published v1');
}

// 4. a fresh network answer beats the remembered one (no stale-first)
{
  let n = 0;
  const env = makeEnv({ network: async () => new Response('published v' + (++n), { status: 200 }) });
  const url = 'https://solina.suly.cloud/connections/';
  await respond(env, navRequest(url));
  await new Promise((r) => setTimeout(r, 10));
  const res = await respond(env, navRequest(url));
  check('second load gets the new publish, not the cache', (await res.text()) === 'published v2');
}

// 5. no network and nothing remembered: a real page, in Arabic, not a browser error
{
  const env = makeEnv({ network: async () => { throw new Error('offline'); } });
  const res = await respond(env, navRequest('https://solina.suly.cloud/logins/'));
  const body = await res.text();
  check('offline with no copy answers 200 with our own page', res.status === 200 && body.indexOf('مفيش نت دلوقتي') !== -1);
}

// 6. an icon is served from the cache first
{
  const env = makeEnv({ network: async () => new Response('network icon', { status: 200 }) });
  const ip2 = []; env.handlers.install({ waitUntil: (p) => ip2.push(p) });
  await Promise.all(ip2);
  const req = new Request('https://solina.suly.cloud/icons/icon-192.png');
  const res = await respond(env, req);
  const body = await res.text();
  check('an icon comes from the cache, not the network', env.fetched.length === 0 && body.indexOf('/icons/icon-192.png') !== -1, body.slice(0, 40));
}

// 7. other origins and non-GET are left alone
{
  const env = makeEnv({ network: async () => new Response('x') });
  const cross = await respond(env, new Request('https://razvryvazmqvvqkzetuo.supabase.co/rest/v1/x'));
  check('another origin is not intercepted', cross === null);
  const post = await respond(env, new Request('https://solina.suly.cloud/connections/', { method: 'POST' }));
  check('a POST is not intercepted', post === null);
}

for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.ok ? '' : '  <- ' + r.detail));
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? 'ALL PASS (' + results.length + ')' : failed + ' FAILED of ' + results.length);
process.exit(failed === 0 ? 0 : 1);
