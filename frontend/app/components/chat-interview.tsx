'use client';

import { Check, Plus } from 'lucide-react';
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import type { EligibilityFact } from '@/lib/eligibility-facts';
import type { Qualification } from '@/lib/types';
import { prefersReducedMotion } from '@/lib/utils';

import { optionLabel, questions, situationPhrase } from './situation-interview';

// What a chip calls each fact; the catalog's labels read as questions.
const chipNames: Record<string, string> = {
  guarantee: 'Garantía',
  income_documented: 'Ingresos comprobables',
  income_band: 'Ingreso mensual',
  pets: 'Mascotas',
};

export const interviewOrder = Object.keys(questions);

const ADVANCE_MS = 180;

const declaredOnly = (q: Qualification) =>
  Object.fromEntries(
    Object.entries(q).filter(([, values]) => values.length > 0),
  );

interface ChatInterviewProps {
  facts: EligibilityFact[];
  // The facts to ask, in order: the whole interview, or one from its chip.
  ask: string[];
  // The answers it starts from: what is declared now.
  initial: Qualification;
  // 'chat' is a turn in the conversation; 'edge' sits above the phone's
  // composer, so it is answered with the sheet folded.
  layout: 'chat' | 'edge';
  // Something is saved, so it offers to delete it.
  saved: boolean;
  onDone: (qualification: Qualification) => void;
  // "Ahora no" or Escape before any answer: nothing changes.
  onSkip: () => void;
  onClear: () => void;
  // Where focus left inside goes when it closes: the situation line.
  returnFocus: RefObject<HTMLElement | null>;
}

/**
 * The Entrevista breve as Hausy asks it after the results: one question at a
 * time, each answer moving on by itself. The results search again once, when
 * it ends.
 */
export function ChatInterview({
  facts,
  ask,
  initial,
  layout,
  saved,
  onDone,
  onSkip,
  onClear,
  returnFocus,
}: ChatInterviewProps) {
  const steps = ask.flatMap((name) => facts.find((f) => f.name === name) ?? []);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Qualification>(initial);
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const askRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();

  function finish(next: Qualification) {
    window.clearTimeout(timer.current);
    const kept = declaredOnly(next);
    // Leaving out the last declared answer clears it, rather than skipping.
    if (
      Object.keys(kept).length === 0 &&
      Object.keys(declaredOnly(initial)).length === 0
    ) {
      onSkip();
    } else onDone(kept);
  }

  // "Ahora no" before any answer; once something is answered, it keeps it.
  function leave() {
    if (step === 0) onSkip();
    else finish(answers);
  }
  const escape = useEffectEvent(leave);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Escape from inside leaves, before the phone's sheet can take it.
  useEffect(() => {
    const section = sectionRef.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof Node)) return;
      if (!section?.contains(event.target)) return;
      event.preventDefault();
      escape();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  // A layout cleanup runs while the section is still in the page, so it can
  // tell whether focus was inside it.
  useLayoutEffect(() => {
    const section = sectionRef.current;
    return () => {
      if (section?.contains(document.activeElement)) {
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- The situation line as it is when the interview closes, on purpose.
        returnFocus.current?.focus({ preventScroll: true });
      }
    };
  }, [returnFocus]);

  // Each question takes focus and slides in; in the conversation, the log
  // scrolls just enough to show it.
  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    const section = sectionRef.current;
    const log = section?.closest('.conversation-log');
    if (section && log) {
      const hidden =
        section.getBoundingClientRect().bottom -
        log.getBoundingClientRect().bottom;
      if (hidden > 0) log.scrollBy?.({ top: hidden + 16 });
    }
    if (step === 0) return;
    askRef.current?.animate?.(
      prefersReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateX(16px)' },
            { opacity: 1, transform: 'none' },
          ],
      { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
  }, [step]);

  const fact = steps[step];
  if (!fact) return null;
  const declared = answers[fact.name] ?? [];
  // Only income can be left out on purpose, as the backend's bands allow.
  const options = [
    ...fact.choices.map((c) => ({
      value: c.value,
      label: optionLabel(fact, c),
    })),
    ...(fact.name === 'income_band'
      ? [{ value: '', label: 'Prefiero no decir' }]
      : []),
  ];

  function answer(value: string) {
    const next = { ...answers, [fact.name]: value ? [value] : [] };
    setAnswers(next);
    window.clearTimeout(timer.current);
    // The check lands before the next question replaces it.
    timer.current = window.setTimeout(() => {
      if (step === steps.length - 1) finish(next);
      else setStep((s) => s + 1);
    }, ADVANCE_MS);
  }

  const answeredHere = steps.slice(0, step);
  return (
    <section
      ref={sectionRef}
      className="chat-interview"
      data-layout={layout}
      aria-labelledby={id}
    >
      {layout === 'chat' && steps.length > 1 ? (
        <p className="chat-interview-intro">
          Para separar en cuáles calificás, necesito unos datos tuyos.
        </p>
      ) : null}
      {layout === 'chat'
        ? answeredHere.map((done) => {
            const value = answers[done.name]?.[0];
            const choice = done.choices.find((c) => c.value === value);
            return (
              <div key={done.name} className="chat-interview-answered">
                <p>{questions[done.name]}</p>
                <p className="message-bubble">
                  {choice ? optionLabel(done, choice) : 'Prefiero no decir'}
                </p>
              </div>
            );
          })
        : null}
      <div ref={askRef} className="chat-interview-ask">
        <h2 id={id} ref={headingRef} tabIndex={-1}>
          {questions[fact.name]}
        </h2>
        <fieldset className="chat-interview-options" aria-labelledby={id}>
          {options.map((option) => {
            const pressed = option.value
              ? declared.includes(option.value)
              : fact.name in answers && declared.length === 0;
            return (
              <button
                key={option.value || 'undeclared'}
                type="button"
                aria-pressed={pressed}
                onClick={() => answer(option.value)}
              >
                {option.label}
                <Check aria-hidden="true" />
              </button>
            );
          })}
        </fieldset>
        <div className="chat-interview-meta">
          {steps.length > 1 ? (
            <span>
              {step + 1} de {steps.length}
            </span>
          ) : null}
          {saved ? (
            <button type="button" onClick={onClear}>
              Borrar mis datos
            </button>
          ) : (
            <span>Queda en este dispositivo</span>
          )}
          <button
            type="button"
            className="chat-interview-skip"
            onClick={leave}
          >
            {step === 0 ? 'Ahora no' : 'Dejar acá'}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * The declared situation as chips beside the search's: each one asks its
 * question again. While nothing is being asked, the missing ones stay as
 * dashed chips, so the interview is never more than a tap away.
 */
export function SituationChips({
  facts,
  qualification,
  asking,
  onAsk,
}: {
  facts: EligibilityFact[];
  qualification: Qualification;
  asking: boolean;
  onAsk: (fact: string) => void;
}) {
  return facts.map((fact) => {
    const name = chipNames[fact.name];
    if (!name) return null;
    const phrase = situationPhrase(qualification, fact);
    if (phrase) {
      const label = phrase[0].toUpperCase() + phrase.slice(1);
      return (
        <li key={fact.name}>
          <button
            type="button"
            className="criterion situation-chip"
            aria-label={`${label}, cambiar ${name.toLowerCase()}`}
            onClick={() => onAsk(fact.name)}
          >
            <span className="situation-chip-dot" aria-hidden="true" />
            {label}
          </button>
        </li>
      );
    }
    if (asking) return null;
    return (
      <li key={fact.name}>
        <button
          type="button"
          className="criterion situation-chip"
          data-missing=""
          aria-label={`Sumar ${name.toLowerCase()}`}
          onClick={() => onAsk(fact.name)}
        >
          <Plus aria-hidden="true" />
          {name}
        </button>
      </li>
    );
  });
}

// How many chips SituationChips shows for these facts.
export function situationChipCount(
  facts: EligibilityFact[],
  qualification: Qualification,
  asking: boolean,
) {
  return facts.filter(
    (fact) =>
      chipNames[fact.name] && (!asking || situationPhrase(qualification, fact)),
  ).length;
}
