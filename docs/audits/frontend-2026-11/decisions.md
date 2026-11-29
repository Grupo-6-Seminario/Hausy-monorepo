# Round 1 decisions (2026-11-28)

Chosen interaction patterns from the round-1 prototypes. Round 2 restyles these, it does not reopen them.

| View | Choice | Notes |
| --- | --- | --- |
| Waiting and streaming reply | Pasos verificables | Real-number progress steps, rAF text drain, one loading indicator, no re-animation on completion |
| Result card | Keep the current card | Optimize how it displays (density, CTA, missing data, ARS equivalence) and add property photos |
| Landing → results | Split | Left panel slides 24px in 280ms, results fade 200ms after 120ms, no text morph |
| Mobile workspace | Hoja de conversación | Results are the page; conversation in a draggable bottom sheet with snap points |
| Tu situación | Entrevista breve | One question per step, auto-advance; on mobile it opens as a bottom sheet |
| Refinement | Criterios editables | Chips with ×, removing one re-searches, contradictions merged |
| Inquiry | Sheet lateral (desktop), Próximos pasos (mobile) | Mobile success state carries response expectation and "Seguir viendo" |

## Open constraints

- Photos: the backend stores no listing images today (no field, table, or ingestion). Showing photos needs a data and schema change, plus a rights check for portal images. Prototypes use neutral photo slots, never stock or generated photos.
- Situation persistence for anonymous users: today it lives only in React state and travels in the search POST body. Proposal: `localStorage` on the device with a versioned key, an expiry, a remembered skip, and a visible "Borrar mis datos". No cookies, because the server never needs it before the client sends a search.

# Round 2 decisions (2026-11-28)

| Scope | Choice |
| --- | --- |
| Landing | Unchanged. No visual or layout change |
| Desktop workspace (results, conversation, inquiry) | Ventana direction |
| Mobile workspace | Ventana direction |

Implementation brief: `round2/IMPLEMENTATION-BRIEF.md` (approved with interview option A and chip-removal option A; implemented, uncommitted). Chip removal via "Sacá"/"Me da igual" is not reliably honored by the planner; the UI falls back to "No pude sacarlo". Needs a follow-up decision.

# Criterion removal API (2026-11-28)

Approved `round2/REMOVAL-API-BRIEF.md`: `remove`/`restore` fields on `POST /api/messages`, planner skipped on removal turns, withdrawn criteria filtered after planning on later turns, cleared by a `new_search` turn, fixed template reply.
