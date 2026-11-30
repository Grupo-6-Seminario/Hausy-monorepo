'use client';

import { ArrowUpRight, Check, CircleAlert, House, MessageCircleQuestion } from 'lucide-react';
import { Fragment, useContext, useEffect, useId, useRef, useState } from 'react';

import { recordContactIntent, stableListingID } from '@/lib/contact-intent';
import type { EligibilityFact } from '@/lib/eligibility-facts';
import type {
  Eligibility,
  EligibilityCondition,
  EligibilityRule,
  EligibilityState,
  Listing,
  ListingAttribute,
  Qualification,
  Requirement,
} from '@/lib/types';
import {
  attributeLabel,
  formatMoney,
  requirementLabel,
  unconfirmedLabels,
} from '@/lib/listing-labels';
import { cn } from '@/lib/utils';

import { InquiryDialog } from './inquiry-dialog';
import { ListingQuestion, ListingQuestions, suggestedQuestions } from './listing-question';
import { yesPhrases } from './qualification-panel';

// What the searcher declared and the catalog that names it: the card's
// eligibility reason needs both.
export interface Situation {
  facts: EligibilityFact[];
  declared: Qualification;
  // What the search is looking for, as an inquiry would tell the agency.
  searching?: string[];
}

interface PropertyCardProps {
  listing: Listing;
  className?: string;
  situation?: Situation;
  // What the search requires, to name what this ad leaves unconfirmed.
  requirements?: Requirement[];
}

// Listings this page sent an inquiry for: their cards say so until the page
// is left. Nothing is stored beyond it.
const inquiredThisVisit = new Set<string>();

// The searcher-facing names of the eligibility states (CONTEXT.md, Eligibility).
export const eligibilityLabel: Record<EligibilityState, string> = {
  eligible: 'Calificás',
  conditionally_eligible: 'Depende de la inmobiliaria',
  unknown: 'A confirmar',
  ineligible: 'No calificás',
};

// Text beside the label, never instead of it: the badge always names the state.
export const eligibilityMark: Record<EligibilityState, string> = {
  eligible: '✓',
  conditionally_eligible: '!',
  unknown: '?',
  ineligible: '–',
};

// An unknown verdict says why: the ad publishes nothing, it asks for something
// the searcher has not declared, it refuses something else, or what it asks
// cannot be checked.
function unknownReason(
  eligibility: Eligibility,
  facts: EligibilityFact[] = [],
): string | null {
  if (eligibility.state !== 'unknown') return null;
  const conditions = eligibility.conditions ?? [];
  if (conditions.length === 0) {
    return 'No publica requisitos';
  }
  if (conditions.some((condition) => condition.reason === 'missing')) {
    return 'Publica requisitos · completá tus datos';
  }
  // A refusal that spares the searcher's guarantee names what it refuses
  // (specs/008); the catalog labels it, or the raw value stands in.
  const refusal = conditions.find(
    (condition) => condition.reason === 'unconfirmed',
  );
  if (refusal) {
    const choices =
      facts.find((f) => f.name === refusal.rule.fact)?.choices ?? [];
    const refused = (refusal.rule.values ?? []).map(
      (value) =>
        choices.find((c) => c.value === value)?.label.toLowerCase() ?? value,
    );
    return `No acepta ${refused.join(' ni ')}`;
  }
  return 'Requisito no verificable';
}

// A conditional verdict names who decides (CONTEXT.md, Conditionally
// eligible): the agency for a discretionary rule, the searcher's exact income
// for a band that straddles a hard threshold.
function badgeLabel(eligibility: Eligibility) {
  const conditions = eligibility.conditions ?? [];
  if (
    eligibility.state !== 'conditionally_eligible' ||
    !conditions.some((condition) => condition.reason === 'near_line')
  ) {
    return eligibilityLabel[eligibility.state];
  }
  return conditions.some((condition) => condition.reason === 'discretionary')
    ? 'Depende de tus ingresos y de la inmobiliaria'
    : 'Depende de tus ingresos';
}

// The city adds nothing to an address in a CABA search.
const cityNames = new Set([
  'caba',
  'capital federal',
  'ciudad de buenos aires',
  'ciudad autonoma de buenos aires',
  'buenos aires',
]);

// splitAddress reads the ad's address as the street and the place after it
// ("Jorge Newbery al 1800, Las Cañitas, Palermo"), dropping only the city. A
// period right after the house number also ends the street ("Bonpland 2348.
// Entre Paraguay y Charcas"), unlike the one in "Av.". Without more than the
// street, the barrio is the place.
function splitAddress(address: string | undefined, barrio: string) {
  const [street, ...rest] = (address ?? '')
    .split(/,|(?<=\d)\.\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!street) return { street: `Departamento en ${barrio}`, place: null };
  const place = rest.filter(
    (part) =>
      !cityNames.has(
        part
          .toLowerCase()
          .normalize('NFD')
          .replace(/\p{Diacritic}/gu, ''),
      ),
  );
  return { street, place: place.length > 0 ? place.join(', ') : barrio };
}

// Pesos written as the catalog's bands are ("$3.000.000").
function pesos(amount: number): string {
  const digits = new Intl.NumberFormat('es-AR', {
    maximumFractionDigits: 0,
  }).format(amount);
  return `$${digits}`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// The article each fact takes in "si acepta tu garantía"; the noun is the
// catalog's label. A fact without one is named generically.
const factArticle: Record<string, string> = { guarantee: 'tu', pets: 'tus' };

// metPhrase names what the searcher declared that clears a rule, in the
// catalog's words.
function metPhrase(
  rule: EligibilityRule,
  { facts, declared }: Situation,
): string | null {
  const fact = facts.find((f) => f.name === rule.fact);
  const values = declared[rule.fact] ?? [];
  if (!fact || values.length === 0) return null;
  if (rule.fact === 'income_band') {
    const band = fact.choices.find((c) => c.value === values[0]);
    return band ? `tus ingresos de ${lowerFirst(band.label)}` : null;
  }
  if (rule.fact === 'pets' && values.includes('none')) return 'sin mascotas';
  // A yes/no fact reads as the phrase the situation bar uses, not "sí".
  if (yesPhrases[rule.fact] && values.includes('yes'))
    return yesPhrases[rule.fact];
  const labels = fact.choices
    .filter(
      (c) => values.includes(c.value) && (rule.values ?? []).includes(c.value),
    )
    .map((c) => c.label.toLowerCase());
  return labels.length > 0 ? labels.join(', ') : null;
}

// unmetLine names one requirement the searcher does not meet, for a listing
// shown only because nothing else was left (specs/009): what it asks for,
// or what it does not take, in the catalog's words.
function unmetLine(
  condition: EligibilityCondition,
  { facts, declared }: Situation,
): string {
  const { rule } = condition;
  const choices = facts.find((f) => f.name === rule.fact)?.choices ?? [];
  const label = (value: string) =>
    choices.find((c) => c.value === value)?.label.toLowerCase() ?? value;
  switch (rule.fact) {
    case 'guarantee':
      return rule.operator === 'none_of'
        ? `No acepta ${(rule.values ?? []).map(label).join(' ni ')}`
        : `Pide ${(rule.values ?? []).map(label).join(' o ')}`;
    case 'pets': {
      const refused = (declared.pets ?? []).filter(
        (pet) => !(rule.values ?? []).includes(pet),
      );
      return refused.length === 0 || (rule.values ?? []).join() === 'none'
        ? 'No acepta mascotas'
        : `No acepta ${refused.map(label).join(' ni ')}`;
    }
    case 'income_band':
      if (condition.threshold != null) {
        return `Pide ingresos de ${pesos(condition.threshold)}`;
      }
      break;
    default:
      if (yesPhrases[rule.fact]) return `Pide ${yesPhrases[rule.fact]}`;
  }
  return `Pide: «${rule.evidence ?? rule.fact}»`;
}

// The line under the badge: why this verdict, with this listing's numbers.
// The income threshold is the engine's; "A confirmar" keeps its own reason.
function reasonLines(
  eligibility: Eligibility,
  situation?: Situation,
): string[] {
  if (!situation) return [];
  if (eligibility.state === 'ineligible') {
    return [
      ...new Set(
        (eligibility.conditions ?? [])
          .filter((condition) => condition.reason === 'not_met')
          .map((condition) => unmetLine(condition, situation)),
      ),
    ];
  }
  if (eligibility.state === 'eligible') {
    const met = (eligibility.met ?? [])
      .map((rule) => metPhrase(rule, situation))
      .filter((phrase) => phrase !== null);
    return met.length > 0 ? [`Cumplís lo que pide: ${met.join(', ')}.`] : [];
  }
  if (eligibility.state !== 'conditionally_eligible') return [];
  const conditions = eligibility.conditions ?? [];
  const lines: string[] = [];
  const nearLine = conditions.find((c) => c.reason === 'near_line');
  const band = situation.declared.income_band?.[0];
  if (nearLine?.threshold != null && band) {
    const [min, max] = band.split('-');
    const reach = max
      ? `Tu banda llega a ${pesos(Number(max))}`
      : `Tu banda empieza en ${pesos(Number(min))}`;
    lines.push(
      `Pide ingresos de ${pesos(nearLine.threshold)}. ${reach}: depende de tu monto exacto.`,
    );
  }
  for (const condition of conditions) {
    if (condition.reason !== 'discretionary') continue;
    const fact = situation.facts.find((f) => f.name === condition.rule.fact);
    const article = factArticle[condition.rule.fact];
    lines.push(
      fact && article
        ? `La inmobiliaria decide caso por caso si acepta ${article} ${fact.label.toLowerCase()}.`
        : 'La inmobiliaria decide caso por caso este requisito.',
    );
  }
  // One line per fact, even if two rules on it are the agency's call.
  return [...new Set(lines)];
}

// The advertiser's record on the portal, as the footer names it after its
// name: "15.182 avisos · desde 2012".
function advertiserRecord(listings?: number, since?: number): string[] {
  return [
    listings != null
      ? `${new Intl.NumberFormat('es-AR').format(listings)} ${listings === 1 ? 'aviso' : 'avisos'}`
      : null,
    since != null ? `desde ${since}` : null,
  ].filter((part) => part !== null);
}

// One line a trust signal adds, in the card's own ink. Why shows on hover or
// focus, or on a tap where nothing hovers. Escape hides it however it
// opened, until the pointer or focus leaves (WCAG 1.4.13).
function CardAlert({ label, reason }: { label: string; reason: string }) {
  const [tip, setTip] = useState<'auto' | 'open' | 'dismissed'>('auto');
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const tipID = useId();
  const rest = () => setTip((was) => (was === 'dismissed' ? 'auto' : was));

  useEffect(() => {
    if (tip !== 'open' && !hovered) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node && ref.current?.contains(event.target)))
        setTip('auto');
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTip('dismissed');
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [tip, hovered]);

  return (
    <div
      ref={ref}
      className="price-alert"
      data-tip={tip}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        rest();
      }}
    >
      <button
        type="button"
        aria-describedby={tipID}
        onClick={() => setTip((was) => (was === 'open' ? 'auto' : 'open'))}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setTip('dismissed');
        }}
        onBlur={rest}
      >
        <CircleAlert aria-hidden="true" />
        {label}
      </button>
      <span role="tooltip" id={tipID}>
        {reason}
      </span>
    </div>
  );
}

// An agency publishes its own listings in Hausy (source "agency").
function portalName(source: string): string {
  if (source === 'agency') return 'Hausy';
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : 'ZonaProp';
}

// The card's way to the advertiser, as its main action names it: an inquiry
// where the agency takes them in Hausy, otherwise the publication. An answer
// about the card offers the same action, through the card's own control
// (marked data-contact), so it is recorded the same way.
export function contactLabel(listing: Listing): string {
  const id = stableListingID(listing);
  if (listing.managed && id && listing.eligibility?.state !== 'ineligible') {
    return inquiredThisVisit.has(id) ? 'Ver aviso' : 'Consultar';
  }
  return `Ver en ${portalName(listing.source)}`;
}

export function PropertyCard({
  listing,
  className,
  situation,
  requirements = [],
}: PropertyCardProps) {
  const {
    rank,
    source,
    url,
    neighborhood,
    agency,
    address,
    operation = 'alquiler',
    price,
    expenses,
    total_area_m2,
    rooms,
    bedrooms,
    bathrooms,
    matched = [],
    eligibility,
    managed,
    qualitative_fit,
    image,
    price_alert,
    advertiser_listings,
    advertiser_since,
    advertiser_no_profile,
  } = listing;
  const barrio = requirementLabel({ type: 'neighborhood', value: neighborhood });
  const { street, place } = splitAddress(address, barrio);
  const conditions = (eligibility?.conditions ?? []).filter(
    (condition) => condition.rule.evidence,
  );
  // A managed listing's requirements are the agency's own words, not the ad's.
  const declaredByAgency =
    conditions.length > 0 &&
    conditions.every((condition) => condition.rule.source === 'declared');
  // Ads name their amenities in one sentence, so a shared quote shows once.
  const qualities: { labels: string[]; attribute: ListingAttribute }[] = [];
  for (const attribute of matched) {
    const same = qualities.find(
      ({ attribute: first }) =>
        attribute.evidence &&
        first.evidence === attribute.evidence &&
        first.provenance === attribute.provenance,
    );
    if (same) same.labels.push(attributeLabel(attribute.type, attribute.value));
    else
      qualities.push({
        labels: [attributeLabel(attribute.type, attribute.value)],
        attribute,
      });
  }

  // Recording interest must never stand between the searcher and the agency, so
  // the publication stays a plain link: the browser navigates whatever the
  // intent request does. A listing with no stable id gets the same link and no
  // event at all — an untraceable count is worse than no count.
  const listingID = stableListingID(listing);
  const [trackingFailed, setTrackingFailed] = useState(false);
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquired, setInquired] = useState(
    () => (listingID ? inquiredThisVisit.has(listingID) : false),
  );
  const actionsRef = useRef<HTMLDivElement>(null);
  // Asking Hausy about this card, where the conversation answers.
  const questions = useContext(ListingQuestions);
  const [asking, setAsking] = useState(false);
  const askRef = useRef<HTMLButtonElement>(null);
  const questionID = useId();
  const closeQuestion = () => {
    setAsking(false);
    askRef.current?.focus();
  };
  // A photo the CDN no longer serves falls back to the placeholder.
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const showPhoto = Boolean(image) && failedImage !== image;
  // Someone a strict requirement rules out cannot send one (CONTEXT.md, Inquiry).
  const takesInquiries =
    managed && listingID && eligibility?.state !== 'ineligible';

  const recordInterest = async () => {
    if (!listingID) {
      setTrackingFailed(true);
      return;
    }
    try {
      await recordContactIntent(listingID, 'search_result_card');
      setTrackingFailed(false);
    } catch {
      setTrackingFailed(true);
    }
  };

  const hasExpenses = expenses?.amount != null;
  const isRental = operation.toLowerCase().includes('alquiler');
  const sourceName = portalName(source);
  const metrics = [
    rooms != null ? `${rooms} amb` : null,
    bedrooms != null ? `${bedrooms} dorm` : null,
    bathrooms != null
      ? `${bathrooms} ${bathrooms === 1 ? 'baño' : 'baños'}`
      : null,
    total_area_m2 != null ? `${total_area_m2} m²` : null,
  ].filter((metric) => metric !== null);
  // What is missing, in one line: the qualities the ad leaves unconfirmed and
  // why an unknown verdict is unknown.
  const reason = eligibility
    ? unknownReason(eligibility, situation?.facts)
    : null;
  const toConfirm = [
    ...(qualitative_fit === 'unconfirmed'
      ? unconfirmedLabels(requirements, matched)
      : []),
    ...(reason ? [lowerFirst(reason)] : []),
  ];
  const confirmLine =
    toConfirm.length > 0 ? `A confirmar: ${toConfirm.join(' · ')}` : null;
  // An unknown verdict always has a reason, so its word and that line are one.
  const verdictMergesConfirm = eligibility?.state === 'unknown' && confirmLine;
  const reasons = eligibility ? reasonLines(eligibility, situation) : [];
  // "Calificás" titles the card's section, so the card keeps only its dot,
  // named for whoever reads the card alone, beside why it qualifies.
  const qualifies = eligibility?.state === 'eligible';
  const qualifiesDot = (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An <img> cannot take the theme's green; a named SVG is the graphic.
    <svg role="img" aria-label={eligibilityLabel.eligible} className="qualifies-dot" viewBox="0 0 6 6">
      <circle cx="3" cy="3" r="3" />
    </svg>
  );
  const publication = {
    href: url,
    target: '_blank',
    rel: 'noopener noreferrer',
    'data-contact-tracking': listingID ? 'ready' : 'unavailable',
    onClick: () => {
      void recordInterest();
    },
  };

  return (
    <article
      id={rank != null ? `propiedad-${rank}` : undefined}
      // The rank moves when the list changes; an answer finds its card by id.
      data-listing={listingID}
      className={cn('property-card', className)}
      data-state={eligibility?.state}
    >
      <div className="property-card-photo">
        {showPhoto ? (
          <img
            src={image}
            alt={street ? `Foto de ${street}` : 'Foto de la propiedad'}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailedImage(image ?? null)}
          />
        ) : (
          <House aria-hidden="true" />
        )}
      </div>
      <header className="property-card-header">
        <div className="listing-title">
          {rank != null ? <span className="listing-rank">#{rank}</span> : null}
          <h4>
            {street}
            {/* Ventana: the logo's square means "acá podés alquilar". */}
            {eligibility?.state === 'eligible' ? (
              <span className="ventana-mark" aria-hidden="true" />
            ) : null}
          </h4>
          {place ? <p className="listing-place">{place}</p> : null}
        </div>
        <div className="listing-price">
          <p>
            {formatMoney(price.amount, price.currency)}
            {isRental ? <span> /mes</span> : null}
          </p>
          {hasExpenses ? (
            <span>
              + {formatMoney(expenses.amount, expenses.currency)} expensas
            </span>
          ) : (
            <span title="El anuncio original no publicó el valor de expensas">
              Expensas no publicadas
            </span>
          )}
        </div>
      </header>

      {metrics.length > 0 ? (
        <p className="property-metrics">{metrics.join(' · ')}</p>
      ) : null}
      {price_alert ? (
        <CardAlert
          label="Precio muy bajo para la zona"
          reason={`${price_alert.below_median_pct}% menos por m² que avisos parecidos en ${barrio}. No pagues seña sin ver la propiedad.`}
        />
      ) : null}
      {advertiser_no_profile ? (
        <CardAlert
          label="Particular sin perfil en Zonaprop"
          reason="Zonaprop no muestra su historial. No pagues seña sin ver la propiedad."
        />
      ) : null}

      {eligibility && !qualifies ? (
        <p className="card-verdict">
          <span className="verdict" data-state={eligibility.state}>
            {verdictMergesConfirm ? confirmLine : badgeLabel(eligibility)}
          </span>
        </p>
      ) : null}
      {qualifies && reasons.length === 0 ? (
        <p className="card-verdict">{qualifiesDot}</p>
      ) : null}
      {reasons.map((line, index) => (
        <p key={line} className="eligibility-reason">
          {qualifies && index === 0 ? qualifiesDot : null}
          {line}
        </p>
      ))}
      {conditions.length > 0 ? (
        <p className="card-asks">
          {declaredByAgency ? 'La inmobiliaria pide: ' : 'El aviso pide: '}
          {conditions.map((condition, index) => (
            <Fragment key={index}>
              {index > 0 ? ' · ' : null}
              {declaredByAgency
                ? condition.rule.evidence
                : `«${condition.rule.evidence}»`}
            </Fragment>
          ))}
        </p>
      ) : null}

      {qualities.length > 0 ? (
        <ul className="card-evidence" aria-label="Coincide con lo que pediste">
          {qualities.map(({ labels, attribute }) => {
            const isStated = attribute.provenance === 'stated';
            const quote = attribute.evidence ? (
              <span className="card-quote">«{attribute.evidence}»</span>
            ) : null;
            return (
              <li
                key={labels.join()}
                className={isStated ? 'is-published' : 'is-inferred'}
              >
                {labels.join(' · ')}
                {isStated ? (
                  quote && <>, {quote}</>
                ) : (
                  <>
                    ,{' '}
                    <span className="card-inferred">
                      {quote ? 'inferida de' : 'inferida'}
                    </span>
                    {quote && <> {quote}</>}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {confirmLine && !verdictMergesConfirm ? (
        <p className="card-confirm">{confirmLine}</p>
      ) : null}

      <footer className="property-card-footer">
        <span className="listing-source-name" title={agency}>
          {[sourceName, agency, ...advertiserRecord(advertiser_listings, advertiser_since)]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <div ref={actionsRef} className="property-card-actions">
          {questions && listingID ? (
            <button
              ref={askRef}
              type="button"
              className="listing-ask"
              aria-expanded={asking}
              aria-controls={questionID}
              onClick={() => setAsking((open) => !open)}
            >
              <MessageCircleQuestion aria-hidden="true" />
              Preguntar{' '}
              <span className="sr-only">sobre {street}</span>
            </button>
          ) : null}
          {takesInquiries ? (
            <>
              <a className="listing-link" data-contact={inquired ? '' : undefined} {...publication}>
                Ver aviso
              </a>
              {inquired ? (
                <span className="listing-inquired">
                  <Check aria-hidden="true" />
                  Consultada hoy
                </span>
              ) : (
                <button
                  type="button"
                  className="listing-inquiry"
                  data-contact=""
                  onClick={() => setInquiryOpen(true)}
                >
                  Consultar
                </button>
              )}
            </>
          ) : (
            <a className="listing-contact" data-contact="" {...publication}>
              Ver en {sourceName}
              {/* An icon: iOS draws the "↗" character as an emoji. */}
              <ArrowUpRight aria-hidden="true" />
            </a>
          )}
        </div>
        <p
          className="listing-contact-note"
          aria-live="polite"
          aria-atomic="true"
        >
          {trackingFailed
            ? 'No pudimos registrar tu interés. Podés seguir con el contacto.'
            : ''}
        </p>
      </footer>
      {questions && listingID ? (
        <ListingQuestion
          id={questionID}
          open={asking}
          street={street}
          suggestions={suggestedQuestions(listing, situation?.declared)}
          busy={questions.busy}
          answer={questions.answers.get(listingID)}
          onAsk={(question) => {
            closeQuestion();
            questions.ask(listing, question, street);
          }}
          onClose={closeQuestion}
          onShowAnswer={() => questions.showAnswer(listingID)}
        />
      ) : null}
      {inquiryOpen && listingID ? (
        <InquiryDialog
          listingId={listingID}
          title={street}
          agency={agency}
          declared={situation?.declared ?? {}}
          searching={situation?.searching ?? []}
          onSent={() => {
            inquiredThisVisit.add(listingID);
            setInquired(true);
          }}
          onClose={() => {
            setInquiryOpen(false);
            // Back to the button that opened it, or, once sent, the ad.
            const actions = actionsRef.current;
            (
              actions?.querySelector<HTMLElement>('.listing-inquiry') ??
              actions?.querySelector<HTMLElement>('a')
            )?.focus();
          }}
        />
      ) : null}
    </article>
  );
}
