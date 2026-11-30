package httpapi

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/faq"
)

// FAQ answers the landing chat's questions; faq.Answerer fits.
type FAQ interface {
	Answer(ctx context.Context, questions []string) (faq.Reply, error)
}

type options struct {
	faq       FAQ
	perClient *limiter
}

// Option configures NewHandler.
type Option func(*options)

// WithFAQ serves POST /api/faq with answerer.
func WithFAQ(answerer FAQ) Option {
	return func(o *options) { o.faq = answerer }
}

// WithRateLimit lets each client make n requests that reach a model (search
// turns and FAQ questions together) per window.
func WithRateLimit(n int, every time.Duration) Option {
	return func(o *options) { o.perClient = newLimiter(n, every) }
}

// The FAQ chat's bounds: the new question plus up to three earlier ones,
// each a short question, and ten questions per visit.
const (
	maxFAQQuestions  = 4
	maxQuestionRunes = 400
	faqPerSession    = 10
)

const tooManyRequests = "Hiciste muchas consultas seguidas. Probá de nuevo en unos minutos."

type faqRequest struct {
	SessionID string   `json:"session_id"`
	Questions []string `json:"questions"`
}

// allowModel spends one of the client's model requests, or answers 429.
func (o *options) allowModel(w http.ResponseWriter, r *http.Request) bool {
	if o.perClient == nil {
		return true
	}
	ok, retry := o.perClient.allow(clientIP(r))
	if !ok {
		setOutcome(r.Context(), "rate_limited")
		writeRateLimited(w, retry, tooManyRequests)
	}
	return ok
}

func registerFAQ(mux *http.ServeMux, o *options) {
	sessions := newLimiter(faqPerSession, time.Hour)
	mux.HandleFunc("POST /api/faq", func(w http.ResponseWriter, r *http.Request) {
		if o.faq == nil {
			writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "El chat no está disponible.", Code: "unavailable"})
			return
		}
		var input faqRequest
		if !decodeJSON(w, r, &input) {
			return
		}
		questions := make([]string, len(input.Questions))
		for i, q := range input.Questions {
			questions[i] = strings.TrimSpace(q)
			if utf8.RuneCountInString(questions[i]) > maxQuestionRunes {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "Acortá la pregunta a 400 caracteres.", Code: "too_long", Field: "questions"})
				return
			}
		}
		if input.SessionID == "" || len(questions) == 0 || len(questions) > maxFAQQuestions || slices.Contains(questions, "") {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "Escribí una pregunta.", Code: "invalid_request"})
			return
		}
		// The client's budget first: session ids are the client's to invent,
		// so only a client within budget may open a new session count.
		if !o.allowModel(w, r) {
			return
		}
		if ok, retry := sessions.allow(input.SessionID); !ok {
			setOutcome(r.Context(), "rate_limited")
			writeRateLimited(w, retry, "Llegaste al máximo de preguntas por visita. Para seguir, probá el buscador de arriba.")
			return
		}
		reply, err := o.faq.Answer(r.Context(), questions)
		if err != nil {
			setOutcome(r.Context(), "error")
			writeJSON(w, http.StatusBadGateway, errorResponse{Error: "No pude responder. Probá de nuevo.", Code: "agent_unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, reply)
	})
}
