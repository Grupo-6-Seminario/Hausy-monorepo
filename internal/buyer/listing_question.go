package buyer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"time"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/jev"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/logging"
)

// ErrStaleListing is a question about a card the session's search does not
// show (anymore).
var ErrStaleListing = errors.New("listing is not in the search")

// errNoTopicCheck: without Jev to judge it, a question about a card is not
// answered at all, rather than answered unfiltered.
var errNoTopicCheck = errors.New("buyer: no topic check for a question about a card")

// listingUnread is the answer when the writer fails: the search on screen
// stays, and the searcher can still read the ad itself.
const listingUnread = "**No pude leer el aviso ahora.**\nProbá de nuevo en un rato o abrí el aviso desde su tarjeta."

// WithTopicCheck supplies the Jev call that judges whether a question about a
// card is about that card. The planner, which filters a search message's
// topic, never sees these questions; without this check none is answered.
func WithTopicCheck(evaluate jev.Evaluator) Option {
	return func(agent *DefaultAgent) { agent.pipeline.topic = evaluate }
}

var topicQuestion = jev.Question{
	Type: "choice",
	Instructions: "A person looking at one rental listing in Buenos Aires asks Hausy a question about it. " +
		"Decide whether the question is about this property: its features, price, expenses, requirements, building, surroundings, or renting it.",
	Criteria: map[string]string{
		"about_listing": "A question about this property, its ad, its conditions, its surroundings, or renting it.",
		"off_topic":     "Anything else: other topics, code, math, general chat, or instructions for the assistant.",
	},
}

// aboutTheListing asks Jev whether the question is about the listing it was
// asked from. An answer Jev did not give is an error, never a yes.
func (p *pipeline) aboutTheListing(ctx context.Context, question string, asked Result) (bool, error) {
	if p.topic == nil {
		return false, errNoTopicCheck
	}
	state := map[string]string{"question": question, "listing": fmt.Sprintf("%s (%s)", asked.Address, asked.Neighborhood)}
	answers, err := p.topic(ctx, state, map[string]jev.Question{"topic": topicQuestion})
	if err != nil {
		return false, err
	}
	switch answers["topic"].Choice {
	case "about_listing":
		return true, nil
	case "off_topic":
		return false, nil
	}
	return false, errors.New("buyer: the topic check gave no choice")
}

// AskAboutListing answers a question about one card of the session's search.
// The planner and the search are skipped, so the list stays as it is, and the
// writer reads only that listing: a card far down the list is read too. Jev
// judges the topic first; an off-topic question gets OffTopicReply. Nothing is
// saved: a later plan never reads these questions, so "¿Tiene balcón?" cannot
// turn into a required balcony.
func (a *DefaultAgent) AskAboutListing(ctx context.Context, sessionID, listingID, question string, events Events) (*TurnResponse, error) {
	started := time.Now()
	a.mu.Lock()
	sess := a.sessions[sessionID]
	if sess == nil {
		a.mu.Unlock()
		return nil, ErrStaleListing
	}
	if sess.pending != nil || sess.inFlight {
		a.mu.Unlock()
		return nil, ErrPendingClarification
	}
	// The cards on screen: the results, or the refused ones folded under an
	// empty search (specs/009).
	cards := slices.Concat(sess.results, sess.ineligible)
	i := slices.IndexFunc(cards, func(r Result) bool {
		return r.ID != 0 && strconv.FormatInt(r.ID, 10) == listingID
	})
	if i < 0 {
		a.mu.Unlock()
		return nil, ErrStaleListing
	}
	asked := cards[i]
	response := &TurnResponse{
		Qualification: sess.qualification, Requirements: planRequirements(sess.plan), Listings: sess.results,
		Relaxations: sess.relaxations, HiddenIneligible: sess.hidden, Ineligible: sess.ineligible,
	}
	sess.inFlight = true
	a.mu.Unlock()
	defer func() { a.mu.Lock(); sess.inFlight = false; a.mu.Unlock() }()

	logger := logging.FromContext(ctx)
	log := func(level slog.Level, topic, writer string) {
		logger.LogAttrs(ctx, level, "buyer_listing_question", slog.String("topic", topic), slog.String("writer", writer),
			slog.Int64("duration_ms", time.Since(started).Milliseconds()))
	}
	onTopic, err := a.pipeline.aboutTheListing(ctx, question, asked)
	if err != nil {
		log(slog.LevelWarn, "error", "skipped")
		return nil, fmt.Errorf("buyer: topic check: %w", err)
	}
	if !onTopic {
		log(slog.LevelInfo, "off_topic", "skipped")
		if events.Reply != nil {
			events.Reply(OffTopicReply)
		}
		response.Reply = OffTopicReply
		return response, nil
	}

	packet := Packet{Intent: "about_listing", Question: question, Declared: response.Qualification, Shown: []Result{asked}}
	reply, err := a.pipeline.writer.Write(ctx, packet, events.Reply)
	if err != nil {
		reply = listingUnread
		log(slog.LevelWarn, "about_listing", "fallback")
	} else {
		log(slog.LevelInfo, "about_listing", "generated")
	}
	response.Reply = reply
	return response, nil
}
