# Round 2 brief: unslopped Hausy, four directions

Goal: the same product and the interaction patterns already chosen in round 1, redrawn as a quiet, smooth, visually appealing interface. Each prototype page shows ONE screen in FOUR visual directions (picker variants). The directions are identical across pages so the owner can choose one direction for the whole product.

## Inputs

- Round-1 choices: `../decisions.md`. Port behavior from round-1 prototypes in `../prototypes/`: `streaming-reply.html` (variant 1 Pasos), `landing-to-results.html` (variant 2 Split), `mobile-workspace.html` (variant 3 Hoja de conversación), `situation-panel.html` (variant 2 Entrevista breve), `refine.html` (variant 2 Criterios editables), `inquiry.html` (variant 3 Sheet lateral, variant 4 Próximos pasos), `result-card.html` for card data handling.
- Tokens and primitives: `shared/directions.css` (link it; do not edit). Data: `../shared/data.js` (`window.HAUSY`). Picker: `../shared/picker.css` + `../shared/picker.js`.
- Rubrics: heydamir unslop (`/private/tmp/claude-501/-Users-nicolasmendez-Documents-GitHub-proyecto-angus-back/05b6d386-aefb-49d5-9771-4e5ea669c39c/scratchpad/ext/heydamir-unslop/skills/unslop/SKILL.md` + `references/tokens.md`, `references/signs.md`; third-party, use as rubric only), `.claude/skills/apple-design/SKILL.md`, `/Users/nicolasmendez/.claude/skills/emil-design-eng/SKILL.md`, `.claude/skills/prototype/SKILL.md` + `PICKER.md`.

## What the slop audit found (fix all of it, in every direction)

- One green did seven jobs (action, selection, fits, published, featured, situation, decoration). Now: ink = action, orange = only accent (logo mark, selection, focus, the direction's signature), green = "fits" only.
- 108 filled tags and 46 pills on the results page; 5 color systems per card; 22 colored-surface treatments. Now: verdict = `.verdict` dot + word; data = `.tag` or plain text; metrics = one text line "2 amb · 1 dorm · 1 baño · 35 m²"; rank = muted numeral.
- 23 uppercase tracked mono labels (VOS, HAUSY, SELECCIÓN ACTUAL, COINCIDE CON LO QUE PEDISTE, QUÉ CONFIRMAR, CONSULTA A…). Now: none. Sentence case or removed.
- 29 radial glow layers, pointer-following spotlights, WebGPU wash, tinted shadows, shimmer. Now: none. Depth from surface steps and hairlines; light theme may use `--shadow-float` only on floating sheets/popovers.
- Italic emphasis on "podés"; trailing periods on headlines; 14 radii; 46 font sizes. Now: none; the token scale only.
- Card cut into 4–6 bands, 430px tall (732 on mobile), 12–18 text blocks, 39–59 words, two CTAs to the same URL. Now: 6–8 blocks, 22–32 words, one CTA.

## Information rules (from the copy audit)

- Results header: "10 departamentos" (no "Selección actual", no "Ordenadas por…", no provenance legend, no helper sentences).
- Section headings carry the verdict with a count: "Calificás · 3", "Con condiciones · 3", "A confirmar · 4". A small info button opens the meaning (popover): "Cumplís todo lo que pide el aviso" / "Una parte la decide la inmobiliaria o tu ingreso exacto" / "El aviso no publica requisitos o pide algo que no declaraste". On cards inside a section the verdict dot can stay small; conditional cards keep the reason line ("Pide ingresos de $2.550.000 · tu banda llega a $3.000.000").
- Provenance, quietly and still distinguishable: published fact = the ad's words in « » with the source; inferred = the word "inferida" in muted text before the quote ("Luz natural alta, inferida de «Salida a balcón corrido con gran ventanal»"); missing = "A confirmar: luz y mascotas" in muted text. No provenance pills.
- Card content: verdict dot (section context) · address (street only, e.g. "Bonpland 2348") · "Palermo Hollywood" muted · price "$ 650.000 /mes" + "+ $ 180.000 expensas" muted · USD prices add "≈ $ 1.150.000 estimado" muted · metrics line · one evidence line · one "A confirmar" line when relevant · source "Zonaprop · LORIA Inmobiliaria" muted · one CTA "Ver en Zonaprop ↗" (managed listing: primary "Consultar" + link "Ver aviso"). Photo slot `.photo-slot` (neutral placeholder captioned "Foto del aviso"); the backend has no photos yet, so NEVER use stock, generated or remote images.
- Conversation: no "VOS/HAUSY" labels (alignment says who speaks); reply ≤60 words visible; "#N" references are buttons that highlight/scroll to the card.
- Composer: placeholder "Agregá algo, como con balcón"; button "Sumar" / "Detener"; no Enter hint on touch.
- Criteria chips (editable): "2 ambientes ×", "Palermo ×", "Luz natural ×"; merged contradictions; no "Alquiler".
- Loading = Pasos verificables, one indicator: "Entendí: 2 amb · Palermo · luz" → "34 avisos" → "5 no aceptan tu situación" → "Ordenando". Then text drains in by rAF (max(2, ceil(buffer/10)) chars/frame). Completion never re-animates (same DOM node).
- Landing: hero "Encontrá dónde podés alquilar" (no italic, no period); subtitle "Alquileres en CABA, primero los que aceptan tu garantía"; placeholder "2 ambientes en Palermo, luminoso, hasta $850.000"; button "Buscar"; example chips only when the input is focused and empty; no Enter hint; situation collapsed as one quiet line "Sumá tu garantía e ingresos · opcional".
- Situation interview (Entrevista breve): 4 steps, auto-advance, "2 de 4", back, buttons "Saltar" (stays undeclared) and "Listo".
  1. ¿Qué garantía tenés? Propietaria / Seguro de caución / Recibos de un garante / No tengo
  2. ¿Podés comprobar ingresos? Sí / No
  3. ¿Cuánto ganás por mes? Hasta $1M / $1M a $2M / $2M a $3M / Más de $3M / Prefiero no decir
  4. ¿Tenés mascotas? No / Perro / Gato / Otra
  Desktop: an anchored panel/popover from the situation line (origin-aware). Mobile: a bottom sheet. After saving, a compact summary "Caución · ingresos comprobables · perro · $2M a $3M · Editar". Persist in `localStorage` key `hausy.situation.v1` = `{ data, savedAt, skippedAt, version: 1 }`, expire after 90 days, remember "Saltar" for 30 days (don't auto-open again), and show "Borrar mis datos". Wrap storage access in try/catch.
- Inquiry: header "Consulta a Inmobiliaria Demo" + "Gorriti 4800"; fields Nombre, Email, WhatsApp; "Email o WhatsApp: con uno alcanza"; consent block "Lo que recibe Inmobiliaria Demo" with each requirement: requirement · "Declaraste: …" · outcome (Cumplís / Depende de tu monto exacto); footer "También van tu nombre, contacto y mensaje. Tu presupuesto y lo que viste, no." Success (mobile Próximos pasos): "Consulta enviada a Inmobiliaria Demo" · "Te responde a {email}" · "Seguir viendo"; card behind marked "Consultada hoy".

## The four directions (picker order and names)

1. **Silencio** (`data-direction="base"`). Axis: pure restraint. Boxed cards on surface, sans-led UI, serif only for display/page/title. Signature: none beyond the logo. Bright element: the evidence quote set well. Honest cost: least memorable.
2. **Clasificados** (`clasificados`). Axis: editorial. Product: renting in CABA with only the listings that accept you, with the quote that proves it. Character: exacto, sobrio, porteño. World: the Sunday classifieds page, paper and ink. Results are ROWS on hairline rules (no boxes, `--list-gap: 0`), serif addresses and prices at 24px, mono meta, square photo thumbnail at the row's left (≈96–120px desktop). Signature: a hand-drawn pencil ring (inline SVG path, stroke `--pencil`, 1.5px, slightly irregular) around the cited phrase of the #1 result only, drawn on with stroke-dashoffset 600ms once after results settle. Landing moment: the funnel as a column of classified ads with the non-qualifying ones struck through (thin line), 3 left unmarked; the pencil ring appears on one of them.
3. **Carpeta** (`carpeta`). Axis: the renter's dossier. Character: ordenado, reservado, tranquilizador. World: the manila folder with garantía, recibos and DNI you take to the agency. Neutral graphite surfaces, cards as clean sheets with 12px radius. Signature: a folder tab shape (manila `--manila`, only here) on "Tu situación" (the interview fills the folder; the summary is the folder label) and on "Lo que recibe Inmobiliaria Demo" in the inquiry (the folder's contents). Nowhere else.
4. **Ventana encendida** (`ventana`). Axis: photo-led warmth. Character: cálido, residencial, calmo. World: porteño facades, French balconies, afternoon light on cream walls. Cards lead with a large 16:10 photo slot, then minimal text; generous gaps. Signature: the logo's orange square = "acá podés alquilar": a 7px orange square next to the address only on cards in "Calificás" (and in the mobile sheet header next to the count). Landing moment: a flat inline-SVG facade (2–3 buildings, French balconies, ~12 windows) where 3 windows are lit in the accent orange and the rest are muted — the hero's bright element, placed in a split hero (text left, facade right; stacked on mobile).

All four: one accent, one easing (`--ease`), durations `--dur-press/pop/enter`, sheets with `--ease-drawer`, reduced motion = opacity only, hover behind `(hover:hover) and (pointer:fine)`, `:active` scale .97, visible focus ring, 44px targets on coarse pointers, ≥16px inputs, no horizontal scroll at 320, light and dark (`?theme=light`). Weights 400/500 (600 only for the rare emphasis). Sentence case. Spanish rioplatense with voseo. Run the unslop checklist on each variant before finishing, including the template check.

## Harness

- Pages go in `prototypes/` and link `../shared/directions.css`, `../../shared/picker.css`, `../../shared/data.js`, `../../shared/picker.js`. Each variant's `render()` returns its markup and `setup()` must set `document.documentElement.dataset.direction` to the variant's key (and restore nothing else). Use `Proto.start({ title, replay: true, position, variants })`. The picker caption's "← Informe" link points to `../index.html` = `round2/index.html`.
- Variant names in the picker: "Silencio", "Clasificados", "Carpeta", "Ventana".
- Build one shared render per screen and branch only where a direction truly differs (layout of card/row, signature, landing moment); token differences come from CSS.
