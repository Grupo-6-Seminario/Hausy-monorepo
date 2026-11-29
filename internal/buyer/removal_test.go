package buyer_test

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/buyer"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/clarification"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/eligibility"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/intake"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/search"
)

var light = buyer.Requirement{Type: "natural_light", Value: "high"}

// countingClarifier asks nothing and counts how often it was consulted.
type countingClarifier struct{ calls int }

func (c *countingClarifier) Propose(context.Context, []string, intake.Plan, string, eligibility.Qualification, eligibility.Catalog) ([]clarification.Question, error) {
	c.calls++
	return nil, nil
}

func brightPlan(intent string) intake.Plan {
	plan := palermoPlan("relevance")
	plan.Intent = intent
	plan.Branches[0].RequiredAttributes = []search.AttributeFilter{{Type: "natural_light", Value: "high"}}
	return plan
}

func remove(t *testing.T, agent *buyer.DefaultAgent, restore bool, items ...buyer.Requirement) *buyer.TurnResponse {
	t.Helper()
	resp, err := agent.HandleRemoval(context.Background(), "s", items, restore, nil, buyer.Events{})
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestRemovalSearchesAgainWithoutPlannerClarifierOrWriter(t *testing.T) {
	planner := &fakePlanner{plans: []intake.Plan{brightPlan("new_search")}}
	clarifier := &countingClarifier{}
	writer := &fakeWriter{}
	agent := buyer.NewAgent(planner, fourStates(), writer, buyer.WithClarifier(clarifier))
	turn(t, agent, "Palermo luminoso", nil)

	var streamed []string
	var results *buyer.TurnResponse
	resp, err := agent.HandleRemoval(context.Background(), "s", []buyer.Requirement{light}, false, nil, buyer.Events{
		Results: func(r buyer.TurnResponse) { results = &r },
		Reply:   func(delta string) { streamed = append(streamed, delta) },
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(planner.turns) != 1 || clarifier.calls != 1 || len(writer.packets) != 1 {
		t.Fatalf("a removal must not call the planner (%d), clarifier (%d) or writer (%d) again", len(planner.turns), clarifier.calls, len(writer.packets))
	}
	if slices.Contains(resp.Requirements, light) || len(resp.Listings) != 4 {
		t.Fatalf("the search must run without the removed requirement: %+v", resp)
	}
	if resp.Reply != "Saqué esa condición. Ahora son 4." || !slices.Equal(streamed, []string{resp.Reply}) || results == nil {
		t.Fatalf("want the fixed reply, streamed after the results: %q %q %v", resp.Reply, streamed, results)
	}
}

// The planner re-reads the whole conversation and puts the condition back,
// or turns the removal notice into its exclusion; neither survives.
func TestRemovedRequirementStaysOffLaterTurns(t *testing.T) {
	excluded := brightPlan("refine")
	excluded.Branches[0].RequiredAttributes = nil
	excluded.Branches[0].ExcludedAttributes = []search.AttributeFilter{{Type: "natural_light", Value: "high"}}
	planner := &fakePlanner{plans: []intake.Plan{brightPlan("new_search"), brightPlan("refine"), excluded}}
	agent := buyer.NewAgent(planner, fourStates(), &fakeWriter{})
	turn(t, agent, "Palermo luminoso", nil)
	remove(t, agent, false, light)

	for _, message := range []string{"con balcón", "y que sea lindo"} {
		resp := turn(t, agent, message, nil)
		for _, r := range resp.Requirements {
			if strings.HasSuffix(r.Type, "natural_light") {
				t.Fatalf("%q: the removed requirement came back as %v", message, r)
			}
		}
	}
	if got := planner.turns[1]; len(got) != 3 || got[1] != "Quito la condición «natural_light: high» de mi búsqueda." {
		t.Fatalf("the planner must read the removal in the conversation: %q", got)
	}
}

// "2 habitaciones" is re-derived as dormitorios on every turn, after the model.
func TestRemovedRequirementStaysOffWhenThePlannerRederivesIt(t *testing.T) {
	agent := buyer.NewAgent(intake.Planner{Primary: fixedSource{refined(palermoPlan("relevance"))}}, roomInventory{}, &fakeWriter{})
	first := turn(t, agent, "Busco 2 habitaciones en Palermo", nil)
	bedrooms := buyer.Requirement{Type: "min_bedrooms", Value: "2"}
	if !slices.Contains(first.Requirements, bedrooms) {
		t.Fatalf("the planner should derive dormitorios: %v", first.Requirements)
	}
	remove(t, agent, false, bedrooms)
	if later := turn(t, agent, "con balcón", nil); slices.Contains(later.Requirements, bedrooms) {
		t.Fatalf("the re-derived requirement came back: %v", later.Requirements)
	}
}

// A confirmed clarification is re-applied on every turn; removing what it
// set removes the answer too.
func TestRemovedRequirementStaysOffWhenAClarificationConfirmedIt(t *testing.T) {
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance"), refined(palermoPlan("relevance"))}}, roomInventory{}, &fakeWriter{}, buyer.WithClarifier(roomClarifier{}))
	first, err := agent.HandleMessage(context.Background(), "s", "Busco dos habitaciones en Palermo", nil, buyer.Events{})
	if err != nil || first.Clarification == nil {
		t.Fatalf("want the room question: %+v %v", first, err)
	}
	_, err = agent.HandleClarification(context.Background(), "s", buyer.ClarificationAnswer{QuestionID: first.Clarification.ID, Selected: []string{"dormitorios"}}, nil, buyer.Events{})
	if err != nil {
		t.Fatal(err)
	}
	bedrooms := buyer.Requirement{Type: "min_bedrooms", Value: "2"}
	remove(t, agent, false, bedrooms)
	if later := turn(t, agent, "con balcón", nil); slices.Contains(later.Requirements, bedrooms) {
		t.Fatalf("the confirmed answer put it back: %v", later.Requirements)
	}
	if restored := remove(t, agent, true, bedrooms); !slices.Contains(restored.Requirements, bedrooms) {
		t.Fatalf("restore must bring it back: %v", restored.Requirements)
	}
	if later := turn(t, agent, "y con cochera", nil); !slices.Contains(later.Requirements, bedrooms) {
		t.Fatalf("a restore brings the confirmed answer back too: %v", later.Requirements)
	}
}

func TestRestoreBringsTheRequirementBackAfterLaterTurns(t *testing.T) {
	dark := palermoPlan("relevance")
	dark.Intent = "refine"
	planner := &fakePlanner{plans: []intake.Plan{brightPlan("new_search"), dark, brightPlan("refine")}}
	agent := buyer.NewAgent(planner, fourStates(), &fakeWriter{})
	turn(t, agent, "Palermo luminoso", nil)
	remove(t, agent, false, light)
	turn(t, agent, "con balcón", nil)

	restored := remove(t, agent, true, light)
	if !slices.Contains(restored.Requirements, light) || restored.Reply != "Volví a sumar esa condición. Ahora son 4." {
		t.Fatalf("restore must bring it back with the fixed reply: %+v", restored)
	}
	if later := turn(t, agent, "y que sea lindo", nil); !slices.Contains(later.Requirements, light) {
		t.Fatalf("a restored requirement is no longer withdrawn: %v", later.Requirements)
	}
	if _, err := agent.HandleRemoval(context.Background(), "s", []buyer.Requirement{light}, true, nil, buyer.Events{}); !errors.Is(err, buyer.ErrStaleRequirement) {
		t.Fatalf("restoring twice is stale, got %v", err)
	}
}

func TestNewSearchClearsWithdrawnRequirements(t *testing.T) {
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{brightPlan("new_search"), brightPlan("new_search")}}, fourStates(), &fakeWriter{})
	turn(t, agent, "Palermo luminoso", nil)
	remove(t, agent, false, light)
	if fresh := turn(t, agent, "Mejor otra búsqueda: Palermo luminoso", nil); !slices.Contains(fresh.Requirements, light) {
		t.Fatalf("a new search starts without withdrawn requirements: %v", fresh.Requirements)
	}
}

// Removing one neighborhood drops the branch that had only it, never widening
// that branch to all of CABA; the last neighborhood cannot go.
func TestRemovingANeighborhoodDropsItsBranchButNeverTheLast(t *testing.T) {
	plan := palermoPlan("relevance")
	plan.Branches = append(plan.Branches, search.Query{Neighborhoods: []string{"belgrano"}, Operation: "alquiler"})
	inventory := stock{byHood: map[string][]eligibility.Candidate{
		"palermo":  {candidate("p", "palermo", 500000, nil)},
		"belgrano": {candidate("b", "belgrano", 600000, nil)},
	}}
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{plan}}, inventory, &fakeWriter{})
	turn(t, agent, "Palermo o Belgrano", nil)
	palermo := buyer.Requirement{Type: "neighborhood", Value: "palermo"}
	belgrano := buyer.Requirement{Type: "neighborhood", Value: "belgrano"}

	if resp := remove(t, agent, false, palermo); !slices.Equal(urls(resp), []string{"b"}) {
		t.Fatalf("want only Belgrano, got %v", urls(resp))
	}
	if _, err := agent.HandleRemoval(context.Background(), "s", []buyer.Requirement{belgrano}, false, nil, buyer.Events{}); !errors.Is(err, buyer.ErrLastNeighborhood) {
		t.Fatalf("removing the last neighborhood must fail, got %v", err)
	}
	if resp := remove(t, agent, true, palermo); !slices.Equal(urls(resp), []string{"b", "p"}) {
		t.Fatalf("restore brings the Palermo branch back, got %v", urls(resp))
	}
}

func TestRemovalRefusesStaleOrPendingRequests(t *testing.T) {
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, roomInventory{}, &fakeWriter{}, buyer.WithClarifier(roomClarifier{}))
	ctx := context.Background()
	if _, err := agent.HandleRemoval(ctx, "s", []buyer.Requirement{light}, false, nil, buyer.Events{}); !errors.Is(err, buyer.ErrStaleRequirement) {
		t.Fatalf("no search yet is stale, got %v", err)
	}
	if _, err := agent.HandleMessage(ctx, "s", "Busco dos habitaciones en Palermo", nil, buyer.Events{}); err != nil {
		t.Fatal(err)
	}
	palermo := buyer.Requirement{Type: "neighborhood", Value: "palermo"}
	if _, err := agent.HandleRemoval(ctx, "s", []buyer.Requirement{palermo}, false, nil, buyer.Events{}); !errors.Is(err, buyer.ErrPendingClarification) {
		t.Fatalf("an open question blocks removals, got %v", err)
	}
	if _, err := agent.HandleRemoval(ctx, "other", []buyer.Requirement{light}, true, nil, buyer.Events{}); !errors.Is(err, buyer.ErrStaleRequirement) {
		t.Fatalf("restoring what was never removed is stale, got %v", err)
	}
}

// Every requirement the interface shows can be removed alone and restored,
// leaving exactly the others: removal is the inverse of how requirements are
// read off the query.
func TestEveryRequirementRemovesAndRestoresExactly(t *testing.T) {
	two, three, one, ten := 2, 3, 1, 10
	minPrice, maxPrice, expenses, area := 400000.0, 900000.5, 80000.0, 45.5
	full := intake.Plan{Intent: "new_search", Sort: "relevance", Branches: []search.Query{{
		Neighborhoods: []string{"palermo", "belgrano"}, Operation: "alquiler", Currency: "ARS",
		MinPrice: &minPrice, MaxPrice: &maxPrice, MaxExpensesARS: &expenses,
		MinRooms: &two, MaxRooms: &three, MinBedrooms: &one, MinBathrooms: &one, MinParkingSpaces: &one,
		MaxAgeYears: &ten, MinTotalAreaM2: &area,
		RequiredAttributes:  []search.AttributeFilter{{Type: "natural_light", Value: "high"}, {Type: "amenity", Value: "pileta"}},
		PreferredAttributes: []search.AttributeFilter{{Type: "balcony", Value: "yes"}},
		ExcludedAttributes:  []search.AttributeFilter{{Type: "noise_level", Value: "high"}},
	}}}
	inventory := stock{byHood: map[string][]eligibility.Candidate{"palermo": {candidate("p", "palermo", 500000, nil)}, "belgrano": {candidate("b", "belgrano", 600000, nil)}}}
	all := turn(t, buyer.NewAgent(&fakePlanner{plans: []intake.Plan{full}}, inventory, &fakeWriter{}), "todo", nil).Requirements
	if len(all) != 17 {
		t.Fatalf("the fixture should show every kind of requirement, got %v", all)
	}
	for _, r := range all {
		agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{full}}, inventory, &fakeWriter{})
		turn(t, agent, "todo", nil)
		removed := remove(t, agent, false, r).Requirements
		if want := slices.DeleteFunc(slices.Clone(all), func(x buyer.Requirement) bool { return x == r }); !slices.Equal(removed, want) {
			t.Fatalf("removing %v:\n got %v\nwant %v", r, removed, want)
		}
		if restored := remove(t, agent, true, r).Requirements; !slices.Equal(restored, all) {
			t.Fatalf("restoring %v:\n got %v\nwant %v", r, restored, all)
		}
	}
}

func refined(plan intake.Plan) intake.Plan {
	plan.Intent = "refine"
	return plan
}

type fixedSource struct{ plan intake.Plan }

func (f fixedSource) Plan(context.Context, []string, eligibility.Catalog) (intake.Plan, error) {
	plan := f.plan
	plan.Branches = slices.Clone(plan.Branches)
	return plan, nil
}
