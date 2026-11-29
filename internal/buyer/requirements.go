package buyer

import (
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/clarification"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/intake"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/listing"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/search"
)

// requirementsFromQuery renders the search that ran as the requirements the
// interface shows.
//
// Reading them off the real query rather than asking the model to restate them
// costs no extra call and cannot drift: what the user sees listed is what was
// actually asked of the database.
func requirementsFromQuery(query search.Query) []Requirement {
	requirements := make([]Requirement, 0, 8)
	add := func(kind, value string) {
		if value != "" {
			requirements = append(requirements, Requirement{Type: kind, Value: value})
		}
	}

	for _, neighborhood := range query.Neighborhoods {
		add("neighborhood", neighborhood)
	}
	add("operation", query.Operation)
	if query.MinPrice != nil {
		add("min_price", formatAmount(*query.MinPrice)+" "+query.Currency)
	}
	if query.MaxPrice != nil {
		add("max_price", formatAmount(*query.MaxPrice)+" "+query.Currency)
	}
	if query.MaxExpensesARS != nil {
		add("max_expenses", formatAmount(*query.MaxExpensesARS)+" ARS")
	}
	for kind, value := range map[string]*int{
		"min_rooms": query.MinRooms, "max_rooms": query.MaxRooms,
		"min_bedrooms": query.MinBedrooms, "min_bathrooms": query.MinBathrooms,
		"min_parking_spaces": query.MinParkingSpaces, "max_age_years": query.MaxAgeYears,
	} {
		if value != nil {
			add(kind, strconv.Itoa(*value))
		}
	}
	if query.MinTotalAreaM2 != nil {
		add("min_total_area_m2", formatAmount(*query.MinTotalAreaM2))
	}
	for _, filter := range query.RequiredAttributes {
		add(filter.Type, filter.Value)
	}
	for _, filter := range query.PreferredAttributes {
		add("prefiere_"+filter.Type, filter.Value)
	}
	for _, filter := range query.ExcludedAttributes {
		add("excluye_"+filter.Type, filter.Value)
	}

	// Map iteration above is unordered; a list that reshuffles between turns
	// looks to the user like the agent changed its mind.
	sortRequirements(requirements)
	return requirements
}

func formatAmount(value float64) string {
	return strings.TrimSuffix(strings.TrimRight(strconv.FormatFloat(value, 'f', 2, 64), "0"), ".")
}

func sortRequirements(requirements []Requirement) {
	sort.SliceStable(requirements, func(i, j int) bool {
		if requirements[i].Type != requirements[j].Type {
			return requirements[i].Type < requirements[j].Type
		}
		return requirements[i].Value < requirements[j].Value
	})
}

// withoutRequirement drops r from q: the inverse of requirementsFromQuery for
// one requirement.
func withoutRequirement(q search.Query, r Requirement) search.Query {
	switch r.Type {
	case "neighborhood":
		q.Neighborhoods = slices.DeleteFunc(slices.Clone(q.Neighborhoods), func(n string) bool { return n == r.Value })
	case "operation":
		q.Operation = ""
	case "min_price":
		q.MinPrice = nil
	case "max_price":
		q.MaxPrice = nil
	case "max_expenses":
		q.MaxExpensesARS = nil
	case "min_total_area_m2":
		q.MinTotalAreaM2 = nil
	default:
		if count := countField(&q, r.Type); count != nil {
			*count = nil
			break
		}
		filters, f := attributeField(&q, r)
		*filters = slices.DeleteFunc(slices.Clone(*filters), func(x search.AttributeFilter) bool { return x == f })
	}
	return q
}

// withRequirement puts r back into q, read as requirementsFromQuery wrote it.
// r always comes from that rendering, so its value parses.
func withRequirement(q search.Query, r Requirement) search.Query {
	if slices.Contains(requirementsFromQuery(q), r) {
		return q
	}
	amount, currency, _ := strings.Cut(r.Value, " ")
	number, _ := strconv.ParseFloat(amount, 64)
	switch r.Type {
	case "neighborhood":
		q.Neighborhoods = append(slices.Clone(q.Neighborhoods), r.Value)
	case "operation":
		q.Operation = r.Value
	case "min_price":
		q.MinPrice, q.Currency = &number, currency
	case "max_price":
		q.MaxPrice, q.Currency = &number, currency
	case "max_expenses":
		q.MaxExpensesARS = &number
	case "min_total_area_m2":
		q.MinTotalAreaM2 = &number
	default:
		if count := countField(&q, r.Type); count != nil {
			n := int(number)
			*count = &n
			break
		}
		filters, f := attributeField(&q, r)
		*filters = append(slices.Clone(*filters), f)
	}
	return q
}

func countField(q *search.Query, kind string) **int {
	return map[string]**int{
		"min_rooms": &q.MinRooms, "max_rooms": &q.MaxRooms,
		"min_bedrooms": &q.MinBedrooms, "min_bathrooms": &q.MinBathrooms,
		"min_parking_spaces": &q.MinParkingSpaces, "max_age_years": &q.MaxAgeYears,
	}[kind]
}

// attributeField is the filter list an attribute requirement lives in, by its
// prefix, and the filter itself.
func attributeField(q *search.Query, r Requirement) (*[]search.AttributeFilter, search.AttributeFilter) {
	if kind, ok := strings.CutPrefix(r.Type, "prefiere_"); ok {
		return &q.PreferredAttributes, search.AttributeFilter{Type: kind, Value: r.Value}
	}
	if kind, ok := strings.CutPrefix(r.Type, "excluye_"); ok {
		return &q.ExcludedAttributes, search.AttributeFilter{Type: kind, Value: r.Value}
	}
	return &q.RequiredAttributes, search.AttributeFilter{Type: r.Type, Value: r.Value}
}

// withdrawal is a requirement the searcher took off the search. It stays off
// every later turn until it is restored or a new search starts.
type withdrawal struct {
	Requirement
	// keys name the branches it left by their remaining neighborhoods, and
	// dropped holds the branches that left with their last neighborhood, so a
	// restore puts it back where it was.
	keys    []string
	dropped []search.Query
	// effects are the confirmed clarification answers that would re-apply it.
	effects []clarification.Effect
}

func carries(plan intake.Plan, r Requirement) bool {
	return slices.ContainsFunc(plan.Branches, func(b search.Query) bool { return slices.Contains(requirementsFromQuery(b), r) })
}

func branchKey(q search.Query) string { return strings.Join(q.Neighborhoods, ",") }

// withdraw takes r off every branch that carries it. A branch that loses its
// last neighborhood is dropped rather than widened to all of CABA, so the
// result may have no branch left.
func withdraw(plan intake.Plan, r Requirement) (intake.Plan, withdrawal) {
	w := withdrawal{Requirement: r}
	var kept []search.Query
	for _, b := range plan.Branches {
		if !slices.Contains(requirementsFromQuery(b), r) {
			kept = append(kept, b)
			continue
		}
		after := withoutRequirement(b, r)
		if r.Type == "neighborhood" && len(after.Neighborhoods) == 0 {
			w.dropped = append(w.dropped, b)
			continue
		}
		w.keys = append(w.keys, branchKey(after))
		kept = append(kept, after)
	}
	plan.Branches = kept
	return plan, w
}

// restoreRequirement undoes w: back into the branches it left, or into every branch
// when the plan has been rebuilt since and none of them is left.
func restoreRequirement(plan intake.Plan, w withdrawal) intake.Plan {
	plan.Branches = slices.Clone(plan.Branches)
	found := false
	for i, b := range plan.Branches {
		if slices.Contains(w.keys, branchKey(b)) {
			plan.Branches[i], found = withRequirement(b, w.Requirement), true
		}
	}
	if !found && len(w.dropped) == 0 {
		for i, b := range plan.Branches {
			plan.Branches[i] = withRequirement(b, w.Requirement)
		}
	}
	plan.Branches = append(plan.Branches, w.dropped...)
	return plan
}

// withoutWithdrawn keeps the searcher's removals off a freshly planned turn.
// A removed quality does not return as its preference or exclusion either:
// the planner can read the removal notice as not wanting it. A removal that
// would leave no branch is skipped.
func withoutWithdrawn(plan intake.Plan, withdrawn []withdrawal) intake.Plan {
	for _, w := range withdrawn {
		forms := []Requirement{w.Requirement}
		kind := strings.TrimPrefix(strings.TrimPrefix(w.Type, "prefiere_"), "excluye_")
		if listing.AllowsValue(kind, w.Value) {
			forms = []Requirement{{Type: kind, Value: w.Value}, {Type: "prefiere_" + kind, Value: w.Value}, {Type: "excluye_" + kind, Value: w.Value}}
		}
		for _, r := range forms {
			if next, _ := withdraw(plan, r); len(next.Branches) > 0 {
				plan = next
			}
		}
	}
	return plan
}
