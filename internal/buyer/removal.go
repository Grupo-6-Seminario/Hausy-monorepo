package buyer

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/clarification"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/eligibility"
)

var (
	ErrStaleRequirement = errors.New("requirement is not in the search")
	ErrLastNeighborhood = errors.New("removal would leave the search without a neighborhood")
)

// requirementEdit is a removal or restore resuming the pipeline: it answers
// with a fixed reply and, once the search ran, leaves the session with these.
type requirementEdit struct {
	restore   bool
	withdrawn []withdrawal
	confirmed []clarification.Effect
}

// HandleRemoval takes requirements off the session's search, or with restore
// puts withdrawn ones back, and searches again. Each item must be one the
// search shows (or, to restore, one it withdrew). No model reads it: the
// planner, the clarifier and the writer are skipped.
func (a *DefaultAgent) HandleRemoval(ctx context.Context, sessionID string, items []Requirement, restore bool, declared eligibility.Qualification, events Events) (*TurnResponse, error) {
	catalog, err := a.pipeline.inventory.Facts(ctx)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	sess := a.sessions[sessionID]
	if sess == nil {
		a.mu.Unlock()
		return nil, ErrStaleRequirement
	}
	if sess.pending != nil || sess.inFlight {
		a.mu.Unlock()
		return nil, ErrPendingClarification
	}
	edit, plan, labels := &requirementEdit{restore: restore, withdrawn: slices.Clone(sess.withdrawn), confirmed: slices.Clone(sess.confirmed)}, sess.plan, make([]string, len(items))
	for i, r := range items {
		labels[i] = r.Type + ": " + r.Value
		if restore {
			j := slices.IndexFunc(edit.withdrawn, func(w withdrawal) bool { return w.Requirement == r })
			if j < 0 {
				a.mu.Unlock()
				return nil, ErrStaleRequirement
			}
			plan = restoreRequirement(plan, edit.withdrawn[j])
			edit.confirmed = append(edit.confirmed, edit.withdrawn[j].effects...)
			edit.withdrawn = slices.Delete(edit.withdrawn, j, j+1)
			continue
		}
		if !carries(plan, r) {
			a.mu.Unlock()
			return nil, ErrStaleRequirement
		}
		next, w := withdraw(plan, r)
		if len(next.Branches) == 0 {
			a.mu.Unlock()
			return nil, ErrLastNeighborhood
		}
		// A confirmed answer that would put it back leaves with it.
		edit.confirmed = slices.DeleteFunc(edit.confirmed, func(e clarification.Effect) bool {
			applied, err := clarification.Apply(next, []clarification.Effect{e}, catalog)
			back := err == nil && carries(applied, r)
			if back {
				w.effects = append(w.effects, e)
			}
			return back
		})
		plan = next
		edit.withdrawn = append(edit.withdrawn, w)
	}
	// The conversation keeps the edit, so a later plan reads it in order.
	message := "Quito la condición «" + strings.Join(labels, ", ") + "» de mi búsqueda."
	if restore {
		message = "Vuelvo a sumar la condición «" + strings.Join(labels, ", ") + "» a mi búsqueda."
	}
	resumed := &pendingClarification{turns: append(slices.Clone(sess.turns), message), plan: plan, edit: edit}
	sess.inFlight = true
	a.mu.Unlock()
	return a.handlePipeline(ctx, sessionID, message, declared, events, resumed)
}

// editReply is the fixed reply to a removal or restore. It counts the listings
// shown, like the results header, and names the larger match total only when
// the list is cut.
func editReply(restore bool, shown int, branches []BranchReport) string {
	done := "Saqué esa condición."
	if restore {
		done = "Volví a sumar esa condición."
	}
	total := 0
	for _, b := range branches {
		total += b.Matches + b.Unconfirmed
	}
	switch {
	case shown == 0:
		return done + " Ahora no hay avisos con lo que pediste."
	case total > shown:
		return fmt.Sprintf("%s Coinciden %d avisos; te muestro los %d más relevantes.", done, total, shown)
	case shown == 1:
		return done + " Ahora es 1."
	}
	return fmt.Sprintf("%s Ahora son %d.", done, shown)
}
