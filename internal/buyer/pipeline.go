package buyer

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/clarification"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/eligibility"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/intake"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/jev"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/listing"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/logging"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/matching"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/search"
)

// Planner turns the conversation into a plan; intake.Planner fits.
type Planner interface {
	Plan(ctx context.Context, turns []string, previous intake.Plan, catalog eligibility.Catalog) (intake.Plan, error)
}

// Inventory is the read side the pipeline needs; postgres.Store fits.
type Inventory interface {
	Candidates(ctx context.Context, query search.Query) ([]eligibility.Candidate, error)
	Facts(ctx context.Context) (eligibility.Catalog, error)
}

// Writer explains a finished ranking. It cannot search or reorder. reply,
// when not nil, receives the text as it is written.
type Writer interface {
	Write(ctx context.Context, p Packet, reply func(delta string)) (string, error)
}

// Packet is everything the writer may use, and nothing else.
type Packet struct {
	Intent       string                   `json:"intent"`
	Question     string                   `json:"question"`
	Sort         string                   `json:"sort"`
	Requirements []Requirement            `json:"requirements"`
	Branches     []BranchReport           `json:"branches"`
	Shown        []Result                 `json:"shown"`
	Hidden       int                      `json:"-"`
	Relaxations  []eligibility.Relaxation `json:"relaxations,omitempty"`
	// Declared is what the searcher said they have, from the form and the
	// chat: the verdicts were assessed against it.
	Declared eligibility.Qualification `json:"declared,omitempty"`
	// HiddenNote is the hidden count as the one sentence the model may say:
	// given as a number beside "matches", it was counted twice.
	HiddenNote string `json:"hidden_note,omitempty"`
}

// BranchReport keeps an empty branch visible ("Caballito: 0 avisos").
type BranchReport struct {
	Neighborhoods []string `json:"neighborhoods"`
	// Matches meet every hard filter and confirm every required amenity;
	// Unconfirmed are shown after them without confirming one.
	Matches     int `json:"matches"`
	Unconfirmed int `json:"unconfirmed,omitempty"`
}

type pipeline struct {
	planner   Planner
	inventory Inventory
	writer    Writer
	matcher   matching.Classifier
	clarifier clarification.Proposer
	// topic judges a question about a card (WithTopicCheck).
	topic jev.Evaluator
	// previewing ranks only to compare which listings a variant would show.
	previewing bool
}

// WithClarifier adds a generative clarification pass before search.
func WithClarifier(proposer clarification.Proposer) Option {
	return func(agent *DefaultAgent) { agent.pipeline.clarifier = proposer }
}

var ErrPendingClarification = errors.New("a clarification is pending")
var ErrStaleClarification = errors.New("stale clarification answer")

// WithMatching supplies the grounded qualitative assessor. A missing or
// unavailable assessor leaves a prose-only requirement unconfirmed.
func WithMatching(classifier matching.Classifier) Option {
	return func(agent *DefaultAgent) { agent.pipeline.matcher = classifier }
}

// The shortlist shows up to maxShown matches. The writer reads the first
// writerReads of them, and up to writerAnswers for a question about the
// listings: each one carries its whole description into the prompt.
// maxRefused bounds what an empty search offers instead (specs/009).
const (
	maxShown      = 50
	writerReads   = 5
	writerAnswers = 20
	maxRefused    = 10
)

var section = map[eligibility.State]int{eligibility.Eligible: 0, eligibility.ConditionallyEligible: 1, eligibility.Unknown: 2}

func (a *DefaultAgent) handlePipeline(ctx context.Context, sessionID, message string, declared eligibility.Qualification, events Events, resumed *pendingClarification) (*TurnResponse, error) {
	p := a.pipeline
	logger := logging.FromContext(ctx)
	turnStarted := time.Now()
	turnOutcome := "error"
	plannerName := "unknown"
	writerOutcome := "not_started"
	shown, hidden := 0, 0
	defer func() {
		logger.LogAttrs(ctx, slog.LevelInfo, "buyer_turn",
			slog.String("outcome", turnOutcome), slog.String("planner", plannerName),
			slog.String("writer", writerOutcome), slog.Int("shown", shown), slog.Int("hidden", hidden),
			slog.Int64("duration_ms", time.Since(turnStarted).Milliseconds()))
	}()
	a.mu.Lock()
	sess, ok := a.sessions[sessionID]
	if !ok {
		sess = &session{id: sessionID}
		a.sessions[sessionID] = sess
	}
	if (sess.pending != nil || sess.inFlight) && resumed == nil {
		a.mu.Unlock()
		return nil, ErrPendingClarification
	}
	sess.inFlight = true
	defer func() { a.mu.Lock(); sess.inFlight = false; a.mu.Unlock() }()
	turns := append(slices.Clone(sess.turns), message)
	previous := sess.plan
	confirmed := slices.Clone(sess.confirmed)
	withdrawn := sess.withdrawn
	if resumed != nil {
		turns = slices.Clone(resumed.turns)
	}
	a.mu.Unlock()

	// One catalog read serves the turn: the planner and the clarifier declare
	// against it, and the ranking assesses against it. Read per turn, a reload
	// or migration is seen without a restart.
	catalog, err := p.inventory.Facts(ctx)
	if err != nil {
		logger.LogAttrs(ctx, slog.LevelWarn, "buyer_search", slog.String("outcome", "error"),
			slog.String("error_class", logging.ErrorClass(err)))
		return nil, err
	}
	var plan intake.Plan
	planStarted := time.Now()
	if resumed != nil {
		plan = resumed.plan
	} else {
		plan, err = p.planner.Plan(ctx, turns, previous, catalog)
		if plan.PlannedBy != "" {
			plannerName = plan.PlannedBy
		}
		if err == nil && plan.Intent == "off_topic" {
			turnOutcome, writerOutcome = "off_topic", "skipped"
			return a.offTopic(sess, catalog, events), nil
		}
		if err == nil && plan.Intent != "ask_about_listing" && len(confirmed) > 0 {
			plan, confirmed = preserveConfirmed(plan, confirmed, message, catalog)
			a.mu.Lock()
			sess.confirmed = confirmed
			a.mu.Unlock()
		}
		// What the searcher removed stays off, however the plan was rebuilt;
		// a new search starts over.
		if err == nil && plan.Intent == "new_search" && len(withdrawn) > 0 {
			a.mu.Lock()
			sess.withdrawn = nil
			a.mu.Unlock()
		} else {
			plan = withoutWithdrawn(plan, withdrawn)
		}
		// Without a branch the planner never read the request (the model is
		// down or answered garbage), so there is no condition to question.
		if err != nil && (p.clarifier == nil || len(plan.Branches) == 0) {
			logger.LogAttrs(ctx, slog.LevelWarn, "buyer_plan", slog.String("outcome", "error"),
				slog.String("error_class", logging.ErrorClass(err)), slog.Int64("duration_ms", time.Since(planStarted).Milliseconds()))
			return nil, fmt.Errorf("buyer: plan: %w", err)
		}
		if p.clarifier != nil && (plan.Intent == "new_search" || plan.Intent == "refine" || err != nil) {
			question, blocked, qerr := a.prepareClarification(ctx, sess, turns, plan, declared, err, catalog)
			if qerr != nil {
				return nil, qerr
			}
			if blocked {
				turnOutcome = "clarification"
				return &TurnResponse{Clarification: question}, nil
			}
		}
		if err != nil {
			return nil, fmt.Errorf("buyer: plan: %w", err)
		}
	}
	plannerName = plan.PlannedBy
	if plannerName == "" {
		plannerName = "unspecified"
	}
	logger.LogAttrs(ctx, slog.LevelInfo, "buyer_plan", slog.String("outcome", "success"),
		slog.String("planner", plannerName), slog.Int("branches", len(plan.Branches)),
		slog.Int64("duration_ms", time.Since(planStarted).Milliseconds()))
	a.mu.RLock()
	declined := sess.declinedFacts
	a.mu.RUnlock()
	if len(declined) > 0 {
		clean := eligibility.Qualification{}
		for fact, values := range declared {
			if !declined[fact] {
				clean[fact] = slices.Clone(values)
			}
		}
		declared = clean
		for fact := range declined {
			delete(plan.Qualification, fact)
		}
	}
	q := mergeQualification(declared, plan.Qualification, catalog)

	packet := Packet{Intent: plan.Intent, Question: message, Sort: plan.Sort, Declared: q}
	var results, ineligible []Result
	var relaxations []eligibility.Relaxation
	searchStarted := time.Now()
	if len(plan.Branches) == 0 {
		// Nothing to search (a greeting): keep what is already on screen,
		// including what eligibility hid and what would bring it back.
		a.mu.RLock()
		results, relaxations, packet.Hidden, ineligible = sess.results, sess.relaxations, sess.hidden, sess.ineligible
		q = mergeQualification(nil, sess.qualification, catalog)
		packet.Declared = q
		a.mu.RUnlock()
	} else {
		results, relaxations, packet.Branches, packet.Hidden, ineligible, err = p.rank(ctx, plan, q, catalog)
		if err != nil {
			logger.LogAttrs(ctx, slog.LevelWarn, "buyer_search", slog.String("outcome", "error"),
				slog.String("error_class", logging.ErrorClass(err)), slog.Int64("duration_ms", time.Since(searchStarted).Milliseconds()))
			return nil, err
		}
		packet.Requirements = planRequirements(plan)
	}
	shown, hidden = len(results), packet.Hidden
	packet.HiddenNote = hiddenNote(packet.Hidden)
	searchOutcome := "success"
	if len(plan.Branches) == 0 {
		searchOutcome = "skipped"
	}
	logger.LogAttrs(ctx, slog.LevelInfo, "buyer_search", slog.String("outcome", searchOutcome),
		slog.Int("branches", len(plan.Branches)), slog.Int("shown", shown), slog.Int("hidden", hidden),
		slog.Int("relaxations", len(relaxations)), slog.Int64("duration_ms", time.Since(searchStarted).Milliseconds()))
	packet.Relaxations = relaxations
	reads := writerReads
	if plan.Intent == "ask_about_listing" {
		reads = writerAnswers
	}
	packet.Shown = results[:min(len(results), reads)]

	if events.Results != nil {
		events.Results(TurnResponse{Qualification: q, Requirements: packet.Requirements, Listings: results, Relaxations: relaxations, HiddenIneligible: packet.Hidden, Ineligible: ineligible})
	}
	writerStarted := time.Now()
	var reply string
	if resumed != nil && resumed.edit != nil {
		reply, writerOutcome = editReply(resumed.edit.restore, len(results), packet.Branches), "template"
		if events.Reply != nil {
			events.Reply(reply)
		}
	} else {
		reply, err = p.writer.Write(ctx, packet, events.Reply)
		writerOutcome = "generated"
		if err != nil {
			// The ranking is already done; a writer outage must not lose it.
			reply = templateReply(packet)
			writerOutcome = "fallback"
		}
	}
	writerLevel := slog.LevelInfo
	if writerOutcome == "fallback" {
		writerLevel = slog.LevelWarn
	}
	logger.LogAttrs(ctx, writerLevel, "buyer_writer", slog.String("outcome", writerOutcome),
		slog.Int64("duration_ms", time.Since(writerStarted).Milliseconds()))

	a.mu.Lock()
	sess.turns, sess.plan, sess.results = turns, plan, results
	sess.qualification = mergeQualification(nil, q, catalog)
	sess.relaxations, sess.hidden, sess.ineligible = relaxations, packet.Hidden, ineligible
	if resumed != nil && resumed.edit != nil {
		sess.withdrawn, sess.confirmed = resumed.edit.withdrawn, resumed.edit.confirmed
	}
	a.mu.Unlock()
	turnOutcome = "success"
	return &TurnResponse{Qualification: q, Reply: reply, Requirements: packet.Requirements, Listings: results, Relaxations: relaxations, HiddenIneligible: packet.Hidden, Ineligible: ineligible}, nil
}

// OffTopicReply answers a message unrelated to renting or to Hausy. It is
// fixed text so the model never answers what Hausy is not for.
const OffTopicReply = "Solo puedo ayudarte con Hausy y con tu búsqueda de alquiler. Probá, por ejemplo: «Busco 2 ambientes en Palermo»."

// offTopic answers with OffTopicReply and the screen as it was. Nothing is
// saved: the message stays out of the conversation the planner reads next.
func (a *DefaultAgent) offTopic(sess *session, catalog eligibility.Catalog, events Events) *TurnResponse {
	a.mu.RLock()
	resp := TurnResponse{
		Qualification:    mergeQualification(nil, sess.qualification, catalog),
		Listings:         sess.results,
		Relaxations:      sess.relaxations,
		HiddenIneligible: sess.hidden,
		Ineligible:       sess.ineligible,
		Requirements:     planRequirements(sess.plan),
	}
	a.mu.RUnlock()
	if events.Results != nil {
		events.Results(resp)
	}
	if events.Reply != nil {
		events.Reply(OffTopicReply)
	}
	resp.Reply = OffTopicReply
	return &resp
}

type scored struct {
	result               Result
	section              int
	fit                  int
	quality              int
	requiredQualitative  []search.AttributeFilter
	preferredQualitative []search.AttributeFilter
	requiredAmenities    []search.AttributeFilter
}

// rank retrieves every branch, assesses each listing and orders the merged
// list: eligibility section first, then the user's sort (default: how many
// preferred requirements the listing meets), then URL for a stable order.
func (p *pipeline) rank(ctx context.Context, plan intake.Plan, q eligibility.Qualification, catalog eligibility.Catalog) ([]Result, []eligibility.Relaxation, []BranchReport, int, []Result, error) {
	logger := logging.FromContext(ctx)
	var all []eligibility.Candidate
	var rows []scored
	var reports []BranchReport
	seen := map[string]bool{}
	markets := map[string]map[string]*listing.PriceAlert{}
	hidden := 0
	var refused []scored
	for branchIndex, branch := range plan.Branches {
		storedQuery, qualitative, preferredQualitative, amenities := separateQualitative(branch)
		candidateStarted := time.Now()
		candidates, err := p.inventory.Candidates(ctx, storedQuery)
		if err != nil {
			logger.LogAttrs(ctx, slog.LevelWarn, "buyer_candidates", slog.String("outcome", "error"),
				slog.Int("branch", branchIndex), slog.String("error_class", logging.ErrorClass(err)),
				slog.Int64("duration_ms", time.Since(candidateStarted).Milliseconds()))
			return nil, nil, nil, 0, nil, err
		}
		logger.LogAttrs(ctx, slog.LevelInfo, "buyer_candidates", slog.String("outcome", "success"),
			slog.Int("branch", branchIndex), slog.Int("count", len(candidates)),
			slog.Int64("duration_ms", time.Since(candidateStarted).Milliseconds()))
		alerts := p.priceAlerts(ctx, storedQuery, markets)
		unconfirmed := 0
		for _, c := range candidates {
			if !statesAll(c.Listing, amenities) {
				unconfirmed++
			}
		}
		reports = append(reports, BranchReport{Neighborhoods: branch.Neighborhoods, Matches: len(candidates) - unconfirmed, Unconfirmed: unconfirmed})
		eligibilityStarted := time.Now()
		previousHidden := hidden
		for _, c := range candidates {
			if seen[c.Listing.URL] {
				continue
			}
			seen[c.Listing.URL] = true
			all = append(all, c)
			verdict := eligibility.Assess(q, c.Listing, c.Rules, catalog)
			if verdict.State == eligibility.Ineligible {
				hidden++
				refused = append(refused, scored{result: Result{Listing: c.Listing, Eligibility: &verdict, Matched: matched(c.Listing, branch), PriceAlert: alerts[c.Listing.URL]}, fit: fit(c.Listing, branch.PreferredAttributes)})
				continue
			}
			rows = append(rows, scored{result: Result{Listing: c.Listing, Eligibility: &verdict, Matched: matched(c.Listing, branch), PriceAlert: alerts[c.Listing.URL]}, section: section[verdict.State], fit: fit(c.Listing, branch.PreferredAttributes), requiredQualitative: qualitative, preferredQualitative: preferredQualitative, requiredAmenities: amenities})
		}
		logger.LogAttrs(ctx, slog.LevelInfo, "buyer_eligibility", slog.Int("branch", branchIndex),
			slog.Int("count", len(candidates)), slog.Int("hidden", hidden-previousHidden),
			slog.Int64("duration_ms", time.Since(eligibilityStarted).Milliseconds()))
	}
	p.assessQualitative(ctx, rows)
	confirmAmenities(rows)
	slices.SortFunc(rows, func(a, b scored) int {
		if c := cmp.Compare(a.quality, b.quality); c != 0 {
			return c
		}
		if c := cmp.Compare(a.section, b.section); c != 0 {
			return c
		}
		if c := byUserSort(plan.Sort, a, b); c != 0 {
			return c
		}
		return cmp.Compare(a.result.URL, b.result.URL)
	})
	if len(rows) > maxShown {
		rows = rows[:maxShown]
	}
	results := make([]Result, len(rows))
	for i, r := range rows {
		results[i] = r.result
		results[i].Rank = i + 1
	}
	var ineligible []Result
	if len(results) == 0 {
		ineligible = closestRefused(refused, plan.Sort)
	}
	return results, eligibility.Relaxations(q, all, catalog), reports, hidden, ineligible, nil
}

// priceAlerts reads the barrio's whole market, never only the rents under the
// search's ceiling, to say which listings are far under it. Branches over the
// same barrios share one read. The alert is optional: a failed read logs and
// leaves the search without it, and a preview skips it.
func (p *pipeline) priceAlerts(ctx context.Context, q search.Query, markets map[string]map[string]*listing.PriceAlert) map[string]*listing.PriceAlert {
	if p.previewing {
		return nil
	}
	key := q.Operation + "|" + strings.Join(q.Neighborhoods, ",")
	if alerts, ok := markets[key]; ok {
		return alerts
	}
	market, err := p.inventory.Candidates(ctx, search.Query{Neighborhoods: q.Neighborhoods, Operation: q.Operation})
	if err != nil {
		logging.FromContext(ctx).LogAttrs(ctx, slog.LevelWarn, "buyer_price_alerts", slog.String("outcome", "error"),
			slog.String("error_class", logging.ErrorClass(err)))
		return nil
	}
	listings := make([]listing.Listing, len(market))
	for i, c := range market {
		listings[i] = c.Listing
	}
	markets[key] = listing.PriceAlerts(listings)
	return markets[key]
}

// closestRefused is what an empty search may offer instead of nothing: the
// listings the searcher does not qualify for, fewest unmet requirements
// first, then the search's own order (specs/009-ineligible-on-empty).
func closestRefused(refused []scored, sort string) []Result {
	unmet := func(s scored) int {
		n := 0
		for _, c := range s.result.Eligibility.Conditions {
			if c.Reason == eligibility.NotMet {
				n++
			}
		}
		return n
	}
	slices.SortFunc(refused, func(a, b scored) int {
		if c := cmp.Compare(unmet(a), unmet(b)); c != 0 {
			return c
		}
		if c := byUserSort(sort, a, b); c != 0 {
			return c
		}
		return cmp.Compare(a.result.URL, b.result.URL)
	})
	if len(refused) > maxRefused {
		refused = refused[:maxRefused]
	}
	out := make([]Result, len(refused))
	for i, r := range refused {
		out[i] = r.result
		out[i].Rank = i + 1
	}
	return out
}

// Only qualities with an evidence rubric belong here. The other attributes
// still use the existing published/parsed attribute SQL contract, except a
// required amenity: a listing that never mentions it is unconfirmed, not
// excluded, so it leaves the SQL filter too.
func separateQualitative(q search.Query) (search.Query, []search.AttributeFilter, []search.AttributeFilter, []search.AttributeFilter) {
	var prose, preferredProse, amenities []search.AttributeFilter
	required := q.RequiredAttributes[:0:0]
	for _, f := range q.RequiredAttributes {
		switch f.Type {
		case "natural_light":
			prose = append(prose, f)
		case "amenity":
			amenities = append(amenities, f)
		default:
			required = append(required, f)
		}
	}
	q.RequiredAttributes = required
	for _, f := range q.PreferredAttributes {
		if f.Type == "natural_light" {
			preferredProse = append(preferredProse, f)
		}
	}
	return q, prose, preferredProse, amenities
}

// statesAll reports whether the listing carries every filter as an attribute.
func statesAll(l listing.Listing, filters []search.AttributeFilter) bool {
	for _, want := range filters {
		if !slices.ContainsFunc(l.Attributes, func(a listing.Attribute) bool { return a.Type == want.Type && a.Value == want.Value }) {
			return false
		}
	}
	return true
}

// matched returns the listing's attributes that answer a quality the branch
// asks for, required or preferred, in the listing's order.
func matched(l listing.Listing, q search.Query) []listing.Attribute {
	var out []listing.Attribute
	for _, a := range l.Attributes {
		asked := func(f search.AttributeFilter) bool { return f.Type == a.Type && f.Value == a.Value }
		if slices.ContainsFunc(q.RequiredAttributes, asked) || slices.ContainsFunc(q.PreferredAttributes, asked) {
			out = append(out, a)
		}
	}
	return out
}

// confirmAmenities ranks a listing that does not state every required amenity
// after those that do. Stored amenities are only the ones the listing names in
// its own words, so having the attribute is the confirmation.
func confirmAmenities(rows []scored) {
	for i := range rows {
		r := &rows[i]
		if len(r.requiredAmenities) == 0 {
			continue
		}
		if !statesAll(r.result.Listing, r.requiredAmenities) {
			r.result.QualitativeFit, r.quality = "unconfirmed", 1
		} else if r.result.QualitativeFit == "" {
			r.result.QualitativeFit = "exact"
		}
	}
}

func (p *pipeline) assessQualitative(ctx context.Context, rows []scored) {
	started := time.Now()
	groups := map[string][]int{}
	needed, batches, failures := 0, 0, 0
	for i := range rows {
		r := &rows[i]
		if len(r.requiredQualitative)+len(r.preferredQualitative) == 0 {
			continue
		}
		needed++
		if len(r.requiredQualitative) > 0 {
			r.result.QualitativeFit, r.quality = "unconfirmed", 1
		}
		r.fit += lightHints(r.result.Listing, append(slices.Clone(r.requiredQualitative), r.preferredQualitative...))
		if p.matcher != nil && r.result.Description != "" {
			key := fmt.Sprintf("%v|%v", r.requiredQualitative, r.preferredQualitative)
			groups[key] = append(groups[key], i)
		}
	}
	for _, ids := range groups {
		first := rows[ids[0]]
		filters := append(slices.Clone(first.requiredQualitative), first.preferredQualitative...)
		criteria := make([]matching.Criterion, len(filters))
		for i, f := range filters {
			criteria[i] = matching.Criterion{ID: fmt.Sprintf("q%d", i), Text: qualitativeQuestion(f), AttributeType: f.Type, AttributeValue: f.Value, Priority: "primary"}
		}
		// ponytail: eight descriptions fit Jev's existing 80-option request limit.
		for start := 0; start < len(ids); start += 8 {
			batches++
			batch := ids[start:min(start+8, len(ids))]
			candidates := make([]matching.Candidate, len(batch))
			for j, index := range batch {
				item := rows[index].result.Listing
				candidates[j] = matching.Candidate{ID: item.URL, URL: item.URL, Evidence: []matching.Evidence{{ID: "description", Text: item.Description, Provenance: "published"}}}
			}
			candidateCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
			result, err := matching.New(p.matcher).Evaluate(candidateCtx, matching.Request{Criteria: criteria, Candidates: candidates})
			cancel()
			if err != nil {
				failures++
				logging.FromContext(ctx).LogAttrs(ctx, slog.LevelWarn, "buyer_qualitative_fallback",
					slog.Int("candidates", len(batch)), slog.String("error_class", logging.ErrorClass(err)))
				continue
			}
			byID := map[string]matching.Match{}
			for _, m := range result.Matches {
				byID[m.CandidateID] = m
			}
			for _, index := range batch {
				m, ok := byID[rows[index].result.URL]
				if !ok {
					continue
				}
				allRequired := len(rows[index].requiredQualitative) > 0
				for j, a := range m.Assessments {
					supported := a.Status == "evaluated" && a.Assessment == "supported"
					if j < len(rows[index].requiredQualitative) && !supported {
						allRequired = false
					}
					if supported {
						rows[index].fit += 3
					}
				}
				if allRequired {
					rows[index].result.QualitativeFit, rows[index].quality = "exact", 0
				}
			}
		}
	}
	if needed > 0 {
		outcome := "success"
		switch {
		case batches == 0:
			outcome = "unavailable"
		case failures == batches:
			outcome = "fallback"
		case failures > 0:
			outcome = "partial_fallback"
		}
		logging.FromContext(ctx).LogAttrs(ctx, slog.LevelInfo, "buyer_qualitative",
			slog.String("outcome", outcome), slog.Int("candidates", needed),
			slog.Int("batches", batches), slog.Int("failed_batches", failures),
			slog.Int64("duration_ms", time.Since(started).Milliseconds()))
	}
}

func lightHints(item listing.Listing, criteria []search.AttributeFilter) int {
	needsLight := slices.ContainsFunc(criteria, func(f search.AttributeFilter) bool { return f.Type == "natural_light" && f.Value == "high" })
	if !needsLight {
		return 0
	}
	bonus := 0
	for _, a := range item.Attributes {
		if a.Type == "exposure" && a.Value == "frente" {
			bonus++
		}
		if a.Type == "orientation" && (a.Value == "norte" || a.Value == "noreste" || a.Value == "noroeste") {
			bonus++
		}
	}
	return bonus
}

func qualitativeQuestion(f search.AttributeFilter) string {
	if f.Type == "natural_light" && f.Value == "high" {
		return "El aviso afirma explícitamente que la propiedad en conjunto o sus ambientes principales reciben buena luz natural (por ejemplo, luminoso, luz natural, sol directo). La orientación, frente, ventanas o luz de un solo cuarto son indicios, nunca apoyo suficiente. Sólo una afirmación directa de poca luz contradice."
	}
	return f.String()
}

func byUserSort(sort string, a, b scored) int {
	switch sort {
	case "price_asc":
		return compareMissingLast(a.result.Price.Amount, b.result.Price.Amount, 1)
	case "price_desc":
		return compareMissingLast(a.result.Price.Amount, b.result.Price.Amount, -1)
	case "area_desc":
		return compareMissingLast(a.result.TotalAreaM2, b.result.TotalAreaM2, -1)
	}
	return cmp.Compare(b.fit, a.fit)
}

// compareMissingLast orders by value in direction dir; an unpublished value
// sorts last either way.
func compareMissingLast(a, b *float64, dir int) int {
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return 1
	case b == nil:
		return -1
	}
	return dir * cmp.Compare(*a, *b)
}

func fit(l listing.Listing, preferred []search.AttributeFilter) int {
	n := 0
	for _, want := range preferred {
		if slices.ContainsFunc(l.Attributes, func(a listing.Attribute) bool { return a.Type == want.Type && a.Value == want.Value }) {
			n++
		}
	}
	return n
}

// mergeQualification adds what the searcher said in the chat to what they
// declared in the form or their account. A later single choice or exclusive
// "none" replaces the earlier answer; compatible multiple choices accumulate.
func mergeQualification(declared, chat eligibility.Qualification, catalog eligibility.Catalog) eligibility.Qualification {
	out := eligibility.Qualification{}
	for _, q := range []eligibility.Qualification{declared, chat} {
		for fact, values := range q {
			if !catalog[fact].Multiple || slices.Contains(values, "none") || slices.Contains(out[fact], "none") {
				out[fact] = nil
			}
			for _, v := range values {
				if !slices.Contains(out[fact], v) {
					out[fact] = append(out[fact], v)
				}
			}
		}
	}
	return out
}

// planRequirements is what a plan searches for, once each, as the chips show it.
func planRequirements(plan intake.Plan) []Requirement {
	var out []Requirement
	for _, b := range plan.Branches {
		out = append(out, requirementsFromQuery(b)...)
	}
	return slices.CompactFunc(sortedRequirements(out), func(a, b Requirement) bool { return a == b })
}

func sortedRequirements(r []Requirement) []Requirement {
	sortRequirements(r)
	return r
}
