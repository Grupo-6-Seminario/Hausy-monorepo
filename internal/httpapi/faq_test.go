package httpapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/agency"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/auth"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/faq"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/httpapi"
)

type recordingFAQ struct {
	asked [][]string
	err   error
}

func (f *recordingFAQ) Answer(_ context.Context, questions []string) (faq.Reply, error) {
	f.asked = append(f.asked, questions)
	return faq.Reply{Text: "De ZonaProp.", Kind: faq.Answer}, f.err
}

func faqHandler(answerer httpapi.FAQ, options ...httpapi.Option) http.Handler {
	options = append(options, httpapi.WithFAQ(answerer))
	return httpapi.NewHandler(&recordingAgent{}, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil, options...)
}

func post(handler http.Handler, path, body, client string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	if client != "" {
		request.Header.Set("X-Forwarded-For", client)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func errorCode(t *testing.T, response *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct{ Code string }
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode %q: %v", response.Body.String(), err)
	}
	return body.Code
}

func TestFAQAnswersTheTrimmedQuestions(t *testing.T) {
	answerer := &recordingFAQ{}
	response := post(faqHandler(answerer), "/api/faq", `{"session_id":"s","questions":["  ¿Qué es Hausy? ","¿De dónde salen los avisos?"]}`, "")
	if response.Code != http.StatusOK {
		t.Fatalf("status %d: %s", response.Code, response.Body)
	}
	if got := answerer.asked; len(got) != 1 || !slices.Equal(got[0], []string{"¿Qué es Hausy?", "¿De dónde salen los avisos?"}) {
		t.Fatalf("answerer got %q", got)
	}
	var reply faq.Reply
	if err := json.Unmarshal(response.Body.Bytes(), &reply); err != nil || reply != (faq.Reply{Text: "De ZonaProp.", Kind: faq.Answer}) {
		t.Fatalf("body %s (%v)", response.Body, err)
	}
}

func TestFAQRefusesQuestionsItWillNotSendToTheModel(t *testing.T) {
	for name, tc := range map[string]struct{ body, code string }{
		"no session":     {`{"questions":["¿Qué es Hausy?"]}`, "invalid_request"},
		"no question":    {`{"session_id":"s","questions":[]}`, "invalid_request"},
		"blank":          {`{"session_id":"s","questions":["   "]}`, "invalid_request"},
		"five":           {`{"session_id":"s","questions":["a","b","c","d","e"]}`, "invalid_request"},
		"over 400":       {`{"session_id":"s","questions":["` + strings.Repeat("ñ", 401) + `"]}`, "too_long"},
		"an old is long": {`{"session_id":"s","questions":["` + strings.Repeat("a", 401) + `","¿Qué es Hausy?"]}`, "too_long"},
	} {
		answerer := &recordingFAQ{}
		response := post(faqHandler(answerer), "/api/faq", tc.body, "")
		if response.Code != http.StatusBadRequest || errorCode(t, response) != tc.code || len(answerer.asked) != 0 {
			t.Errorf("%s: status %d, body %s, model asked %d times", name, response.Code, response.Body, len(answerer.asked))
		}
	}
	// 400 characters is still a question.
	answerer := &recordingFAQ{}
	if response := post(faqHandler(answerer), "/api/faq", `{"session_id":"s","questions":["`+strings.Repeat("ñ", 400)+`"]}`, ""); response.Code != http.StatusOK {
		t.Fatalf("400 characters must pass, got %d", response.Code)
	}
}

func TestFAQFailureIsAnUnavailableAgent(t *testing.T) {
	response := post(faqHandler(&recordingFAQ{err: errors.New("gateway down")}), "/api/faq", `{"session_id":"s","questions":["¿Qué es Hausy?"]}`, "")
	if response.Code != http.StatusBadGateway || errorCode(t, response) != "agent_unavailable" {
		t.Fatalf("status %d, body %s", response.Code, response.Body)
	}
}

// The search chat and the FAQ share one budget per client: every turn counts,
// a removal too (ranking again asks the evidence matcher), and another client
// has its own budget.
func TestModelRequestsShareOneBudgetPerClient(t *testing.T) {
	handler := faqHandler(&recordingFAQ{}, httpapi.WithRateLimit(2, time.Minute))
	message := `{"session_id":"chat","message":"Busco en Palermo"}`
	question := `{"session_id":"faq","questions":["¿Qué es Hausy?"]}`
	if r := post(handler, "/api/messages", message, "203.0.113.7"); r.Code != http.StatusOK {
		t.Fatalf("first request: %d", r.Code)
	}
	post(handler, "/api/messages", `{"session_id":"chat","remove":[{"type":"neighborhood","value":"palermo"}]}`, "203.0.113.7")
	for _, path := range []string{"/api/faq", "/api/messages"} {
		body := map[string]string{"/api/faq": question, "/api/messages": message}[path]
		r := post(handler, path, body, "203.0.113.7")
		if r.Code != http.StatusTooManyRequests || errorCode(t, r) != "rate_limited" || r.Header().Get("Retry-After") == "" {
			t.Fatalf("%s over budget: status %d, Retry-After %q, body %s", path, r.Code, r.Header().Get("Retry-After"), r.Body)
		}
	}
	if r := post(handler, "/api/faq", question, "198.51.100.4"); r.Code != http.StatusOK {
		t.Fatalf("another client must have its own budget, got %d", r.Code)
	}
}

func TestOneFAQSessionAsksAtMostTenQuestions(t *testing.T) {
	handler := faqHandler(&recordingFAQ{})
	for i := range 10 {
		if r := post(handler, "/api/faq", `{"session_id":"s","questions":["¿Qué es Hausy?"]}`, ""); r.Code != http.StatusOK {
			t.Fatalf("question %d: %d", i+1, r.Code)
		}
	}
	if r := post(handler, "/api/faq", `{"session_id":"s","questions":["¿Qué es Hausy?"]}`, ""); r.Code != http.StatusTooManyRequests || errorCode(t, r) != "rate_limited" {
		t.Fatalf("the eleventh question: status %d, body %s", r.Code, r.Body)
	}
	if r := post(handler, "/api/faq", `{"session_id":"other","questions":["¿Qué es Hausy?"]}`, ""); r.Code != http.StatusOK {
		t.Fatalf("another session: %d", r.Code)
	}
}

func TestASearchMessageHasALengthLimit(t *testing.T) {
	agent := &recordingAgent{}
	handler := httpapi.NewHandler(agent, auth.NewLocal(auth.NewMemoryStore()), agency.NewMemoryCatalog(), nil)
	r := post(handler, "/api/messages", `{"session_id":"s","message":"`+strings.Repeat("a", 1001)+`"}`, "")
	if r.Code != http.StatusBadRequest || errorCode(t, r) != "too_long" || agent.message != "" {
		t.Fatalf("status %d, body %s, agent got %d chars", r.Code, r.Body, len(agent.message))
	}
}
