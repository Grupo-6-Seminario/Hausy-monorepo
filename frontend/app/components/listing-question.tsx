'use client';

import { ArrowUp, ArrowUpRight } from 'lucide-react';
import {
  createContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';

import type { Listing, Qualification } from '@/lib/types';

// What a card shows of its latest question to Hausy.
export interface ListingAnswer {
  pending: boolean;
  // The answer's short form, its first line; null until it is written.
  verdict: string | null;
}

// Asking Hausy about one card. The conversation provides it; a page without
// one offers no question.
export interface ListingQuestionsValue {
  // A turn is running: a question would cut it short.
  busy: boolean;
  // By the listing's stable id.
  answers: Map<string, ListingAnswer>;
  ask: (listing: Listing, question: string, street: string) => void;
  showAnswer: (listingId: string) => void;
}

export const ListingQuestions = createContext<ListingQuestionsValue | null>(null);

// The answer's short form: the bold that opens it, or else its first line.
export function verdictOf(reply: string): string | null {
  const line = reply
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean);
  if (!line) return null;
  return line.match(/^\*\*(.+?)\*\*/)?.[1] ?? line.replaceAll('**', '');
}

const petQuestion: Record<string, string> = {
  dog: '¿Acepta mi perro?',
  cat: '¿Acepta mi gato?',
};

// Up to three questions worth asking, first what the card leaves open: a pet
// the ad does not settle, requirements it does not publish, the expenses;
// then common ones the card does not answer already.
export function suggestedQuestions(listing: Listing, declared: Qualification = {}): string[] {
  const { eligibility, expenses } = listing;
  const balcony = listing.matched?.some((attribute) => attribute.value.startsWith('balcon'));
  const pet = declared.pets?.find((value) => value !== 'none');
  const petOpen = pet && !eligibility?.met?.some((rule) => rule.fact === 'pets');
  return [
    petOpen ? (petQuestion[pet] ?? '¿Acepta mascotas?') : null,
    eligibility?.state === 'unknown' && !eligibility.conditions?.length
      ? '¿Qué requisitos pide?'
      : null,
    expenses?.amount == null ? '¿Cuánto son las expensas?' : '¿Cuánto pago por mes?',
    balcony ? null : '¿Tiene balcón?',
    '¿Está amueblado?',
  ]
    .filter((question) => question !== null)
    .slice(0, 3);
}

interface ListingQuestionProps {
  id: string;
  open: boolean;
  street: string;
  suggestions: string[];
  busy: boolean;
  answer?: ListingAnswer;
  onAsk: (question: string) => void;
  onClose: () => void;
  onShowAnswer: () => void;
}

/**
 * The card's question to Hausy: a labeled field with suggestions that opens
 * under the card's actions, and, once asked, the answer's short form with a
 * way back to the whole answer in the conversation.
 */
export function ListingQuestion({
  id,
  open,
  street,
  suggestions,
  busy,
  answer,
  onAsk,
  onClose,
  onShowAnswer,
}: ListingQuestionProps) {
  return (
    <>
      {/* Opens to its measured height: grid rows animate where height cannot. */}
      <div id={id} className="listing-question" data-open={open ? '' : undefined}>
        <div>
          {open ? (
            <QuestionForm
              inputId={`${id}-field`}
              street={street}
              suggestions={suggestions}
              busy={busy}
              onAsk={onAsk}
              onClose={onClose}
            />
          ) : null}
        </div>
      </div>
      {answer && (answer.pending || answer.verdict) && !open ? (
        <p className="listing-answer">
          {answer.pending ? (
            <span className="listing-answer-reading">Hausy está leyendo el aviso…</span>
          ) : (
            <>
              <span>
                Hausy: <strong>{answer.verdict}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={onShowAnswer}>
                Ver respuesta{' '}
                <span className="sr-only">sobre {street}</span>
              </button>
            </>
          )}
        </p>
      ) : null}
    </>
  );
}

/**
 * Under an answer about a card: back to the card, the card's own way to the
 * advertiser and, while the phone's sheet shows the answer alone, the rest of
 * the conversation.
 */
export function AnswerActions({
  contact,
  viewing,
  onBack,
  onContact,
  onShowAll,
}: {
  // The card's contact action, as it names it ("Consultar", "Ver en Zonaprop").
  contact: string | null;
  viewing: boolean;
  onBack: () => void;
  onContact: () => void;
  onShowAll: () => void;
}) {
  return (
    <div className="answer-actions">
      <button type="button" onClick={onBack}>
        Volver a la propiedad
      </button>
      {contact ? (
        <button type="button" onClick={onContact}>
          {contact}
          {/* Only an inquiry stays on the page. */}
          {contact === 'Consultar' ? null : (
            <>
              <ArrowUpRight aria-hidden="true" />
              <span className="sr-only">(se abre en otra pestaña)</span>
            </>
          )}
        </button>
      ) : null}
      {viewing ? (
        <button type="button" className="answer-actions-quiet" onClick={onShowAll}>
          Ver toda la conversación
        </button>
      ) : null}
    </div>
  );
}

function QuestionForm({
  inputId,
  street,
  suggestions,
  busy,
  onAsk,
  onClose,
}: {
  inputId: string;
  street: string;
  suggestions: string[];
  busy: boolean;
  onAsk: (question: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => fieldRef.current?.focus(), []);

  // Escape from inside closes it, before the phone's sheet can take it.
  useEffect(() => {
    const body = bodyRef.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof Node)) return;
      if (!body?.contains(event.target)) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const submit = (event: { preventDefault(): void }) => {
    event.preventDefault();
    const question = text.trim();
    if (question && !busy) onAsk(question);
  };

  return (
    <div ref={bodyRef} className="listing-question-body">
      <form onSubmit={submit}>
        <label htmlFor={inputId}>Preguntale a Hausy sobre {street}</label>
        <div className="listing-question-field">
          <input
            ref={fieldRef}
            id={inputId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Escribí tu pregunta"
            enterKeyHint="send"
            autoComplete="off"
            // POST /api/messages refuses a longer message.
            maxLength={1000}
          />
          <button type="submit" aria-label="Enviar pregunta" disabled={busy || !text.trim()}>
            <ArrowUp aria-hidden="true" />
          </button>
        </div>
      </form>
      <fieldset className="listing-question-suggestions">
        <legend className="sr-only">Preguntas sugeridas</legend>
        {suggestions.map((question) => (
          <button key={question} type="button" disabled={busy} onClick={() => onAsk(question)}>
            {question}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
