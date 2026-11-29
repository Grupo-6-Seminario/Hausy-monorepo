# Qualification and eligibility

**User sees:**
- The Entrevista breve: a dialog that asks one question per step ("1 de 4"): "¿Qué garantía tenés?", "¿Podés comprobar ingresos?", "¿Cuánto ganás por mes?" and "¿Tenés mascotas?". Each answer moves on by itself; "Listo" ends early, and "Saltar" closes it. It opens by itself after a page's first results, unless something is declared or an earlier "Saltar" is remembered. The landing and the results open it with "Sumá tu garantía e ingresos".
- The answers as one line, such as "Garantía propietaria · ingresos comprobables · sin mascotas · Más de $3M", followed by "Editar".
- Results grouped under "Calificás · N", "Con condiciones · N" and "A confirmar · N", each with an info button that explains it. A qualifying card shows a dot named "Calificás" and "Cumplís lo que pide: …". A conditional card reads "Depende de la inmobiliaria" (or "Depende de tus ingresos"). An unknown card reads "A confirmar: …".
- The relaxation line "Si conseguís seguro de caución, vuelven N propiedades.". With no shown results: "Ninguna coincide con tu situación". A button, "Ver las N propiedades que no aceptan tu situación", opens cards marked "No calificás".
- The answers stay on the device (`localStorage` key `hausy.situation.v1`). For a signed-in searcher they are also saved to the account and come back on another browser after signing in.

**Source:**
- `frontend/app/components/situation-interview.tsx`, `frontend/lib/situation-storage.ts`
- `frontend/app/components/property-list.tsx`, `property-card.tsx`
- `internal/eligibility` (`Assess`, `Relaxations`)
- `internal/buyer/pipeline.go`
- `internal/httpapi/handler.go` (`/api/me/qualification`, `/api/eligibility/facts`)
- The evaluator's promises are checked formally by the `eligibility-verdicts` skill.

**Drive:** `scripts/journey.mjs` covers this feature end to end. For "A confirmar", skip the interview and search Palermo.

**Automated:** `frontend/journeys/searcher.journey.ts` (second journey), `frontend/e2e/situation.e2e.ts` (the interview and "Saltar") and `frontend/e2e/search.e2e.ts` (eligibility sections, empty result, refused listings).
