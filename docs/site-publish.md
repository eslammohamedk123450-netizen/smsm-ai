# Publishing a page, and taking it down again

A page built by the site family is a private file. Publishing is a separate act: the page gets a
short public address, on the company's own host, that anybody can open. Taking it down is an act of
the same weight, so it is a skill of its own rather than an option on publishing.

## What a person reads

| Step | What he sees |
| --- | --- |
| asking for it | a preview: the page's title, its address, and one line saying anybody with the address can open it |
| saying yes | «الصفحة بقت على الإنترنت: https://solina.suly.cloud/p/…» then «أي حد عنده العنوان ده يقدر يفتحها.» and «لو عايز تشيلها، قولّي «شيل الصفحة» وأنا أشيلها في أي وقت.» |
| saying «شيل الصفحة» | «شلت الصفحة. العنوان ده بقى بيرد «الصفحة دي مش موجودة».» |
| asking for a page that is not his | «مفيش صفحة بالعنوان ده منشورة من حسابك، فما شلتش حاجة.» |
| publishing with no public host configured | «الصفحة محفوظة عندك، بس لسه مفيش عنوان عام أنشر عليه.» and nothing is published |

No provider name, no project name and no quota number appears in any of these. The address is built
from `PUBLISHED_SITE_BASE_URL` and nothing else; there is no fallback to the platform's own address,
because a link a person sends to a friend must not carry our infrastructure in it.

## The address

```
PUBLISHED_SITE_BASE_URL + "/p/" + slug
```

`slug` comes from the page title: Arabic letters kept, everything else collapsed to one dash,
cut to 60 characters, `page` when the title has nothing usable. A taken slug gets `-2`, `-3`, …
The address is returned with the page and stored on the row, so nothing has to be recomputed later.

## How it is served

`supabase/functions/site-host` is a public function (deploy it with `--no-verify-jwt`; it is the only
public function in the project). It reads one row by slug with the service role and returns the page
bytes unchanged, with:

- `content-security-policy: sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:`
  — no script runs, nothing loads from outside, no form submits, even if something got past the
  sanitiser. The policy is the second lock, not the first;
- `cache-control: no-store` — taking a page down takes effect on the next request, not after a cache
  expires;
- `x-robots-tag: noindex, nofollow` and `referrer-policy: no-referrer`;
- `x-content-type-options: nosniff`.

A page that was taken down and a slug that never existed get the same 404 page, in Arabic: the host
does not confirm which addresses once existed. A database that is not answering is a 503, never a
404, so nobody goes and republishes a page that is still there. Anything but `GET`/`HEAD` is a 405.

The handler lives in `site-host/host.ts` and takes its lookup as an argument, so the status codes,
headers and bodies are tested over real `Request` objects without a database, and a real HTTP run can
be made over loopback.

## The table

`supabase/migrations/20261210080000_published_sites.sql`:

```
published_sites(slug text primary key, user_id uuid, title text, html text, bytes int, created_at)
```

Row level security is on with **no policies at all**: only the service role (inside the host function
and inside the skill) reads or writes it. `anon` and `authenticated` have every grant revoked. The
checks refuse a slug with a slash, a query or whitespace, a page over 400 KB, and a `bytes` that
disagrees with the stored text.

## Taking a page down

The unpublish path, in full:

1. He says «شيل الصفحة», or names the page. The loop shows him the preview first: which page, which
   address, and that the address will answer «مش موجودة» afterwards.
2. On his yes, `site.unpublish` takes the address he was given (or the bare name) and extracts the
   slug. A full address, a bare slug and an address with a trailing slash all resolve to the same
   slug; a value with nothing usable in it is refused before any query.
3. The row is deleted **only** where `slug` matches **and** `user_id` is his own. Another person's
   page cannot be reached from his account, and the answer says nothing was taken down.
4. No row matches: he is told nothing was published at that address, not that it was taken down.
5. From the next request the address answers 404. Nothing is cached, so there is no window.

The skill never touches the bucket: the private copy of the page stays where the build put it, so
publishing again is one tap and does not need the page rebuilt.

## What the deploy owner has to do

1. Apply the migration.
2. Deploy `site-host` with `--no-verify-jwt`.
3. Set `PUBLISHED_SITE_BASE_URL` (the secret the skills read) to the public host, no trailing slash,
   e.g. `https://solina.suly.cloud`.
4. Put the public host in front of the function so `/p/<slug>` reaches it, passing the slug through.
   The function accepts either `/p/<slug>` or `/functions/v1/site-host/<slug>` on the request path,
   so a rewrite that keeps the path and a rewrite that forwards the function path both work. This
   repo does not serve `solina.suly.cloud` and holds no rewrite rule for it, so this step cannot be
   done from here.

Until step 4 exists, publishing refuses with «الصفحة محفوظة عندك، بس لسه مفيش عنوان عام أنشر عليه.»
and writes nothing. That is the intended state, not a bug: a page nobody can open is better than a
link with our infrastructure in it.

## Tests

`skills/tests/site_publish.test.ts` (14 cases, no bucket, no network, no keys): the address and its
shape, the duplicate title, the missing host, a page outside the account, a missing page, an
oversized page, the bytes that are served being the bytes that were checked, 200 with the policy,
200 → unpublish → 404 in one run, another person's page, a bare name, the wrong method, a path with
no page, and a database that is not answering. `skills/families/site_test.ts` holds the declaration:
building acts, publishing and taking down are `write`, tier `ask`, and both require his yes.

## design.website: build it and publish it in one yes

`design.website` is the same act from the other end: a person describes a site, the page is built,
and it is published at `/p/<slug>`. One skill, one preview, one yes.

- **Before the yes:** the loop shows the preview for a write skill: what it is about to do. Nothing
  has been built or written at that point.
- **After the yes:** one model call builds the page (`skills/studio/site/build.ts`, shared with
  `site.build_page`), the sanitiser runs on the bytes that would ship, the page is stored as a file
  in his account, and then `skills/studio/site/publish.ts` writes the row that the host serves.
- **What he reads:** «الصفحة بقت على الإنترنت: <العنوان>» / «أي حد عنده العنوان ده يقدر يفتحها.» /
  «لو عايز تشيلها، قولّي «شيل الصفحة» وأنا أشيلها في أي وقت.» then the sections it built and
  anything the sanitiser took out.
- **No price, no credit, no number on screen.** Studio's builder quoted a price and held a consent
  gate; the gate is kept, the price is not.
- **No abort in the middle.** The old build path aborted at 100 seconds. Here there is no abort: one
  model call, and nothing is written until a whole page comes back and passes the sanitiser. A slow
  or failed model produces a sentence, not half a page. The function's own timeout is the only
  limit, and it fails the call before anything is stored.
- **With no public host configured,** the page is still built and saved as a file, and the answer
  says it is not on the internet yet. The build is never thrown away because publishing is
  unconfigured.

Tests: `skills/tests/design_website.test.ts` (7 cases) covers the declaration and the gate, a build
that publishes and answers 200, no number anywhere on screen, the no-host state, a thin brief with
no model call, a reply that is not a page, and the brief and audience reaching the model.
