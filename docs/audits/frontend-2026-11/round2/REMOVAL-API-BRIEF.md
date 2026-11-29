# Brief: deterministic criterion removal (status: approved 2026-11-28)

## Problem

The chip × sends a natural-language follow-up. The planner (`internal/intake/jev.go`, an LLM) re-reads the whole conversation every turn and reads "Sacá X" as "the user does not want X" (an exclusion), and "Me da igual X" works only sometimes. Live, the criterion stayed applied; the UI falls back to "No pude sacarlo".

## Intended behavior

Removing a chip drops exactly that condition, on that turn and on every later turn, without asking a model to interpret it.

Example: the search shows chips "2 ambientes · Luz natural: alta · Palermo". Tapping × on "Luz natural: alta" sends `{"session_id":"browser-…","remove":[{"type":"natural_light","value":"high"}]}`. The backend drops that requirement from the stored plan, skips the planner and the clarifier, re-runs ranking and eligibility, and streams the usual `results` → `reply` → `done`. The reply is a fixed template: "Saqué «Luz natural: alta». Ahora son 14." On the next typed follow-up ("con balcón") the planner rebuilds the plan from the conversation as today, and a post-plan filter removes the withdrawn condition again, so it never comes back unless the user asks for it.

## Contract (public API change)

`POST /api/messages` (proxied by `frontend/app/api/agent/route.ts`) gains two optional fields, mutually exclusive with `message` and `answer`, both requiring `session_id`:

- `remove: [{ "type": string, "value": string }]` — requirements exactly as returned in `requirements`.
- `restore: [{ "type": string, "value": string }]` — undoes a removal (decision 3).

Errors: `400 invalid_request` when combined with `message`/`answer` or without `session_id`; `409 stale` when an item doesn't match the session's current requirements; the existing pending-clarification error when a clarification is open. Response and stream events are unchanged.

Deploy order: the backend must ship before the frontend, because `decodeJSON` rejects unknown fields (`internal/httpapi/auth.go:81`).

## Implementation outline

- `internal/httpapi/handler.go`: decode and validate the fields; route to a new `Agent.HandleRemoval` / restore path.
- `internal/buyer/agent.go`: extend the interface and the session with `withdrawn []Requirement`.
- `internal/buyer/requirements.go`: `withoutRequirement(search.Query, Requirement)` (and its inverse for restore), the exact inverse of `requirementsFromQuery` per branch. Removing a branch's last neighborhood drops that branch, never widens to all of CABA.
- `internal/buyer/pipeline.go`: reuse the existing `resumed` path (as the clarification "remove" action does) so the removal turn skips planner and clarifier; the caller performs the in-flight/pending check. Append a synthetic turn ("Quito la condición «X»") so the conversation stays readable. Apply `withdrawn` after `planner.Plan`, `resolve` and `preserveConfirmed` on every later turn, and delete matching confirmed clarification effects.
- Frontend: `removeCriterion` sends `remove: chip.requirements` (merged min/max chips carry both); "Deshacer" sends `restore`; delete the `indifference` helper and the exclusion check in the turn completion.

## Exclusions

No change to eligibility rules, ranking, the planner prompt, or the stream format. No persistence of sessions (they stay in memory). No criteria editing beyond remove/restore.

## Acceptance criteria

1. A removal turn makes no planner or clarifier call and returns results without the removed requirement.
2. The removed requirement does not reappear on later typed turns, even when the planner re-adds it, `resolve` re-derives it ("N habitaciones"), or a confirmed clarification effect would re-apply it.
3. Restore brings it back deterministically and clears it from `withdrawn`.
4. A `new_search` turn clears `withdrawn` (decision 1).
5. Stale, mixed and pending-clarification requests fail with the errors above.
6. The frontend chip removal works live with zero "No pude sacarlo" in normal use; the fallback stays for real errors.

## Verification

- Go, TDD: property test that for every requirement `r` produced by `requirementsFromQuery(q)`, `withoutRequirement(q, r)` removes exactly `r` (and restore is its inverse); buyer tests with `fakePlanner` re-adding the removed item on the next turn; handler tests for decode, routing, errors and the stream. Extend the `noQuestions`/`questionAgent` fakes.
- Frontend: update the chip tests to assert the `remove`/`restore` payloads; e2e with a mocked backend.
- Live: one search plus one removal and one follow-up against the local backend.
- `go test ./...`, `go vet`, frontend vitest/lint/tsc/build, `code-review`.

## Decisions (approved)

1. Does a `new_search` turn clear withdrawn criteria? Approved: yes.
2. Removal reply: fixed template (free, instant, can't contradict) or the writer model (a paid call, richer text)? Approved: template.
3. Undo: deterministic `restore` field, or keep sending a typed message? Approved: `restore`.
