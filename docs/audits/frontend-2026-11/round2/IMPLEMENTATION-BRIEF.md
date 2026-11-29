# Implementation brief: Ventana workspace (status: implemented 2026-11-28, uncommitted; criterion 6 open)

## Intended behavior

The results workspace (desktop and mobile) and the inquiry adopt the Ventana direction and the round-1 interaction choices. The landing stays as it is today.

Example: a renter searches "2 ambientes en Palermo con luz" from the unchanged landing. The landing gives way to the workspace with the Split transition. The left column shows one progress line at a time, from real data: "Buscando en avisos de CABA" → "Entendí: 2 amb · Palermo · luz" → "10 avisos · 5 no aceptan tu situación". The reply then drains in smoothly and does not flash when it finishes. On the right, the header reads "10 departamentos" with a quiet situation line and sections "Calificás · 3", "Con condiciones · 3", "A confirmar · 4". Cards follow Ventana: street in serif, the orange square only on cards the renter qualifies for, a metrics line, one evidence line, one "A confirmar" line, and one CTA. Removing the "Luz natural ×" chip re-runs the search, and the list dims while it updates. "Consultar" on a managed listing opens a right sheet on desktop and a full sheet with next steps on mobile. On mobile, results are the page and the conversation lives in a draggable bottom sheet.

## Exclusions and constraints

- **Landing:** no visual or layout change, verified by comparing screenshots. Only its exit transition changes (Split), plus the bug fix that makes its situation panel show what is applied.
- **Out of scope:** agency dashboard, auth, footer, and the landing sections.
- **Unchanged semantics:** eligibility rules, verdict assignment, hard search conditions and the backend contract, unless a decision below says otherwise. Published facts and inferences stay distinguishable (as text, not pills). Contact and consent stay as they are, and navigation keeps working when contact-intent recording fails.
- **Photos:** no photos, stock images or placeholders in production. Each card renders without a photo until real photos exist (decision 1).
- **No new dependencies:** the bottom sheet is built with Pointer Events, not Vaul.
- **Reply length:** cutting the agent's reply in the writer prompt is backend work and out of scope. The UI shows ≤60 words with "Leer completo".

## Acceptance criteria

1. **Tokens and primitives.** The Ventana token system applies under `[data-view='workspace']` and in the inquiry dialog. In those areas: one accent, ink as the action color, green only for "fits", no glows or radial layers, no uppercase tracked labels, no text under 12px.
2. **Results header.** "10 departamentos" plus a one-line situation summary with "Editar". The provenance legend, helper sentences and "Selección actual" are removed.
3. **Sections and verdicts.** Sections show the verdict with a count and an info popover with its meaning. Verdicts are a dot plus a word, with no filled badges. "Destacada por Hausy" is removed.
4. **Card.**
   - Street in serif, barrio muted, price plus expenses, and the metrics as one line.
   - Evidence: the ad's words in « » with the source. Inferred values say "inferida de «…»". Missing data shows as "A confirmar: …".
   - One CTA: "Ver en Zonaprop ↗"; managed listings get "Consultar" plus "Ver aviso".
   - Rank as a muted numeral, and the orange square only on "Calificás" cards.
   - Card height drops at least 30% against today's 430px at 1440.
5. **Conversation.**
   - Progress lines built only from real stream data. One loading indicator at a time.
   - The reply drains in per animation frame and never re-animates on completion (the same DOM node is kept).
   - No "Vos/Hausy" labels. "#N" are buttons that highlight and scroll to the card. Long replies collapse to "Leer completo".
6. **Editable criteria.** Chips have ×; removing one re-runs the search (decision 3). Contradictory chips merge ("Hasta 2" + "Desde 2" → "2 ambientes"). The previous list stays usable, dimmed and `aria-busy`, during the follow-up.
7. **Motion.**
   - Split transition into the workspace (left panel 280ms, results 200ms after 120ms).
   - Card entrance 280ms: the first 3 staggered, the rest fade.
   - The follow-up morph is replaced by a fade under 220ms.
   - Hover is gated behind `(hover:hover)`, presses animate, and reduced motion keeps only opacity.
8. **Situation.**
   - Saved in `localStorage` under `hausy.situation.v1`: expires after 90 days, a skip is remembered for 30, and "Borrar mis datos" is available.
   - What is shown always matches what is applied, on the landing too.
   - The Entrevista breve opens per decision 2: an anchored panel on desktop, a bottom sheet on mobile.
9. **Mobile.**
   - The header fits at 320px: logo, a count button and one menu.
   - The conversation sheet has peek, half and full snaps. It follows the pointer 1:1, flicks above 0.11 px/ms, rubber-bands at the edges, can be interrupted, and also works from the keyboard.
   - The composer input is 16px with safe-area padding. No horizontal scroll at 320.
10. **Inquiry.**
    - Desktop: right sheet. Mobile: full sheet with a next-steps success.
    - Opened with `showModal`, focus returns on close, and the exit is faster than the entrance.
    - Inputs are 16px, and the form says "Email o WhatsApp: con uno alcanza".
    - The success message is a block element (fixes the P0), and the card is marked "Consultada hoy".
11. **Bug fixes along the way.** Network errors get Spanish copy plus "Reintentar". The clarification no longer shows an empty bubble. `---` renders as `<hr>`. The editor dialog's inputs are out of scope (agency).

## Stopping condition

All 11 criteria have evidence:
- Screenshots at 1440, 390 and 320 in both themes.
- The landing screenshot is pixel-equal before and after, apart from dynamic content.
- Unit, component and e2e suites are green, and a live backend run has been checked.
- `code-review` shows no in-scope defects.

Changes stay local and uncommitted until you invoke `ship`.

## Affected modules

- **Workspace and conversation:** `frontend/app/components/search-experience.tsx`, `agent-reply.tsx`, `property-list.tsx`, `property-card.tsx`, `qualification-panel.tsx` (persistence plus the summary fix), `inquiry-dialog.tsx`.
- **Styles and tokens:** `frontend/app/globals.css` (workspace-scoped tokens, motion, removal of glows and eyebrows in the workspace), `frontend/app/design-tokens.test.ts` / `design-tokens.json`.
- **Libraries:** `frontend/lib/listing-labels.ts` (merged min/max criteria). New small modules: situation storage, reply drain, and the bottom-sheet gesture.
- **Tests:** existing component tests and `frontend/e2e/search.e2e.ts`, `theme.e2e.ts`, `brand.e2e.ts`.

## Verification

- **TDD at the component boundary** for:
  - storage expiry and skip;
  - drain without remount;
  - chip removal triggering a re-search;
  - section counts;
  - provenance text;
  - a single CTA;
  - inquiry success and focus return.
- **Playwright** at 1440 and 390, plus a focused 320 check. A landing screenshot is taken before the first change and compared at the end.
- **Live run** against the local backend, plus a reduced-motion check and both themes.
- **Real-device check of the sheet gesture**, which I cannot do; it goes in the report as pending.
- **Phases,** each closed by a check: 1 tokens, 2 card and sections, 3 conversation and streaming, 4 criteria, 5 motion and Split, 6 situation and interview, 7 mobile sheet, 8 inquiry.

## Decisions needed

1. **Photos:** decided. Frontend now without photos; photos are a separate backend feature (schema, ingestion, rights check).
2. **Entrevista breve placement with the landing frozen:**
   - Recommended: it opens in the workspace after the first search without a declared situation. The landing panel stays as it is, but reads the saved situation.
   - Alternative: replace the landing panel, which changes the landing.
3. **Removing a criterion:**
   - Recommended: send it as a follow-up through the existing conversational endpoint ("Sacá «Luz natural alta»"), so the contract doesn't change.
   - Alternative: a structured endpoint, which is a public API change.
4. **ARS equivalence for USD prices:** decided. Not built; USD prices show as published.
