# Solina site: how signing in works

Read this before writing a page that signs anyone in, or a page that assumes someone is signed in.

## Two flows, on purpose

**The gate (`/` and `/account/`) is implicit.** The row is a plain anchor to the Supabase authorize
URL, the browser navigates, Google answers, and the tokens come back in the fragment. There is no
PKCE verifier because nothing initiated the flow from JavaScript, and the client on those pages is
created with `flowType: 'implicit'` so it reads that fragment.

**Every other page is PKCE.** `/company/` and the shell pages call `sb.auth.signInWithOAuth(...)`,
which stores a verifier in this browser and exchanges the returned code. Their clients are created
with `flowType: 'pkce'`.

The two are not interchangeable. A page whose client is PKCE cannot finish an implicit fragment, and
a page that receives a `?code=` without having stored a verifier cannot exchange it. That is exactly
how `/company/` failed once: it looked signed out while the person was signed in on another page.

## Two things every sign-in path needs

**A login stamp in `redirect_to`.** `?login=<timestamp>` makes the return leg a URL the browser has
never cached. Without it, a document cached before a deploy can be what the tokens land on - and that
document's client may be the old one, which cannot read them.

**`prompt=select_account`.** With one Google account live in the browser, Google skips the chooser and
signs in silently. Fine for one person, wrong for anyone with a work and a personal account: their
Solina account would attach to whichever is default. On the plain authorize URL it is a query
parameter; through `signInWithOAuth` it goes in `options.queryParams`.

## Reading the session

Read the token at the moment of the request, not once at load. `sb.auth.getSession()` inside the call
that needs it, and if there is no token, say so in Arabic and show the sign-in - do not post with an
empty bearer and let a gateway answer in English. Pages that only snapshot the session at load also
subscribe to `sb.auth.onAuthStateChange`, so a session that arrives a moment later is not invisible.

## The drawer is the only navigation

There is no bottom bar. Every page inside the app carries the same `<div class="sheet">` drawer,
opened by the header button, and `scripts/check-solina-nav.mjs` fails the build if a page has a bar,
a different drawer, or is unreachable from it. Pages reached from outside the app (`/connect/`,
`/link/`, `/privacy/`, `/terms/`, and the public `/work/` showcase) are named exceptions in that
script, not oversights.
