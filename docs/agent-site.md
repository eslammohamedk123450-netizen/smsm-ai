# The site family

One page, built from a brief, stored as a single HTML file. It is the first family written for the
agent's head rather than ported from Studio, and the first with a page allowlist the code enforces.

## What is live, and what is not

| Skill | Live | Tier | Why |
| --- | --- | --- | --- |
| `site.build_page` | yes | `act` | it produces a file for the person who asked; nothing outside the app changes |
| `site.publish` | no, catalogued | `hand_back` | putting a page on a public address changes something other people can reach |

Publishing is not a smaller version of building. The storage a skill gets here is private and signed
for an hour, so a published page needs a public path, a domain, and a confirmation that names the
address. Until that exists the family hands it back rather than pretending. The family declares this
itself; the loop reads the declaration and never widens it.

## The page allowlist

The model writes the page, so the page is untrusted. `skills/studio/site/sanitise.ts` runs after the
model, on the bytes that would ship, and refuses rather than returning anything half-clean:

- **removed with their content:** `script`, `iframe`, `object`, `embed`, `noscript`, `template`;
- **removed, contents kept:** `form`, `link`, `base`, a `meta refresh`;
- **removed everywhere:** `on*` event handlers, `javascript:` and `vbscript:` urls, and anything
  that loads from another origin (`src`, `srcset`, `poster`, `data`, `background`). A plain `<a
  href>` to another site stays: it loads nothing until the person chooses to click it;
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
`skills/families/site_test.ts` holds the family (a scripted model, a fake upload, no bucket). Each
case was run against the code before its rule existed and failed for the reason its title names.
