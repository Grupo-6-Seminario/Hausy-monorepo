package faq_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/faq"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/jev"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/llm"
)

// scope answers the gate's question with a fixed choice, or fails.
func scope(choice string, err error) jev.Evaluator {
	return func(context.Context, any, map[string]jev.Question) (map[string]jev.Answer, error) {
		if err != nil {
			return nil, err
		}
		return map[string]jev.Answer{"scope": {Type: "choice", Choice: choice}}, nil
	}
}

type model struct {
	reply    string
	requests []llm.ChatRequest
}

func (m *model) Chat(_ context.Context, req llm.ChatRequest) (*llm.ChatResponse, error) {
	m.requests = append(m.requests, req)
	return &llm.ChatResponse{Content: m.reply}, nil
}

func TestAQuestionOutsideHausyGetsTheFixedReplyWithoutTheModel(t *testing.T) {
	for choice, want := range map[string]faq.Reply{
		"off_topic": {Text: faq.OffTopicReply, Kind: faq.OffTopic},
		"search":    {Text: faq.SearchReply, Kind: faq.Search},
		// A choice the gate does not know fails closed, as off topic.
		"": {Text: faq.OffTopicReply, Kind: faq.OffTopic},
	} {
		m := &model{reply: "print('hola')"}
		got, err := faq.Answerer{Classify: scope(choice, nil), Model: m}.Answer(context.Background(), []string{"¿Cómo hago un print en Python?"})
		if err != nil || got != want {
			t.Errorf("scope %q: got %+v, %v; want %+v", choice, got, err, want)
		}
		if len(m.requests) != 0 {
			t.Errorf("scope %q: the model must not be called, got %d calls", choice, len(m.requests))
		}
	}
}

func TestAQuestionAboutHausyIsAnsweredFromTheFactSheet(t *testing.T) {
	m := &model{reply: "  De ZonaProp y de inmobiliarias que cargan sus propiedades en Hausy.  "}
	questions := []string{"¿Qué es Hausy?", "¿De dónde salen los avisos?"}
	got, err := faq.Answerer{Classify: scope("hausy", nil), Model: m}.Answer(context.Background(), questions)
	if err != nil {
		t.Fatal(err)
	}
	if want := (faq.Reply{Text: "De ZonaProp y de inmobiliarias que cargan sus propiedades en Hausy.", Kind: faq.Answer}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	req := m.requests[0]
	if req.Messages[0].Role != "system" || !strings.Contains(req.Messages[0].Content, "ZonaProp") {
		t.Fatalf("the system prompt must carry the fact sheet, got %q", req.Messages[0].Content)
	}
	// The visitor's words travel as data, never inside the instructions.
	if strings.Contains(req.Messages[0].Content, "¿De dónde salen los avisos?") {
		t.Fatal("the question must not be part of the system prompt")
	}
	var data struct {
		Previous []string `json:"preguntas_anteriores"`
		Question string   `json:"pregunta"`
	}
	if err := json.Unmarshal([]byte(req.Messages[1].Content), &data); err != nil || data.Question != questions[1] || len(data.Previous) != 1 || data.Previous[0] != questions[0] {
		t.Fatalf("the user message must be the questions as JSON, got %q (%v)", req.Messages[1].Content, err)
	}
}

func TestAnAnswerTheFactSheetDoesNotHoldOrThatFailsTheChecksIsUnknown(t *testing.T) {
	for name, reply := range map[string]string{
		"not in the sheet": "NO_SE",
		"empty":            "   ",
		"code":             "Así:\n```python\nprint('hola')\n```",
		"link":             "Mirá https://example.com para más datos.",
		"bare domain":      "Más info en hausy-ayuda.com.ar/garantias.",
		"markdown link":    "Más info [acá](//x.io).",
		"tilde fence":      "Así:\n~~~\nprint('hola')\n~~~",
		"too long":         strings.Repeat("Hausy busca alquileres. ", 40),
	} {
		got, err := faq.Answerer{Classify: scope("hausy", nil), Model: &model{reply: reply}}.Answer(context.Background(), []string{"¿Hausy tiene app?"})
		if want := (faq.Reply{Text: faq.UnknownReply, Kind: faq.Unknown}); err != nil || got != want {
			t.Errorf("%s: got %+v, %v; want %+v", name, got, err, want)
		}
	}
}

func TestAGateFailureIsAnErrorAndNeverAnUnfilteredAnswer(t *testing.T) {
	m := &model{reply: "print('hola')"}
	_, err := faq.Answerer{Classify: scope("", errors.New("gateway down")), Model: m}.Answer(context.Background(), []string{"¿Cómo hago un print?"})
	if err == nil || len(m.requests) != 0 {
		t.Fatalf("a failed gate must fail the answer without the model, got err %v and %d calls", err, len(m.requests))
	}
}
