'use client';

import { type CSSProperties, useEffect, useRef } from 'react';

import { useEligibilityFacts } from '@/lib/eligibility-facts';
import type { Listing } from '@/lib/types';

import { LandingFaq } from './landing-faq';
import { PropertyCard } from './property-card';
import './landing-discovery.css';

// What happens to each of the facade's 13 windows as the funnel runs: three
// stay lit, the rest go dark with the step that drops them.
type Fate = 'lit' | 'guarantee' | 'confirm';

// The windows, left building to right. A French balcony adds a rail across the
// bottom; the attic window has none.
const windows: { x: number; y: number; w: number; h: number; fate: Fate; balcony?: true }[] = [
  { x: 48, y: 176, w: 36, h: 56, fate: 'confirm', balcony: true },
  { x: 126, y: 176, w: 36, h: 56, fate: 'lit', balcony: true },
  { x: 48, y: 258, w: 36, h: 56, fate: 'guarantee', balcony: true },
  { x: 126, y: 258, w: 36, h: 56, fate: 'guarantee', balcony: true },
  { x: 266, y: 72, w: 28, h: 30, fate: 'guarantee' },
  { x: 224, y: 124, w: 40, h: 52, fate: 'confirm', balcony: true },
  { x: 296, y: 124, w: 40, h: 52, fate: 'guarantee', balcony: true },
  { x: 224, y: 198, w: 40, h: 52, fate: 'lit', balcony: true },
  { x: 296, y: 198, w: 40, h: 52, fate: 'guarantee', balcony: true },
  { x: 224, y: 272, w: 40, h: 52, fate: 'confirm', balcony: true },
  { x: 296, y: 272, w: 40, h: 52, fate: 'guarantee', balcony: true },
  { x: 392, y: 270, w: 32, h: 52, fate: 'guarantee', balcony: true },
  { x: 450, y: 270, w: 32, h: 52, fate: 'lit', balcony: true },
];

// Each window's place among those sharing its fate, so a step's lights go
// out one after another instead of all in the same frame.
const order = windows.map(
  (pane, index) => windows.slice(0, index).filter((w) => w.fate === pane.fate).length,
);

// An example search; the steps add up: 212 − 131 − 78 = 3.
const ledger = [
  { label: 'Avisos en tu zona y presupuesto', count: '212' },
  { label: 'No aceptan tu garantía', count: '−131' },
  { label: 'A confirmar o fuera de tu ingreso', count: '−78' },
  { label: 'Te aceptan, primero en la lista', count: '3' },
];

/**
 * A flat porteño facade drawn as the funnel: every window starts lit, the ones
 * a guarantee or an income rules out go dark, and three end in the accent;
 * each ledger row arrives with the lights it names. The steps are CSS
 * animations that run from the first paint and end on the final picture, with
 * or without script. When the figure starts off screen, the script holds them
 * at their start until it scrolls into view. Reduced motion shows the end state.
 */
export function LandingFunnel() {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const figure = root.current;
    if (!figure || !('IntersectionObserver' in window) || !figure.getAnimations)
      return;
    const animations = () => figure.getAnimations({ subtree: true });
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          for (const animation of animations()) animation.play();
          observer.disconnect();
          return;
        }
        for (const animation of animations()) {
          animation.pause();
          animation.currentTime = 0;
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);

  return (
    <figure ref={root} className="landing-funnel">
      <svg className="facade" viewBox="0 0 520 440" aria-hidden="true">
        <rect className="f-wall-a" x="20" y="158" width="170" height="262" />
        <rect className="f-trim" x="14" y="150" width="182" height="10" />
        <rect className="f-trim" x="20" y="322" width="170" height="6" />
        <path className="f-door" d="M86 420V368Q105 352 124 368V420Z" />
        <path className="f-roof" d="M186 112L208 62H352L374 112Z" />
        <rect className="f-wall-b" x="190" y="112" width="180" height="308" />
        <rect className="f-trim" x="184" y="106" width="192" height="10" />
        <rect className="f-trim" x="190" y="336" width="180" height="6" />
        <path className="f-door" d="M258 420V364Q280 346 302 364V420Z" />
        <rect className="f-wall-c" x="370" y="246" width="134" height="174" />
        <rect className="f-trim" x="364" y="238" width="146" height="10" />
        <rect className="f-glass" x="386" y="362" width="104" height="58" />
        <path className="f-mull" d="M438 362V420" />
        <path className="f-ground" d="M0 420.5H520" />
        {windows.map(({ x, y, w, h, fate, balcony }, index) => {
          const arch = `M${x} ${y + h}V${y + 10}Q${x + w / 2} ${y - 6} ${x + w} ${y + 10}V${y + h}Z`;
          const rx = x - 5;
          const ry = y + h - 18;
          let bars = '';
          for (let bx = rx + 4; bx < rx + w + 9; bx += 5) bars += `M${bx} ${ry}V${ry + 16}`;
          return (
            <g key={`${x}-${y}`}>
              <path className="f-glass" d={arch} />
              {/* The accent waits under the warm light that hides it. */}
              {fate === 'lit' ? <path className="f-accent" d={arch} /> : null}
              <path
                className="f-light"
                data-fate={fate}
                style={{ '--i': order[index] } as CSSProperties}
                d={arch}
              />
              <path
                className="f-mull"
                d={`M${x + w / 2} ${y + 2}V${y + h}M${x} ${y + 20}H${x + w}`}
              />
              {balcony ? (
                <path
                  className="f-rail"
                  d={`M${rx} ${ry}H${rx + w + 10}M${rx} ${ry + 16}H${rx + w + 10}${bars}`}
                />
              ) : null}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <p className="funnel-example">Una búsqueda de ejemplo</p>
        <ol className="funnel-ledger">
          {ledger.map((row) => (
            <li key={row.label}>
              <span>{row.label}</span>
              <span className="funnel-count">{row.count}</span>
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  );
}

// An invented listing, shown inert as "Aviso de ejemplo": it renders through
// the results' own card so the landing shows exactly what a search returns.
const exampleListing: Listing = {
  rank: 1,
  source: 'zonaprop',
  url: 'https://www.zonaprop.com.ar',
  neighborhood: 'palermo',
  agency: 'Inmobiliaria de ejemplo',
  address: 'Bonpland 2348',
  description: '',
  price: { amount: 650000, currency: 'ARS' },
  expenses: { amount: 180000, currency: 'ARS' },
  rooms: 2,
  bedrooms: 1,
  bathrooms: 1,
  total_area_m2: 35,
  matched: [
    {
      type: 'noise_level',
      value: 'quiet',
      provenance: 'stated',
      evidence: 'Contrafrente, muy silencioso',
    },
    {
      type: 'natural_light',
      value: 'high',
      provenance: 'inferred',
      evidence: 'Salida a balcón corrido con gran ventanal',
    },
  ],
  qualitative_fit: 'unconfirmed',
  eligibility: {
    state: 'eligible',
    met: [{ fact: 'guarantee', values: ['caucion'] }],
  },
};

const exampleNotes = [
  ['Si calificás, y por qué', 'Comparamos lo que pide el aviso con lo que declaraste'],
  ['Cita o interpretación', 'Lo publicado va entre comillas; lo que deducimos dice «inferida»'],
  ['Lo que el aviso no dice', 'No lo completamos: te lo marcamos para que lo preguntes'],
];

// "Así te mostramos cada aviso": the example card, its three parts numbered,
// and a note on each. The notes carry the content; the card is an illustration.
function LandingExample() {
  const factsState = useEligibilityFacts();
  return (
    <section
      className="landing-section landing-example"
      aria-labelledby="example-title"
    >
      <h2 id="example-title">Así te mostramos cada aviso</h2>
      <p className="landing-example-lede">
        Con la frase del aviso que lo prueba, lo que interpretamos marcado como
        tal y lo que conviene preguntar
      </p>
      <div className="landing-example-body">
        <div>
          <p className="landing-example-tag">Aviso de ejemplo</p>
          <div className="landing-example-card" inert aria-hidden="true">
            <PropertyCard
              listing={exampleListing}
              requirements={[{ type: 'pets_allowed', value: 'yes' }]}
              situation={
                factsState.kind === 'ready'
                  ? { facts: factsState.facts, declared: { guarantee: ['caucion'] } }
                  : undefined
              }
            />
          </div>
        </div>
        <ol className="landing-example-notes">
          {exampleNotes.map(([title, text]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// onSearch puts a question from the FAQ chat in the landing's composer.
export function LandingDiscovery({ onSearch }: { onSearch: (text: string) => void }) {
  return (
    <div className="landing-discovery">
      <section
        id="como-funciona"
        className="landing-section landing-how"
        aria-labelledby="how-title"
      >
        <h2 id="how-title">Así funciona</h2>
        <ol>
          <li>
            <h3>Contás qué buscás</h3>
            <p>Barrio, ambientes, presupuesto y lo que te importa, con tus palabras</p>
          </li>
          <li>
            <h3>Declarás tu situación</h3>
            <p>
              Garantía e ingresos por rangos, si querés. Solo se usa para ver qué
              avisos podés alquilar y ninguna inmobiliaria la ve hasta que consultás
            </p>
          </li>
          <li>
            <h3>Comparás solo lo viable</h3>
            <p>Cada dato dice de dónde sale y qué conviene confirmar antes de visitar</p>
          </li>
        </ol>
      </section>

      <LandingExample />

      <LandingFaq onSearch={onSearch} />

      <footer className="landing-section landing-footer">
        <p>
          <span className="landing-wordmark" aria-hidden="true">
            hausy<span />
          </span>
          Alquileres en CABA
        </p>
        <p className="landing-credit">
          Prototipo · Seminario de Integración Profesional, Grupo 2
        </p>
      </footer>
    </div>
  );
}
