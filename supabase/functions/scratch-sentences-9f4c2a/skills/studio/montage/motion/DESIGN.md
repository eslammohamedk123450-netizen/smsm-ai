# Design study: the four references, and the motion grammar they share

Written after the owner rejected the footage-driven cut ("real animation, not product shots cut
to a beat"). This is the study the next piece is built from. No stock footage stands in for design:
every frame is layout, type, shape and movement.

## What each reference actually does

### ref-reel3 — the 404 slide reel (29s, 1080x1920, 30fps)
The purest reference and the cheapest to reproduce.
- One background for the whole piece: deep navy, a faint vignette, nothing moving behind the type.
- One headline per slide, two lines maximum, centred, 90-110px, white, with exactly one phrase
  carrying colour: a word in red, a word in green, or a phrase inside a filled pill.
- Emoji sit inline inside the headline and are part of the type, not decoration.
- One mockup card below the headline: a phone with a 404 screen, a code editor with a filename tab,
  a browser search result, a comments card. Each card is a different UI component with its own
  chrome (dots, tab, status bar), drawn, not photographed.
- A small badge pill above the headline names the subject.
- A bottom-right action pill closes the piece.
- Movement: the headline arrives word by word, the card rises and settles, small elements
  (a highlight, an arrow, a cursor) animate inside the card. Cuts are hard, on the beat.

### ref-reel2 — presenter plus numbered cards (44s, 1080x1920, 50fps)
- The presenter is an inset card, not full frame, so the layout is a card stack: presenter card
  at the bottom, content card above it.
- Per item: background colour changes (cream, blue, mint, pink), a white rounded card holds a
  screenshot, the product name sits above it, and a row of five numbered pills marks the position.
- Captions word by word at the bottom with coloured pills behind selected words, the pill colour
  matching the item accent.
- Movement: hard cut, card and number badge swap, captions build.

### Phone-mockup promos (45s, two colourways)
- No footage at all. Cream or navy background, a very large soft glow behind the phone.
- Headline two lines, one accent word in blue with a short underline under that word only.
- A chip above the headline, three feature chips below it.
- One phone mockup, thick bezel, drop shadow, real screens inside, slow scale.
- A four-up grid variant for "all in one place".
- Movement: type builds, phone rises and slowly scales, chips stagger in.

### ref-reel (ePpreneurs, 61s)
- The only one with footage, and the only one we cannot fully match (the animated avatar).
- Its motion-graphics layer is the same grammar as the others: one-line captions with boxed
  highlights, screen inserts in designed frames, a subscribe card.

## The shared grammar

1. **Constant ground.** Background, gradient or glow is set once per piece. It does not move
   except for a very slow drift. All the energy is in the foreground.
2. **One idea per frame.** A headline and one card. Never two competing focal points.
3. **One accent.** A single phrase per headline carries colour. Everything else is neutral.
   Accent appears as text colour, a filled pill behind the word, or an underline under it.
4. **Cards are components.** Phone, code panel, browser, comments, stat, product card. Each has
   chrome (dots, tab, status bar, border) and its own internal micro-motion.
5. **Enter, settle, hold.** Word rise through a mask, card rise with a spring, then hold long
   enough to read. The hold is what makes it feel designed rather than busy.
6. **Hard cuts on the beat.** No crossfades between slides. A cut is the transition. One accent
   sweep or wipe per piece at most, at the biggest moment.
7. **Chips, badges, pills** carry secondary information and stagger in after the headline.

## What this means for the renderer

- The composition becomes a **slide system**: `SlideFrame` (ground + headline slot + card slot)
  plus a library of card components. A piece is a list of slides, not a list of clips.
- Every slide is deterministic layout, so the per-frame cost is CSS compositing, not video decode.
  That is where the cost advantage is: no footage, no decode, no crop.
- Accent colour, headline, badge, card type and card data all live in the spec, so a customer
  supplies text and screenshots and gets a designed piece.

## Kit built for the next piece (no footage)

`SlideFrame`, `Headline` (accent word, accent pill, inline emoji, optional underline),
`Badge`, `CodeCard`, `BrowserCard`, `CommentsCard`, `StatCard`, `PhoneFrame` (reused),
`ActionPill`. Transitions: hard cut, card rise, mask reveal, one accent sweep.

## Open until the new references arrive

- Whether the owner wants the 9:16 slide shape (ref-reel3), the 4:5 or the phone-promo colourways.
- Whether the accent colour is per-piece or per-slide.
- Whether sound design stays (whoosh/hit on cut) on a slide piece with no music.
