package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/agency"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/auth"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/buyer"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/clarification"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/eligibility"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/httpapi"
)

// noQuestions is an agent that never asks a clarification.
type noQuestions struct{}

func (noQuestions) HandleClarification(context.Context, string, buyer.ClarificationAnswer, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, buyer.ErrStaleClarification
}
func (noQuestions) PendingClarification(string) *clarification.Question { return nil }
func (noQuestions) HandleRemoval(context.Context, string, []buyer.Requirement, bool, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, buyer.ErrStaleRequirement
}
func (noQuestions) AskAboutListing(context.Context, string, string, string, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, buyer.ErrStaleListing
}

type recordingAgent struct {
	noQuestions
	sessionID string
	message   string
}

func (a *recordingAgent) HandleMessage(_ context.Context, sessionID, message string, _ eligibility.Qualification, _ buyer.Events) (*buyer.TurnResponse, error) {
	a.sessionID = sessionID
	a.message = message
	return &buyer.TurnResponse{Reply: "Respuesta real del agente."}, nil
}

func TestHandler_PostMessageReturnsAgentReply(t *testing.T) {
	agent := &recordingAgent{}
	handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/messages",
		strings.NewReader(`{"session_id":"browser-session","message":"Busco mucha luz natural"}`),
	)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d: %s", response.Code, response.Body.String())
	}
	if agent.sessionID != "browser-session" || agent.message != "Busco mucha luz natural" {
		t.Fatalf("agent received session %q and message %q", agent.sessionID, agent.message)
	}
	var payload buyer.TurnResponse
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if payload.Reply != "Respuesta real del agente." {
		t.Fatalf("expected agent reply, got %q", payload.Reply)
	}
}

type questionAgent struct{}

func (questionAgent) HandleMessage(context.Context, string, string, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return &buyer.TurnResponse{Clarification: &clarification.Question{ID: "q1", Request: "dos habitaciones", Source: "dos habitaciones", Prompt: "¿Ambientes o dormitorios?", Kind: "search", Choices: []clarification.Choice{{ID: "ambientes", Label: "Ambientes"}, {ID: "dormitorios", Label: "Dormitorios"}}}}, nil
}
func (questionAgent) HandleClarification(_ context.Context, _ string, answer buyer.ClarificationAnswer, _ eligibility.Qualification, _ buyer.Events) (*buyer.TurnResponse, error) {
	if answer.QuestionID != "q1" || !slices.Equal(answer.Selected, []string{"dormitorios"}) {
		return nil, buyer.ErrStaleClarification
	}
	return &buyer.TurnResponse{Reply: "Encontré hogares con dos dormitorios."}, nil
}
func (questionAgent) HandleRemoval(context.Context, string, []buyer.Requirement, bool, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, buyer.ErrPendingClarification
}
func (questionAgent) AskAboutListing(context.Context, string, string, string, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, buyer.ErrPendingClarification
}
func (questionAgent) PendingClarification(string) *clarification.Question {
	return &clarification.Question{ID: "q1", Kind: "search", Prompt: "¿Ambientes o dormitorios?"}
}

func TestHandlerCarriesClarificationAndTypedAnswer(t *testing.T) {
	handler := httpapi.NewHandler(questionAgent{}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	post := httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(`{"session_id":"s","message":"dos habitaciones"}`))
	post.Header.Set("Accept", "application/x-ndjson")
	first := httptest.NewRecorder()
	handler.ServeHTTP(first, post)
	events := streamEvents(t, first.Body.String())
	if first.Code != http.StatusOK || len(events) != 1 || events[0]["type"] != "done" || events[0]["clarification"].(map[string]any)["id"] != "q1" {
		t.Fatalf("clarification must be the turn outcome: %d %s", first.Code, first.Body.String())
	}
	get := httptest.NewRecorder()
	handler.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/api/messages?session_id=s", nil))
	if get.Code != http.StatusOK || !strings.Contains(get.Body.String(), `"id":"q1"`) {
		t.Fatalf("pending question was not recoverable: %d %s", get.Code, get.Body.String())
	}
	answer := httptest.NewRecorder()
	handler.ServeHTTP(answer, httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(`{"session_id":"s","answer":{"question_id":"q1","selected":["dormitorios"]}}`)))
	if answer.Code != http.StatusOK || !strings.Contains(answer.Body.String(), "dos dormitorios") {
		t.Fatalf("answer did not resume search: %d %s", answer.Code, answer.Body.String())
	}
}

func TestHandlerLogsRequestWithCorrelationWithoutMessageContent(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	handler := httpapi.NewHandler(&recordingAgent{}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	request := httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(`{"session_id":"private-session","message":"private search text"}`))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	id := response.Header().Get("X-Request-ID")
	if len(id) != 32 {
		t.Fatalf("expected a 32-character request ID, got %q", id)
	}
	var event map[string]any
	if err := json.Unmarshal(logs.Bytes(), &event); err != nil {
		t.Fatalf("expected one JSON request log: %v: %s", err, logs.String())
	}
	if event["msg"] != "http_request" || event["request_id"] != id || event["status"] != float64(200) || event["outcome"] != "success" {
		t.Fatalf("unexpected request log: %v", event)
	}
	if strings.Contains(logs.String(), "private search text") || strings.Contains(logs.String(), "private-session") {
		t.Fatalf("request log contains private input: %s", logs.String())
	}
}

// streamingAgent reports its ranking, streams two deltas, then fails if err is set.
type streamingAgent struct {
	noQuestions
	err error
}

func (a streamingAgent) HandleMessage(_ context.Context, _, _ string, _ eligibility.Qualification, events buyer.Events) (*buyer.TurnResponse, error) {
	ranked := []buyer.Requirement{{Type: "neighborhood", Value: "palermo"}}
	events.Results(buyer.TurnResponse{Requirements: ranked})
	events.Reply("Hola ")
	events.Reply("mundo")
	if a.err != nil {
		return nil, a.err
	}
	return &buyer.TurnResponse{Reply: "Hola mundo", Requirements: ranked}, nil
}

func postStreaming(handler http.Handler) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(`{"session_id":"s","message":"Palermo"}`))
	request.Header.Set("Accept", "application/x-ndjson")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func streamEvents(t *testing.T, body string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(body), "\n") {
		var event map[string]any
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatalf("not one JSON event per line: %q", line)
		}
		out = append(out, event)
	}
	return out
}

func TestHandler_StreamsTheTurnAsNDJSONWhenAsked(t *testing.T) {
	handler := httpapi.NewHandler(streamingAgent{}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	response := postStreaming(handler)
	if response.Code != http.StatusOK || !strings.HasPrefix(response.Header().Get("Content-Type"), "application/x-ndjson") {
		t.Fatalf("got %d %q", response.Code, response.Header().Get("Content-Type"))
	}
	if !response.Flushed {
		t.Fatal("streamed events must still flush through request logging middleware")
	}
	var got []string
	for _, e := range streamEvents(t, response.Body.String()) {
		requirements, _ := e["requirements"].([]any)
		got = append(got, fmt.Sprintf("%v|%v|%v|%d", e["type"], e["delta"], e["reply"], len(requirements)))
	}
	want := []string{"results|<nil>||1", "reply|Hola |<nil>|0", "reply|mundo|<nil>|0", "done|<nil>|Hola mundo|1"}
	if !slices.Equal(got, want) {
		t.Fatalf("got  %q\nwant %q", got, want)
	}

	// Once the stream has started, a failure can only be reported in it.
	failed := streamEvents(t, postStreaming(httpapi.NewHandler(streamingAgent{err: errors.New("model down")}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)).Body.String())
	if last := failed[len(failed)-1]; last["type"] != "error" || last["error"] == "" || strings.Contains(fmt.Sprint(last["error"]), "model down") {
		t.Fatalf("want a sanitized error event last, got %v", last)
	}
}

func TestHandlerLogsLateStreamFailureEvenAfterHTTP200(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	handler := httpapi.NewHandler(streamingAgent{err: errors.New("private provider response")}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	response := postStreaming(handler)
	if response.Code != http.StatusOK {
		t.Fatalf("stream must keep its committed HTTP status, got %d", response.Code)
	}
	var event map[string]any
	if err := json.Unmarshal(logs.Bytes(), &event); err != nil {
		t.Fatalf("decode request log: %v: %s", err, logs.String())
	}
	if event["status"] != float64(200) || event["outcome"] != "error" {
		t.Fatalf("late stream error must be visible in logs: %v", event)
	}
	if strings.Contains(logs.String(), "private provider response") {
		t.Fatalf("provider response leaked into logs: %s", logs.String())
	}
}

// removingAgent records the removal or restore it was asked for and streams
// the turn as the buyer agent does.
type removingAgent struct {
	noQuestions
	items   []buyer.Requirement
	restore bool
	err     error
}

func (a *removingAgent) HandleMessage(context.Context, string, string, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, errors.New("a removal is not a message")
}

func (a *removingAgent) HandleRemoval(_ context.Context, _ string, items []buyer.Requirement, restore bool, _ eligibility.Qualification, events buyer.Events) (*buyer.TurnResponse, error) {
	a.items, a.restore = items, restore
	if a.err != nil {
		return nil, a.err
	}
	turn := buyer.TurnResponse{Reply: "Saqué esa condición. Ahora hay 2 avisos.", Requirements: []buyer.Requirement{{Type: "neighborhood", Value: "palermo"}}}
	events.Results(turn)
	events.Reply(turn.Reply)
	return &turn, nil
}

func TestHandlerRoutesRemovalAndRestoreAndStreamsTheTurn(t *testing.T) {
	light := []buyer.Requirement{{Type: "natural_light", Value: "high"}}
	for _, tc := range []struct {
		body    string
		restore bool
	}{
		{`{"session_id":"s","remove":[{"type":"natural_light","value":"high"}]}`, false},
		{`{"session_id":"s","restore":[{"type":"natural_light","value":"high"}]}`, true},
	} {
		agent := &removingAgent{}
		handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
		request := httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(tc.body))
		request.Header.Set("Accept", "application/x-ndjson")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusOK || !slices.Equal(agent.items, light) || agent.restore != tc.restore {
			t.Fatalf("%s: got %d, items %v restore %v: %s", tc.body, response.Code, agent.items, agent.restore, response.Body.String())
		}
		var got []string
		for _, e := range streamEvents(t, response.Body.String()) {
			got = append(got, fmt.Sprint(e["type"]))
		}
		if !slices.Equal(got, []string{"results", "reply", "done"}) {
			t.Fatalf("%s: stream %v", tc.body, got)
		}
	}
}

func TestHandlerRejectsMixedOrStaleRemovals(t *testing.T) {
	for _, tc := range []struct {
		body   string
		err    error
		status int
		code   string
	}{
		{`{"session_id":"s","message":"hola","remove":[{"type":"natural_light","value":"high"}]}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","answer":{"question_id":"q1"},"remove":[{"type":"natural_light","value":"high"}]}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"remove":[{"type":"natural_light","value":"high"}]}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","remove":[{"type":"natural_light","value":"high"}],"restore":[{"type":"balcony","value":"yes"}]}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","remove":[{"type":"natural_light","value":"high"}]}`, buyer.ErrStaleRequirement, http.StatusConflict, "stale"},
		{`{"session_id":"s","restore":[{"type":"natural_light","value":"high"}]}`, buyer.ErrLastNeighborhood, http.StatusConflict, "last_neighborhood"},
		{`{"session_id":"s","remove":[{"type":"natural_light","value":"high"}]}`, buyer.ErrPendingClarification, http.StatusConflict, "pending_clarification"},
	} {
		agent := &removingAgent{err: tc.err}
		handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(tc.body)))
		var body errorBody
		_ = json.NewDecoder(response.Body).Decode(&body)
		if response.Code != tc.status || body.Code != tc.code || body.Error == "" {
			t.Fatalf("%s: got %d %+v", tc.body, response.Code, body)
		}
		if tc.err == nil && agent.items != nil {
			t.Fatalf("%s: an invalid request reached the agent", tc.body)
		}
	}
}

// askingAgent records the question about a card it was asked and streams the
// answer as the buyer agent does: no new ranking, only the reply.
type askingAgent struct {
	noQuestions
	sessionID, listingID, question string
	err                            error
}

func (a *askingAgent) HandleMessage(context.Context, string, string, eligibility.Qualification, buyer.Events) (*buyer.TurnResponse, error) {
	return nil, errors.New("a question about a card is not a search")
}

func (a *askingAgent) AskAboutListing(_ context.Context, sessionID, listingID, question string, events buyer.Events) (*buyer.TurnResponse, error) {
	a.sessionID, a.listingID, a.question = sessionID, listingID, question
	if a.err != nil {
		return nil, a.err
	}
	turn := buyer.TurnResponse{Reply: "**Depende de la inmobiliaria.**\nEl aviso dice «Mascotas a convenir»."}
	events.Reply(turn.Reply)
	return &turn, nil
}

func TestHandlerRoutesAQuestionAboutAListingAndStreamsTheAnswer(t *testing.T) {
	agent := &askingAgent{}
	handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	request := httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(`{"session_id":"s","listing_id":"101","message":" ¿Acepta mi perro? "}`))
	request.Header.Set("Accept", "application/x-ndjson")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || agent.sessionID != "s" || agent.listingID != "101" || agent.question != "¿Acepta mi perro?" {
		t.Fatalf("got %d, %+v: %s", response.Code, agent, response.Body.String())
	}
	var got []string
	for _, e := range streamEvents(t, response.Body.String()) {
		got = append(got, fmt.Sprint(e["type"]))
	}
	if !slices.Equal(got, []string{"reply", "done"}) {
		t.Fatalf("stream %v", got)
	}
}

func TestHandlerRejectsMixedOrStaleListingQuestions(t *testing.T) {
	for _, tc := range []struct {
		body   string
		err    error
		status int
		code   string
	}{
		{`{"session_id":"s","listing_id":"101"}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"listing_id":"101","message":"¿Tiene balcón?"}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","listing_id":"101","message":"¿Tiene balcón?","remove":[{"type":"natural_light","value":"high"}]}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","listing_id":"101","message":"¿Tiene balcón?","answer":{"question_id":"q1"}}`, nil, http.StatusBadRequest, "invalid_request"},
		{`{"session_id":"s","listing_id":"101","message":"¿Tiene balcón?"}`, buyer.ErrStaleListing, http.StatusConflict, "stale_listing"},
		{`{"session_id":"s","listing_id":"101","message":"¿Tiene balcón?"}`, buyer.ErrPendingClarification, http.StatusConflict, "pending_clarification"},
	} {
		agent := &askingAgent{err: tc.err}
		handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/messages", strings.NewReader(tc.body)))
		var body errorBody
		_ = json.NewDecoder(response.Body).Decode(&body)
		if response.Code != tc.status || body.Code != tc.code || body.Error == "" {
			t.Fatalf("%s: got %d %+v", tc.body, response.Code, body)
		}
		if tc.err == nil && agent.listingID != "" {
			t.Fatalf("%s: an invalid request reached the agent", tc.body)
		}
	}
}
