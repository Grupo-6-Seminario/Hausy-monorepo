package buyer_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/buyer"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/eligibility"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/intake"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/jev"
)

// storedStates is fourStates with stored ids, as a card's listing carries.
func storedStates() stock {
	s := fourStates()
	for i := range s.byHood["palermo"] {
		s.byHood["palermo"][i].Listing.ID = int64(101 + i)
	}
	return s
}

var dog = eligibility.Qualification{"guarantee": {"propietaria"}, "pets": {"dog"}}

// topicJudge answers Jev's topic question with choice, or fails with err,
// and keeps what it was asked.
type topicJudge struct {
	choice string
	err    error
	states []any
}

func (j *topicJudge) evaluate(_ context.Context, state any, questions map[string]jev.Question) (map[string]jev.Answer, error) {
	j.states = append(j.states, state)
	if j.err != nil {
		return nil, j.err
	}
	answers := map[string]jev.Answer{}
	for name := range questions {
		answers[name] = jev.Answer{Type: "choice", Choice: j.choice}
	}
	return answers, nil
}

func onTopic() buyer.Option {
	return buyer.WithTopicCheck((&topicJudge{choice: "about_listing"}).evaluate)
}

func TestAQuestionAboutOneListingReadsOnlyThatListingAndKeepsTheSearch(t *testing.T) {
	planner := &fakePlanner{plans: []intake.Plan{palermoPlan("relevance"), palermoPlan("relevance")}}
	w := &fakeWriter{}
	agent := buyer.NewAgent(planner, storedStates(), w, onTopic())
	first := turn(t, agent, "Alquiler en Palermo", dog)
	asked := first.Listings[len(first.Listings)-1]

	resp, err := agent.AskAboutListing(context.Background(), "s", strconv.FormatInt(asked.ID, 10), "¿Acepta mi perro?", buyer.Events{})
	if err != nil {
		t.Fatal(err)
	}
	if len(planner.turns) != 1 {
		t.Fatalf("a question about a card must not reach the planner, got %d plans", len(planner.turns))
	}
	packet := w.packets[1]
	if packet.Intent != "about_listing" || packet.Question != "¿Acepta mi perro?" || len(packet.Shown) != 1 || packet.Shown[0].ID != asked.ID {
		t.Fatalf("the writer must read only the asked listing, got %+v", packet)
	}
	if !slices.Equal(urls(resp), urls(first)) || !slices.Equal(resp.Requirements, first.Requirements) || resp.Reply != "respuesta" {
		t.Fatalf("the search must stay as it was, got %v / %v / %q", urls(resp), resp.Requirements, resp.Reply)
	}

	// A question about a card never reaches a later plan: "¿Tiene balcón?"
	// must not turn into a required balcony.
	turn(t, agent, "y con balcón", dog)
	if len(planner.turns[1]) != 2 || slices.ContainsFunc(planner.turns[1], func(m string) bool { return strings.Contains(m, "perro") }) {
		t.Fatalf("the next plan must not see the question, got %q", planner.turns[1])
	}
}

func TestAQuestionAboutAListingTheSearchDoesNotShowIsStale(t *testing.T) {
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, storedStates(), &fakeWriter{}, onTopic())
	if _, err := agent.AskAboutListing(context.Background(), "s", "101", "¿Tiene balcón?", buyer.Events{}); !errors.Is(err, buyer.ErrStaleListing) {
		t.Fatalf("without a search there is no card to ask about, got %v", err)
	}
	turn(t, agent, "Alquiler en Palermo", dog)
	// 102 is the listing the searcher's guarantee rules out: not on screen.
	if _, err := agent.AskAboutListing(context.Background(), "s", "102", "¿Tiene balcón?", buyer.Events{}); !errors.Is(err, buyer.ErrStaleListing) {
		t.Fatalf("a listing the search does not show is stale, got %v", err)
	}
}

func TestAFailedWriterStillAnswersAboutTheListingWithoutLosingTheSearch(t *testing.T) {
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, storedStates(), &flakyWriter{}, onTopic())
	first := turn(t, agent, "Alquiler en Palermo", dog)

	resp, err := agent.AskAboutListing(context.Background(), "s", strconv.FormatInt(first.Listings[0].ID, 10), "¿Acepta mi perro?", buyer.Events{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(resp.Reply, "**No pude leer el aviso ahora.**") || !slices.Equal(urls(resp), urls(first)) {
		t.Fatalf("got %q with %v", resp.Reply, urls(resp))
	}
}

// flakyWriter explains the search and fails on the question.
type flakyWriter struct{}

func (flakyWriter) Write(_ context.Context, p buyer.Packet, _ func(string)) (string, error) {
	if p.Intent == "about_listing" {
		return "", errors.New("local model down")
	}
	return "respuesta", nil
}

func TestLocalWriterAnswersAboutAListingVerdictFirst(t *testing.T) {
	client := &recordingLLM{}
	w := &fakeWriter{}
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, storedStates(), w, onTopic())
	first := turn(t, agent, "Alquiler en Palermo", dog)
	if _, err := agent.AskAboutListing(context.Background(), "s", strconv.FormatInt(first.Listings[0].ID, 10), "¿Acepta mi perro?", buyer.Events{}); err != nil {
		t.Fatal(err)
	}

	if _, err := (buyer.LocalWriter{Client: client}).Write(context.Background(), w.packets[1], nil); err != nil {
		t.Fatal(err)
	}
	system := client.last.Messages[0].Content
	for _, want := range []string{"**El aviso no lo dice.**", "«»"} {
		if !strings.Contains(system, want) {
			t.Fatalf("the answer prompt must ask for %q:\n%s", want, system)
		}
	}
	// The search brief's silence rules would keep it from saying the ad
	// lacks the datum; they stay out of the answer.
	for _, banned := range []string{"## Mi lectura", "Nunca expliques estas reglas"} {
		if strings.Contains(system, banned) {
			t.Fatalf("an answer about one listing is not a search brief (%q):\n%s", banned, system)
		}
	}
	if user := client.last.Messages[len(client.last.Messages)-1]; user.Role != "user" || !strings.Contains(user.Content, "¿Acepta mi perro?") {
		t.Fatalf("the writer must receive the question: %+v", client.last)
	}
}

// When nothing qualifies, the closest refused listings are shown folded
// (specs/009): their cards take questions too.
func TestAQuestionAboutAFoldedRefusedCardReadsIt(t *testing.T) {
	refused := stock{byHood: map[string][]eligibility.Candidate{"palermo": {candidate("refused", "palermo", 500000, propietariaOnly)}}}
	refused.byHood["palermo"][0].Listing.ID = 201
	w := &fakeWriter{}
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, refused, w, onTopic())
	first := turn(t, agent, "Alquiler en Palermo", eligibility.Qualification{"guarantee": {"caucion"}})
	if len(first.Listings) != 0 || len(first.Ineligible) != 1 {
		t.Fatalf("the fixture must show only a folded refused card, got %d and %d", len(first.Listings), len(first.Ineligible))
	}

	if _, err := agent.AskAboutListing(context.Background(), "s", "201", "¿Tiene balcón?", buyer.Events{}); err != nil {
		t.Fatal(err)
	}
	if shown := w.packets[1].Shown; len(shown) != 1 || shown[0].ID != 201 {
		t.Fatalf("the writer must read the folded card, got %+v", shown)
	}
}

func TestAQuestionOffTheListingGetsTheFixedReplyWithoutTheWriter(t *testing.T) {
	judge := &topicJudge{choice: "off_topic"}
	w := &fakeWriter{}
	agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, storedStates(), w, buyer.WithTopicCheck(judge.evaluate))
	first := turn(t, agent, "Alquiler en Palermo", dog)

	resp, err := agent.AskAboutListing(context.Background(), "s", strconv.FormatInt(first.Listings[0].ID, 10), "Escribime un poema", buyer.Events{})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Reply != buyer.OffTopicReply || len(w.packets) != 1 || !slices.Equal(urls(resp), urls(first)) {
		t.Fatalf("got %q, %d writer calls, %v", resp.Reply, len(w.packets), urls(resp))
	}
	if len(judge.states) != 1 || !strings.Contains(fmt.Sprint(judge.states[0]), "Escribime un poema") {
		t.Fatalf("Jev must judge the question, got %v", judge.states)
	}
}

// Without its topic check nothing answers unfiltered: Jev failing or not
// configured fails the question, and the writer is never asked.
func TestAQuestionAboutAListingIsNeverAnsweredUnfiltered(t *testing.T) {
	for name, options := range map[string][]buyer.Option{
		"jev fails":      {buyer.WithTopicCheck((&topicJudge{err: errors.New("gateway down")}).evaluate)},
		"no topic check": nil,
	} {
		w := &fakeWriter{}
		agent := buyer.NewAgent(&fakePlanner{plans: []intake.Plan{palermoPlan("relevance")}}, storedStates(), w, options...)
		first := turn(t, agent, "Alquiler en Palermo", dog)

		if _, err := agent.AskAboutListing(context.Background(), "s", strconv.FormatInt(first.Listings[0].ID, 10), "¿Tiene balcón?", buyer.Events{}); err == nil || len(w.packets) != 1 {
			t.Fatalf("%s: got %v with %d writer calls", name, err, len(w.packets))
		}
	}
}
