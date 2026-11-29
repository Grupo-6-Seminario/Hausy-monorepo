import { Home, Info } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { type FactsState, useEligibilityFacts } from '@/lib/eligibility-facts';
import type {
  EligibilityState,
  Listing,
  Qualification,
  Relaxation,
  Requirement,
} from '@/lib/types';
import { cn } from '@/lib/utils';

import {
  eligibilityLabel,
  PropertyCard,
  type Situation,
} from './property-card';

// Eligibility order is the product's order (CONTEXT.md, Eligibility);
// ineligible listings never reach the list.
const sections = ['eligible', 'conditionally_eligible', 'unknown'] as const;

// A section groups conditional cards whose badges name different deciders
// (the agency, or the searcher's exact income), so its title names neither.
const sectionTitle: Record<EligibilityState, string> = {
  ...eligibilityLabel,
  conditionally_eligible: 'Con condiciones',
};

// What each section means, one sentence a searcher can open beside its title.
const sectionMeaning: Record<(typeof sections)[number], string> = {
  eligible: 'Cumplís todo lo que pide el aviso',
  conditionally_eligible:
    'Una parte la decide la inmobiliaria o tu ingreso exacto',
  unknown: 'El aviso no publica requisitos o pide algo que no declaraste',
};

// instrumentLabel names a relaxation's value as the catalog does; before the
// catalog loads, or for a value it lacks, the raw value stands in.
function instrumentLabel(facts: FactsState, fact: string, value: string) {
  if (facts.kind !== 'ready') return value;
  const choice = facts.facts
    .find((f) => f.name === fact)
    ?.choices.find((c) => c.value === value);
  return choice ? choice.label.toLowerCase() : value;
}

// refusedLabel names the folded listings, in the singular when there is one.
function refusedLabel(open: boolean, count: number) {
  const verb = open ? 'Ocultar' : 'Ver';
  return count === 1
    ? `${verb} la propiedad que no acepta tu situación`
    : `${verb} las ${count} propiedades que no aceptan tu situación`;
}

function relaxationLines(facts: FactsState, relaxations: Relaxation[]) {
  return relaxations.map((relaxation) => (
    <p
      key={`${relaxation.fact}-${relaxation.value}`}
      className="relaxation-line"
    >
      Si conseguís {instrumentLabel(facts, relaxation.fact, relaxation.value)},{' '}
      {relaxation.count === 1
        ? 'vuelve 1 propiedad'
        : `vuelven ${relaxation.count} propiedades`}
      .
    </p>
  ));
}

interface PropertyListProps {
  listings?: Listing[];
  relaxations?: Relaxation[];
  // Listings the search matched but hid because the searcher does not qualify.
  hiddenIneligible?: number;
  // The listings the searcher does not qualify for, sent only when nothing
  // else is shown; they stay folded until asked for (specs/009).
  ineligible?: Listing[];
  // What the searcher declared, so each card can say why its verdict holds.
  declared?: Qualification;
  // What the search is looking for, for an inquiry to an agency.
  searching?: string[];
  // What the search requires, so a card can name what its ad leaves unconfirmed.
  requirements?: Requirement[];
  isLoading?: boolean;
  // A follow-up is running: the list stays usable while it is replaced.
  updating?: boolean;
  className?: string;
  // Shown under the heading in every state: what the search is using.
  children?: ReactNode;
}

export function PropertyList({
  listings = [],
  relaxations = [],
  hiddenIneligible = 0,
  ineligible = [],
  declared,
  searching,
  requirements = [],
  isLoading = false,
  updating = false,
  className,
  children,
}: PropertyListProps) {
  const facts = useEligibilityFacts();
  // Open for the listings it was opened on, by URL: the streamed results and
  // the final reply send them twice, while a new search folds it again.
  const refusedKey = ineligible.map((listing) => listing.url).join(' ');
  const [openFor, setOpenFor] = useState<string | null>(null);
  const showRefused = ineligible.length > 0 && openFor === refusedKey;
  const firstRefused = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (showRefused) firstRefused.current?.focus();
  }, [showRefused]);
  const situation: Situation | undefined =
    facts.kind === 'ready' && declared
      ? { facts: facts.facts, declared, searching }
      : undefined;
  if (isLoading) {
    return (
      <section
        aria-label="Buscando propiedades"
        aria-busy="true"
        className={cn('property-list property-list-loading', className)}
      >
        <div className="property-list-heading">
          <h2>Buscando propiedades</h2>
        </div>
        {children}
        {/* Ghost cards keep the real card's outline, so the shortlist lands in place. */}
        <div className="property-skeletons" aria-hidden="true">
          {[1, 2, 3].map((index) => (
            <div key={index} className="property-skeleton">
              <div className="property-skeleton-meta">
                <Skeleton />
                <Skeleton />
                <Skeleton />
              </div>
              <div className="property-skeleton-summary">
                <Skeleton />
                <Skeleton />
              </div>
              <Skeleton className="property-skeleton-metrics" />
              <div className="property-skeleton-lines">
                <Skeleton />
                <Skeleton />
              </div>
              <div className="property-skeleton-footer">
                <Skeleton />
                <Skeleton />
                <Skeleton />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (listings.length === 0) {
    return (
      <section
        aria-label="Propiedades encontradas"
        className={cn('property-list', className)}
      >
        <div className="property-list-heading">
          <h2>{updating ? 'Actualizando…' : 'Sin coincidencias exactas'}</h2>
        </div>
        {children}
        <Empty className="property-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Home aria-hidden="true" />
            </EmptyMedia>
            {hiddenIneligible > 0 ? (
              <>
                <EmptyTitle>Ninguna coincide con tu situación</EmptyTitle>
                <EmptyDescription>
                  Hay {hiddenIneligible}{' '}
                  {hiddenIneligible === 1
                    ? 'propiedad que no te mostramos'
                    : 'propiedades que no te mostramos'}{' '}
                  porque no cumplís sus requisitos.
                </EmptyDescription>
              </>
            ) : (
              <>
                <EmptyTitle>
                  No encontramos propiedades que coincidan exactamente
                </EmptyTitle>
                <EmptyDescription>
                  Contale a Hausy qué podés flexibilizar: el presupuesto, los
                  ambientes o algún requisito.
                </EmptyDescription>
              </>
            )}
          </EmptyHeader>
          {relaxations.length > 0 ? (
            relaxationLines(facts, relaxations)
          ) : hiddenIneligible > 0 ? (
            <EmptyDescription>
              Revisá tu situación o contale a Hausy qué requisito podés
              flexibilizar.
            </EmptyDescription>
          ) : null}
        </Empty>
        {ineligible.length > 0 ? (
          <div className="refused-listings">
            <button
              type="button"
              className="refused-toggle"
              aria-expanded={showRefused}
              aria-controls="refused-listings"
              onClick={() => setOpenFor(showRefused ? null : refusedKey)}
            >
              {refusedLabel(showRefused, hiddenIneligible || ineligible.length)}
            </button>
            {showRefused ? (
              <div id="refused-listings">
                <ol>
                  {ineligible.map((listing, index) => (
                    <li
                      key={listing.url || listing.id || index}
                      ref={index === 0 ? firstRefused : undefined}
                      tabIndex={index === 0 ? -1 : undefined}
                    >
                      <PropertyCard listing={listing} situation={situation} />
                    </li>
                  ))}
                </ol>
                {hiddenIneligible > ineligible.length ? (
                  <p className="refused-note">
                    Te mostramos las {ineligible.length} a las que les falta
                    menos.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  const count = listings.length;
  const hasQualitativeGroups = listings.some(
    (listing) => listing.qualitative_fit,
  );
  // Where each card falls on the page, across sections: the first three rise
  // in turn, the rest only fade in (see `.property-card` in globals.css).
  let shown = 0;
  const nextOrder = () => shown++;

  return (
    <section
      aria-label="Propiedades encontradas"
      className={cn('property-list', className)}
    >
      <div className="property-list-heading">
        <h2>
          {updating
            ? 'Actualizando…'
            : count === 1
              ? '1 departamento'
              : `${count} departamentos`}
        </h2>
      </div>
      {children}
      {hasQualitativeGroups ? (
        <>
          {(['exact', 'unconfirmed'] as const).map((fit) => {
            const group = listings.filter((listing) =>
              fit === 'exact'
                ? listing.qualitative_fit !== 'unconfirmed'
                : listing.qualitative_fit === 'unconfirmed',
            );
            if (group.length === 0) return null;
            // The ad-backed matches lead without a title of their own; the
            // ones whose ads say nothing about a requirement are a real
            // second group (CONTEXT.md, Unconfirmed requirement), ranked after.
            return (
              <div key={fit} className="qualitative-section">
                {fit === 'unconfirmed' ? (
                  <h3>Otras opciones por confirmar</h3>
                ) : null}
                {renderByEligibility(
                  group,
                  requirements,
                  fit === 'unconfirmed',
                  nextOrder,
                  situation,
                )}
              </div>
            );
          })}
        </>
      ) : (
        renderByEligibility(listings, requirements, false, nextOrder, situation)
      )}
      {relaxationLines(facts, relaxations)}
    </section>
  );
}

function renderByEligibility(
  listings: Listing[],
  requirements: Requirement[],
  nested: boolean,
  nextOrder: () => number,
  situation?: Situation,
) {
  if (!listings.some((listing) => listing.eligibility))
    return renderCards(listings, requirements, nextOrder, situation);
  return sections.map((state) => {
    const inSection = listings.filter(
      (listing) => listing.eligibility?.state === state,
    );
    if (inSection.length === 0) return null;
    const Heading = nested ? 'h4' : 'h3';
    return (
      <div key={state} className="eligibility-section" data-state={state}>
        <div className="eligibility-section-title">
          <Heading>
            {sectionTitle[state]}{' '}
            <span className="section-count">· {inSection.length}</span>
          </Heading>
          <SectionMeaning
            title={sectionTitle[state]}
            meaning={sectionMeaning[state]}
          />
        </div>
        {renderCards(inSection, requirements, nextOrder, situation)}
      </div>
    );
  });
}

// What a section means, from a small button by its title: a popover, so
// Escape or a press outside closes it, anchored under the button.
function SectionMeaning({ title, meaning }: { title: string; meaning: string }) {
  const id = useId();
  const anchor = `--meaning-${id.replace(/[^\w-]/g, '')}`;
  return (
    <>
      <button
        type="button"
        className="section-meaning"
        aria-label={`Qué significa ${title}`}
        popoverTarget={id}
        style={{ anchorName: anchor }}
      >
        <Info aria-hidden="true" />
      </button>
      <p
        id={id}
        className="section-meaning-text"
        popover="auto"
        style={{ positionAnchor: anchor }}
      >
        {meaning}
      </p>
    </>
  );
}

function renderCards(
  listings: Listing[],
  requirements: Requirement[],
  nextOrder: () => number,
  situation?: Situation,
) {
  return (
    <ol start={listings[0]?.rank ?? 1}>
      {listings.map((listing, index) => {
        const order = nextOrder();
        return (
          <li
            key={listing.url || listing.id || index}
            data-enter={order < 3 ? order : undefined}
          >
            <PropertyCard
              listing={{ ...listing, rank: listing.rank ?? index + 1 }}
              requirements={requirements}
              situation={situation}
            />
          </li>
        );
      })}
    </ol>
  );
}
