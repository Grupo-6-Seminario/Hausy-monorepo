'use client';

import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  type EligibilityFact,
  useEligibilityFacts,
} from '@/lib/eligibility-facts';
import type { Qualification } from '@/lib/types';

interface QualificationPanelProps {
  // The qualification in use. Every answer applies at once, so what the panel
  // shows is always what the next search sends.
  value: Qualification;
  onChange: (qualification: Qualification) => void;
  // "Usar estos datos": confirms the answers, e.g. to save them to an account.
  onConfirm?: () => void;
  // Where confirmed answers are kept, for the closed panel's note.
  savedTo?: 'account' | 'device';
  // Controlled by the page when given; the panel manages itself otherwise.
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

// A yes/no fact reads as a phrase in the summary only when the answer is yes.
export const yesPhrases: Record<string, string> = {
  income_documented: 'ingresos comprobables',
};

function isYesNo(fact: EligibilityFact): boolean {
  return (
    fact.choices.length === 2 &&
    fact.choices.every(
      (choice) => choice.value === 'yes' || choice.value === 'no',
    )
  );
}

// describeQualification renders what a search is using, in the catalog's
// order, e.g. "garantía propietaria · $2.000.000 a $3.000.000".
export function describeQualification(
  q: Qualification,
  facts: EligibilityFact[],
): string {
  const parts: string[] = [];
  for (const fact of facts) {
    const declared = q[fact.name] ?? [];
    const chosen = fact.choices.filter((c) => declared.includes(c.value));
    if (chosen.length === 0) continue;
    if (isYesNo(fact)) {
      const phrase = yesPhrases[fact.name];
      if (phrase && declared.includes('yes')) parts.push(phrase);
    } else if (fact.name === 'pets' && declared.includes('none')) {
      parts.push('sin mascotas');
    } else if (fact.multiple) {
      parts.push(chosen.map((c) => c.label.toLowerCase()).join(', '));
    } else {
      parts.push(chosen[0].label);
    }
  }
  return parts.join(' · ');
}

// The answers in the catalog's order, without the ones it does not ask.
function normalize(q: Qualification, facts: EligibilityFact[]): Qualification {
  const out: Qualification = {};
  for (const fact of facts) {
    const declared = q[fact.name] ?? [];
    const chosen = fact.choices
      .map((c) => c.value)
      .filter((v) => declared.includes(v));
    if (chosen.length > 0) out[fact.name] = chosen;
  }
  return out;
}

// What the form's own fields show as marked.
function markedIn(form: HTMLElement): Qualification {
  const marked: Qualification = {};
  for (const field of form.querySelectorAll('input[name], select[name]')) {
    if (
      !(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)
    ) {
      continue;
    }
    const on =
      field instanceof HTMLInputElement ? field.checked : field.value !== '';
    if (on) (marked[field.name] ??= []).push(field.value);
  }
  return marked;
}

// The micro-interview (CONTEXT.md, Qualification): optional answers that let
// Hausy order results by whether the searcher can actually rent them. The
// questions come from the backend; without them the panel stays out of the way
// and search continues without a qualification.
// The widths (rem) of the form's choice pills, so the skeleton wraps on a
// phone the way the questions will: guarantee, documented income, pets.
const skeletonPills = [
  [12, 11, 17, 7.5],
  [4.25, 4.5],
  [7, 6, 5.5, 5.25],
];

export function QualificationPanel({
  value,
  onChange,
  onConfirm,
  savedTo = 'device',
  open: controlledOpen,
  onOpenChange,
}: QualificationPanelProps) {
  const factsState = useEligibilityFacts();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) =>
    onOpenChange ? onOpenChange(next) : setOwnOpen(next);
  const formRef = useRef<HTMLDetailsElement>(null);

  // A choice marked while the page was still hydrating shows checked, but
  // React kept the server's empty answers and would search without it. Once
  // the form is live, what it shows becomes what is used.
  const ready = factsState.kind === 'ready';
  useEffect(() => {
    if (factsState.kind !== 'ready' || !formRef.current) return;
    const { facts } = factsState;
    const marked = normalize(markedIn(formRef.current), facts);
    if (JSON.stringify(marked) !== JSON.stringify(normalize(value, facts))) {
      onChange(marked);
    }
    // Only the first render of the form can differ from its answers.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // The questions' place is held while they load; a failed catalog leaves
  // nothing, since search works without a qualification.
  if (factsState.kind === 'loading') {
    return (
      <output
        className="qualification-panel qualification-skeleton"
        aria-busy="true"
        aria-label="Cargando las preguntas"
      >
        {/* Shaped like the form it replaces, so nothing moves when it lands. */}
        <Skeleton className="qualification-skeleton-title" />
        <Skeleton className="qualification-skeleton-label" />
        {skeletonPills.map((widths, row) => (
          <div key={row} className="qualification-skeleton-row">
            <Skeleton className="qualification-skeleton-label" />
            <div>
              {widths.map((width, pill) => (
                <Skeleton
                  key={pill}
                  className="qualification-skeleton-pill"
                  style={{ width: `${width}rem` }}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="qualification-skeleton-row">
          <Skeleton className="qualification-skeleton-label" />
          <Skeleton className="qualification-skeleton-select" />
        </div>
        <Skeleton className="qualification-skeleton-action" />
      </output>
    );
  }
  if (factsState.kind === 'failed') return null;
  const { facts } = factsState;

  const set = (fact: string, values: string[]) =>
    onChange(normalize({ ...value, [fact]: values }, facts));
  // "none" stands alone, as the backend requires: checking it clears the
  // rest, and checking anything else clears it.
  const toggle = (fact: string, choice: string, checked: boolean) => {
    const values = value[fact] ?? [];
    const kept = choice === 'none' ? [] : values.filter((v) => v !== 'none');
    set(fact, checked ? [...kept, choice] : values.filter((v) => v !== choice));
  };
  const choose = (fact: string, choice: string) =>
    set(fact, choice ? [choice] : []);

  const summary = open ? '' : describeQualification(value, facts);
  const savedNote =
    savedTo === 'account'
      ? 'Guardado en tu cuenta. Lo usamos en tu próxima búsqueda.'
      : 'Queda en este dispositivo.';

  return (
    <>
      <details
        ref={formRef}
        className="qualification-panel"
        open={open}
        onToggle={(event) => {
          const isOpen = (event.target as HTMLDetailsElement).open;
          if (isOpen !== open) setOpen(isOpen);
        }}
      >
        {summary ? (
          <summary className="qualification-saved">
            <Check aria-hidden="true" />
            <span className="qualification-saved-title">
              Tu situación <span>Editar</span>
            </span>
            <span className="qualification-saved-summary">{summary}</span>
            <span className="qualification-saved-note">{savedNote}</span>
          </summary>
        ) : (
          <summary>
            Tu situación{' '}
            <span>Opcional · te mostramos primero donde podés aplicar</span>
          </summary>
        )}
        {facts.map((fact) => {
          const declared = value[fact.name] ?? [];
          // More than two single choices read better as a list than as chips.
          if (!fact.multiple && fact.choices.length > 2) {
            return (
              <label key={fact.name} className="qualification-income">
                {fact.label}
                <select
                  name={fact.name}
                  value={declared[0] ?? ''}
                  onChange={(event) => choose(fact.name, event.target.value)}
                >
                  <option value="">Prefiero no decir</option>
                  {fact.choices.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          return (
            <fieldset key={fact.name}>
              <legend>{fact.label}</legend>
              {fact.choices.map((choice) => (
                <label key={choice.value}>
                  <input
                    type={fact.multiple ? 'checkbox' : 'radio'}
                    name={fact.name}
                    value={choice.value}
                    checked={declared.includes(choice.value)}
                    onChange={(event) =>
                      fact.multiple
                        ? toggle(fact.name, choice.value, event.target.checked)
                        : choose(fact.name, choice.value)
                    }
                    // A radio fires no change when its marked option is
                    // clicked; that click takes the answer back instead.
                    onClick={() => {
                      if (!fact.multiple && declared.includes(choice.value)) {
                        choose(fact.name, '');
                      }
                    }}
                  />
                  {choice.label}
                </label>
              ))}
            </fieldset>
          );
        })}
        <div className="qualification-actions">
          <Button
            type="button"
            onClick={() => {
              onConfirm?.();
              setOpen(false);
            }}
          >
            Usar estos datos
          </Button>
          {/* Searching without it means nothing stays declared. */}
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              if (Object.keys(value).length > 0) onChange({});
              setOpen(false);
            }}
          >
            Buscar sin esto
          </Button>
        </div>
      </details>
      {summary ? <output className="sr-only">{savedNote}</output> : null}
    </>
  );
}
