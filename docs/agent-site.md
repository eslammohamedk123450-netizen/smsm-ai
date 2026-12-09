# The site family

One page, built from a brief, stored as a single HTML file. It is the first family written for the
agent's head rather than ported from Studio, and the first with a page allowlist the code enforces.

## What is live, and what is not

| Skill | Live | Tier | Why |
| --- | --- | --- | --- |
| `site.build_page` | yes | `act` | one page from a brief; a file for the person who asked, nothing outside the app changes |
| `site.build_site` | yes | `act` | one stylesheet, then one self-contained page per call, up to four |
| `site.publish` | yes | `ask` | putting a page on a public address changes something other people can reach, so it previews and waits for his yes |
| `site.unpublish` | yes | `ask` | taking the page down again, the same weight of act, and its own skill |

Publishing and taking down are live as of the `feat/connect-publish` branch; the serving function,
the table and the rewrite the deploy owner has to add are in `docs/site-publish.md`.

## A site is pages, not a build

A site is one stylesheet and then one self-contained file per page: the style block is repeated
inside every page. No shared stylesheet file, no step that stitches files together. Every page then
stands on its own when it is moved, downloaded or handed to someone, and a page that depends on a
second artifact breaks the moment it travels. This also matches the Studio builder, which already
emits exactly one self-contained file, so the family is the same shape as the engine he already has.

If repeating the style block ever becomes a real size problem, that is a finding to bring with a
number attached, not a reason to split it now. The family plans at most four pages in one call and
refuses a plan with no stylesheet, no pages, more pages than that, or two pages with the same slug.
One page failing does not throw away the pages that worked: it is named in the answer with its
reason.

Publishing is not a smaller version of building. The storage a skill gets here is private and signed
for an hour, so a published page needs a public path, a domain, and a confirmation that names the
address. That now exists: a page is published on the company's own host at `/p/<slug>`, served by a
public function behind a locked content policy, and taken down by a skill of its own. The address
never carries the platform's own name; when the public host is not configured the skill publishes
nothing and says the page is saved but not yet shareable. The family declares all of this itself;
the loop reads the declaration and never widens it.

## The page allowlist

The model writes the page, so the page is untrusted. `skills/studio/site/sanitise.ts` runs after the
model, on the bytes that would ship, and refuses rather than returning anything half-clean:

- **removed with their content:** `script`, `iframe`, `object`, `embed`, `noscript`, `template`;
- **removed, contents kept:** `form`, `link`, `base`, a `meta refresh`;
- **removed everywhere:** `on*` event handlers, `javascript:` and `vbscript:` urls, and anything
  that loads from another origin (`src`, `srcset`, `poster`, `data`, `background`). A plain `<a
  href>` to another site stays: it loads nothing until the person chooses to click it;
- **inside a style block:** `@import` and any `url()` that is not a `data:` uri, because a
  stylesheet can fetch a font, an image or a whole other stylesheet without a tag to see;
- **added if missing:** a doctype, a viewport for a phone, `lang` and `dir` (rtl when the page has
  Arabic, ltr otherwise);
- **refused:** an empty page, a page over 200k characters, a reply with no document in it, and any
  page where a check still finds a script, a frame, a form or a handler after the scrub.

Inline `<style>` and inline `<svg>` are allowed, so a page is self-contained: no fonts, no images,
no requests. The brief's facts are the only facts: the prompt forbids inventing a phone number, a
price, a date, a testimonial or a link, and there are no bracketed placeholders.

What was taken out is reported with the file, in words, because a page that quietly lost a section
is a page the person finds broken later.

## Where it sits

The head plans a site as tasks: content, structure, the page. Each page is one call, so a
multi-page site is several steps and several files, which is what organising and planning are for.
The site builder is built after the composer on purpose: the composer was not shaped around one
family.

## Tests

`skills/studio/site/sanitise_test.ts` holds the allowlist (12 cases, no model, no network);
`skills/families/site_test.ts` holds the family (a scripted model, a fake upload, no bucket);
`skills/tests/site_publish.test.ts` holds publishing and the host handler (real `Request` objects,
an in-memory table, a 200 then a 404 after the page is taken down);
`skills/tests/design_website.test.ts` holds the same act from the design family's end. Each
case was run against the code before its rule existed and failed for the reason its title names.
