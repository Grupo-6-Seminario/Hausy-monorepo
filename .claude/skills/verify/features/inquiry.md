# Consulta to an agency

**User sees:** a card for a listing an agency manages, unless the searcher does not qualify, has "Consultar". It opens a sheet titled "Consulta a <inmobiliaria>": the right edge on a wide screen, the bottom on a phone. The sheet has the fields Nombre, Email, WhatsApp and "Mensaje (opcional)". Under "Lo que recibe <inmobiliaria>" it lists each requirement with "Declaraste: …" or "No lo declaraste", and an outcome such as "Cumplís". "Enviar consulta" replaces the form with "Consulta enviada a <inmobiliaria>", and the card then reads "Consultada hoy". The realtor finds the inquiry under "Consultas" in `/inmobiliaria`, with the searcher's name, "Declaró: …", the message and a `mailto:` link.

**Source:**
- `frontend/app/components/inquiry-dialog.tsx`, `property-card.tsx`
- `frontend/lib/inquiry.ts`
- `frontend/app/components/agency-inquiries.tsx`
- `internal/httpapi/agency.go` (`/api/listings/{id}/inquiries`, `/preview`)
- `internal/agency`

**Drive:** sign in as the realtor and publish a palermo listing that accepts seguro de caución. In a second browser context, search 'Busco alquiler en Palermo y tengo seguro de caución', which the fake model plans with that guarantee. Then click "Consultar" on that card, fill Nombre and Email, and send. Reload the realtor's page and expect the inquiry under "Consultas".

**Automated:** `frontend/journeys/inquiry.journey.ts`, `frontend/e2e/inquiry.e2e.ts` and `frontend/app/components/inquiry-dialog.test.tsx`.
