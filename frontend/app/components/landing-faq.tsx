'use client';

import { ArrowUp, MessageCircleQuestionMark, Plus, Search } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/utils';

const faqs: readonly (readonly [question: string, answer: string])[] = [
  [
    '¿Qué es Hausy?',
    'Un buscador de alquileres en CABA. Le contás con tus palabras qué buscás y te muestra avisos publicados, ordenados según si podés alquilarlos con tu garantía y tus ingresos.',
  ],
  [
    '¿De dónde salen los avisos?',
    'De ZonaProp y de inmobiliarias que cargan sus propiedades en Hausy. Los avisos de ZonaProp enlazan al original, así confirmás precio y disponibilidad con quien lo publica.',
  ],
  [
    '¿Cómo sabe Hausy si puedo alquilar un depto?',
    'Compara lo que declarás (garantía, rango de ingresos y mascotas) con los requisitos que publica cada aviso. Si el aviso no publica requisitos, te lo decimos en vez de suponer que podés.',
  ],
  [
    '¿Qué hacen con mis datos?',
    'Lo que declarás se guarda en tu dispositivo y viaja con cada búsqueda, para calcular qué avisos podés alquilar. Si iniciás sesión, lo guardamos en tu cuenta. Ninguna inmobiliaria lo ve hasta que le mandás una consulta.',
  ],
  [
    '¿Cuánto cuesta?',
    'Buscar es gratis. Estamos evaluando un plan pago para quien haga muchas consultas por mes.',
  ],
];

const otherQuestion = '¿Tenés otra pregunta?';

const suggestions = [
  '¿Hausy le escribe a la inmobiliaria por mí?',
  '¿Qué significa «depende de tus ingresos»?',
  '¿Qué es un seguro de caución?',
];

const maxLength = 400;
// POST /api/faq takes the visitor's three previous questions plus the new one.
const previousQuestions = 3;

const unavailable = 'No pude responder. Probá de nuevo.';
const rateLimited = 'Hiciste muchas preguntas seguidas. Probá en un rato.';

const replyKinds = ['answer', 'unknown', 'off_topic', 'search'] as const;

type Outcome =
  | { kind: (typeof replyKinds)[number]; text: string }
  | { kind: 'error'; text: string };

type Entry = { id: number; question: string; outcome: Outcome | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseReply(body: unknown): Outcome | null {
  if (!isRecord(body) || typeof body.reply !== 'string' || body.reply.trim() === '') return null;
  const kind = replyKinds.find((k) => k === body.kind);
  return kind ? { kind, text: body.reply } : null;
}

function errorText(body: unknown): string | null {
  return isRecord(body) && typeof body.error === 'string' && body.error.trim() !== ''
    ? body.error
    : null;
}

// One page load is one FAQ session for the backend's rate limit and logs.
let sessionId: string | undefined;

async function ask(questions: string[]): Promise<Outcome> {
  sessionId ??= crypto.randomUUID();
  try {
    const response = await fetch('/api/faq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId, questions }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return parseReply(body) ?? { kind: 'error', text: unavailable };
    if (response.status === 429) return { kind: 'error', text: errorText(body) ?? rateLimited };
    // A refused question, or a chat that is off (503), says why in the body.
    if (response.status === 400 || response.status === 503)
      return { kind: 'error', text: errorText(body) ?? unavailable };
  } catch {
    // A network failure reads the same as the backend being unavailable.
  }
  return { kind: 'error', text: unavailable };
}

function Item({
  question,
  open,
  onToggle,
  icon,
  children,
}: {
  question: string;
  open: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <li className="faq-item" data-open={open ? '' : undefined}>
      <h3>
        <button
          type="button"
          className="faq-row"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
        >
          {icon}
          <span className="faq-question">{question}</span>
          <Plus className="faq-toggle" aria-hidden="true" />
        </button>
      </h3>
      <section id={id} className="faq-panel" aria-label={question} inert={!open}>
        <div>{children}</div>
      </section>
    </li>
  );
}

function Composer({
  busy,
  focusOnOpen,
  onSend,
}: {
  busy: boolean;
  focusOnOpen: boolean;
  onSend: (question: string) => void;
}) {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const over = text.length > maxLength;
  const counted = text.length > maxLength - 80;
  const blocked = busy || over || text.trim() === '';

  useEffect(() => {
    if (!focusOnOpen) return;
    // After the panel has opened, so the page does not scroll mid-animation;
    // then the field comes into view, which on a phone is below the fold.
    const timer = setTimeout(() => {
      const field = input.current;
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 240);
    return () => clearTimeout(timer);
  }, [focusOnOpen]);

  return (
    <form
      className="faq-composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked) return;
        onSend(text.trim());
        setText('');
      }}
    >
      <div className="faq-field" data-over={over ? '' : undefined}>
        <label className="sr-only" htmlFor={`${id}-input`}>
          Tu pregunta
        </label>
        <input
          ref={input}
          id={`${id}-input`}
          value={text}
          placeholder="Tu pregunta sobre Hausy"
          autoComplete="off"
          aria-describedby={counted ? id : undefined}
          aria-invalid={over || undefined}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="faq-send" aria-label="Enviar pregunta" disabled={blocked}>
          <ArrowUp aria-hidden="true" />
        </button>
      </div>
      {counted ? (
        <p id={id} className="faq-counter" data-over={over ? '' : undefined}>
          {over ? `Acortala a ${maxLength} caracteres · ` : null}
          {text.length}/{maxLength}
        </p>
      ) : null}
    </form>
  );
}

function Thread({ entries, onSearch }: { entries: Entry[]; onSearch: (text: string) => void }) {
  const log = useRef<HTMLOListElement>(null);
  // The newest exchange stays in view inside the thread, without moving the page.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries]);
  return (
    <ol ref={log} className="faq-thread" role="log" aria-live="polite" aria-label="Conversación con Hausy">
      {entries.map(({ id, question, outcome }) => (
        <li key={id}>
          <p className="faq-asked">{question}</p>
          <div className="faq-answer" aria-busy={outcome === null}>
            <span className="faq-answer-by">Hausy</span>
            {outcome ? (
              <>
                <p data-kind={outcome.kind}>{outcome.text}</p>
                {outcome.kind === 'search' ? (
                  <button type="button" className="faq-search-this" onClick={() => onSearch(question)}>
                    <Search aria-hidden="true" />
                    Buscar esto
                  </button>
                ) : null}
              </>
            ) : (
              <p className="faq-pending">Buscando en lo que sé de Hausy…</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Chat({ open, onSearch }: { open: boolean; onSearch: (text: string) => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const busy = entries.some((entry) => entry.outcome === null);

  async function send(question: string) {
    const id = entries.length;
    const questions = [...entries.slice(-previousQuestions).map((e) => e.question), question];
    setEntries((all) => [...all, { id, question, outcome: null }]);
    const outcome = await ask(questions);
    setEntries((all) => all.map((e) => (e.id === id ? { ...e, outcome } : e)));
  }

  return (
    <div className="faq-chat">
      {entries.length ? (
        <Thread entries={entries} onSearch={onSearch} />
      ) : (
        <ul className="faq-suggest" aria-label="Preguntas sugeridas">
          {suggestions.map((s) => (
            <li key={s}>
              <button type="button" onClick={() => void send(s)}>
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Composer busy={busy} focusOnOpen={open} onSend={(q) => void send(q)} />
    </div>
  );
}

/**
 * "Preguntas frecuentes": five fixed answers and a sixth item that opens a
 * small chat asking Hausy's AI about Hausy. A question that is really a
 * search goes back to the landing's composer through onSearch.
 */
export function LandingFaq({ onSearch }: { onSearch: (text: string) => void }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const chatIndex = faqs.length;
  const chatOpen = open.has(chatIndex);
  // The chat mounts on first open, so until then the page's only text field
  // is the search composer; afterwards it keeps its thread while closed.
  const [chatMounted, setChatMounted] = useState(false);

  function toggle(index: number) {
    if (index === chatIndex) setChatMounted(true);
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }

  return (
    <section className="landing-section landing-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Preguntas frecuentes</h2>
      <ul className="faq-list">
        {faqs.map(([question, answer], index) => (
          <Item key={question} question={question} open={open.has(index)} onToggle={() => toggle(index)}>
            <p className="faq-text">{answer}</p>
          </Item>
        ))}
        <Item
          question={otherQuestion}
          icon={<MessageCircleQuestionMark className="faq-other-icon" aria-hidden="true" />}
          open={chatOpen}
          onToggle={() => toggle(chatIndex)}
        >
          {chatMounted ? <Chat open={chatOpen} onSearch={onSearch} /> : null}
        </Item>
      </ul>
    </section>
  );
}
