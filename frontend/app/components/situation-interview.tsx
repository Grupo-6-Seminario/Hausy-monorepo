'use client';

import { Check, ChevronLeft } from 'lucide-react';
import {
  type PointerEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { Button } from '@/components/ui/button';
import type { EligibilityChoice, EligibilityFact } from '@/lib/eligibility-facts';
import { PHONE } from '@/lib/media';
import {
  dragVelocity,
  type DragSample,
  FLICK,
  rubberBand,
  trackDrag,
} from '@/lib/sheet-snap';
import type { Qualification } from '@/lib/types';
import { prefersReducedMotion } from '@/lib/utils';

// The Entrevista breve asks the catalog's facts in this order, one per step.
export const questions: Record<string, string> = {
  guarantee: '¿Qué garantía tenés?',
  income_documented: '¿Podés comprobar ingresos?',
  income_band: '¿Cuánto ganás por mes?',
  pets: '¿Tenés mascotas?',
};

// Shorter names where the catalog's read long on a button; values stay the
// catalog's.
const shortLabels: Record<string, string> = {
  'guarantee:propietaria': 'Propietaria',
  'guarantee:recibos_garante': 'Recibos de un garante',
  'pets:none': 'No',
};

// How an answer reads inside the one-line summary.
const phrases: Record<string, string> = {
  'guarantee:propietaria': 'garantía propietaria',
  'guarantee:caucion': 'caución',
  'guarantee:none': 'sin garantía',
  'income_documented:yes': 'ingresos comprobables',
  'income_documented:no': 'ingresos sin comprobar',
  'pets:none': 'sin mascotas',
  'pets:other': 'otra mascota',
};

// "$2.000.000 a $3.000.000" reads "$2M a $3M".
export function optionLabel(fact: EligibilityFact, choice: EligibilityChoice) {
  return (
    shortLabels[`${fact.name}:${choice.value}`] ??
    choice.label.replace(/\$(\d+)\.000\.000/g, '$$$1M')
  );
}

// situationPhrase names one declared fact as the summary reads it ("caución",
// "ingresos comprobables"), or null when nothing is declared for it.
export function situationPhrase(
  q: Qualification,
  fact: EligibilityFact,
): string | null {
  const chosen = fact.choices.filter((c) =>
    (q[fact.name] ?? []).includes(c.value),
  );
  if (chosen.length === 0) return null;
  return chosen
    .map((c) => {
      const label = optionLabel(fact, c);
      return (
        phrases[`${fact.name}:${c.value}`] ??
        label[0].toLowerCase() + label.slice(1)
      );
    })
    .join(', ');
}

// summarizeSituation names a qualification in one line, in the catalog's
// order: "Caución · ingresos comprobables · perro · $2M a $3M".
export function summarizeSituation(
  q: Qualification,
  facts: EligibilityFact[],
): string {
  const line = facts
    .flatMap((fact) => situationPhrase(q, fact) ?? [])
    .join(' · ');
  return line && line[0].toUpperCase() + line.slice(1);
}

interface SituationInterviewProps {
  open: boolean;
  facts: EligibilityFact[];
  // The answers it starts from: what is declared now.
  initial: Qualification;
  // Something is saved, so the footer offers to delete it.
  saved: boolean;
  onDone: (qualification: Qualification) => void;
  // "Saltar", Escape, a click outside, or the sheet dragged down: nothing
  // changes and every fact not answered before stays undeclared.
  onSkip: () => void;
  onClear: () => void;
  // Where focus returns when it closes: the situation line.
  returnFocus: RefObject<HTMLElement | null>;
}

const ADVANCE_MS = 180;

// The Entrevista breve: four taps, each answer moves on by itself. On a wide
// screen it opens in place under the situation line; on a phone it is a
// bottom sheet that drags down to skip. One <dialog> serves both: show() keeps
// it in the page, showModal() lifts it into the top layer with a backdrop.
export function SituationInterview({
  open,
  facts,
  initial,
  saved,
  onDone,
  onSkip,
  onClear,
  returnFocus,
}: SituationInterviewProps) {
  const steps = Object.keys(questions).flatMap((name) => {
    const fact = facts.find((f) => f.name === name);
    return fact ? [fact] : [];
  });
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Qualification>(initial);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastStep = useRef(0);
  // Opened as the phone's sheet, with a backdrop, rather than in the page.
  const modal = useRef(false);
  // The finger on the phone sheet's handle, while it drags.
  const drag = useRef<{
    id: number;
    startY: number;
    dy: number;
    active: boolean;
    samples: DragSample[];
  } | null>(null);
  const endPress = useRef(() => {});

  // Every way out drops an answer still waiting to move on.
  function skip() {
    window.clearTimeout(timer.current);
    onSkip();
  }
  const skipFromOutside = useEffectEvent(skip);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      const phone = window.matchMedia?.(PHONE).matches ?? false;
      modal.current = phone;
      if (phone) dialog.showModal();
      else dialog.show();
      headingRef.current?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      window.clearTimeout(timer.current);
      dialog.close();
      returnFocus.current?.focus({ preventScroll: true });
    }
  }, [open, returnFocus]);

  // Escape, or a press outside it (the page, or the phone sheet's backdrop),
  // skips. A dialog shown in the page gets neither from the browser.
  useEffect(() => {
    if (!open) return;
    const outside = (event: globalThis.PointerEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || !(event.target instanceof Node)) return;
      if (returnFocus.current?.contains(event.target)) return;
      const box = dialog.getBoundingClientRect();
      const inside = modal.current
        ? event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom
        : dialog.contains(event.target);
      if (!inside) skipFromOutside();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      skipFromOutside();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, returnFocus]);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      endPress.current();
    },
    [],
  );

  // Each question slides in from the side it comes from.
  useLayoutEffect(() => {
    const direction = Math.sign(step - lastStep.current);
    lastStep.current = step;
    if (!direction) return;
    headingRef.current?.focus({ preventScroll: true });
    bodyRef.current?.animate?.(
      prefersReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: `translateX(${direction * 16}px)` },
            { opacity: 1, transform: 'none' },
          ],
      { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [step]);

  const fact = steps[step];
  if (!fact) return null;
  const declared = answers[fact.name] ?? [];
  // Only income can be left out on purpose, as the backend's bands allow.
  const options = [
    ...fact.choices.map((c) => ({ value: c.value, label: optionLabel(fact, c) })),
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

  function finish(next: Qualification) {
    window.clearTimeout(timer.current);
    const declaredOnly = Object.fromEntries(
      Object.entries(next).filter(([, values]) => values.length > 0),
    );
    if (Object.keys(declaredOnly).length === 0) onSkip();
    else onDone(declaredOnly);
  }

  // The sheet follows the finger down, as the conversation sheet does; it
  // skips past a quarter of its height or on a flick, and springs back
  // otherwise.
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || !modal.current || event.button > 0) return;
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      dy: 0,
      active: false,
      samples: [{ y: event.clientY, t: event.timeStamp }],
    };
    // The window hears the press out: a quick flick leaves the handle before
    // the drag starts.
    const stop = new AbortController();
    const options = { signal: stop.signal };
    endPress.current = () => stop.abort();
    window.addEventListener('pointermove', onPointerMove, options);
    window.addEventListener('pointerup', onPointerUp, options);
    window.addEventListener('pointercancel', onPointerUp, options);
  }
  function onPointerMove(event: globalThis.PointerEvent) {
    const state = drag.current;
    const dialog = dialogRef.current;
    if (!state || state.id !== event.pointerId || !dialog) return;
    state.dy = event.clientY - state.startY;
    // A tap on a button stays a tap until the finger actually moves.
    if (!state.active) {
      if (Math.abs(state.dy) < 6) return;
      state.active = true;
      topRef.current?.setPointerCapture(event.pointerId);
      dialog.style.transition = 'none';
    }
    // Upward it resists instead of stopping dead.
    dialog.style.transform = `translateY(${rubberBand(state.dy, 0, Infinity)}px)`;
    trackDrag(state.samples, event.clientY, event.timeStamp);
  }
  function onPointerUp(event: globalThis.PointerEvent) {
    const state = drag.current;
    const dialog = dialogRef.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    endPress.current();
    if (!state.active || !dialog) return;
    dialog.style.transition = '';
    dialog.style.transform = '';
    if (
      state.dy > dialog.offsetHeight / 4 ||
      dragVelocity(state.samples) > FLICK
    ) {
      skip();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="situation-interview"
      aria-labelledby="situation-question"
      // The keydown listener above skips; the browser must not close it alone.
      onCancel={(event) => event.preventDefault()}
    >
      <div
        ref={topRef}
        className="situation-interview-top"
        onPointerDown={onPointerDown}
      >
        <span className="situation-interview-grab" aria-hidden="true" />
        <div className="situation-interview-bar">
          {step > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="situation-interview-back"
              aria-label="Pregunta anterior"
              onClick={() => {
                window.clearTimeout(timer.current);
                setStep((s) => s - 1);
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
          ) : null}
          <p className="situation-interview-progress" aria-live="polite">
            {step + 1} de {steps.length}
          </p>
          <Button type="button" variant="ghost" onClick={skip}>
            Saltar
          </Button>
        </div>
      </div>
      <div ref={bodyRef} className="situation-interview-body">
        <h2 id="situation-question" ref={headingRef} tabIndex={-1}>
          {questions[fact.name]}
        </h2>
        <fieldset
          className="situation-interview-options"
          aria-labelledby="situation-question"
        >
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
      </div>
      <div className="situation-interview-foot">
        {saved ? (
          <button
            type="button"
            className="situation-interview-clear"
            onClick={onClear}
          >
            Borrar mis datos
          </button>
        ) : (
          <p>Queda en este dispositivo</p>
        )}
        <Button type="button" onClick={() => finish(answers)}>
          Listo
        </Button>
      </div>
    </dialog>
  );
}
