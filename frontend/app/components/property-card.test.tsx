import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { factsFixture } from '@/lib/eligibility-facts.fixture';
import type { Listing } from '@/lib/types';
import { ListingQuestions, type ListingQuestionsValue } from './listing-question';
import { PropertyCard } from './property-card';

const sampleListing: Listing = {
  id: 101,
  source: 'zonaprop',
  url: 'https://www.zonaprop.com.ar/propiedades/departamento-palermo-101.html',
  neighborhood: 'palermo',
  agency: 'LOUNGE PROPIEDADES S.A.',
  address: 'Humboldt al 1900, Palermo',
  description:
    'Excelente semipiso al contrafrente con mucha luz natural y vista abierta.',
  operation: 'alquiler',
  price: { amount: 850, currency: 'USD' },
  expenses: { amount: 120000, currency: 'ARS' },
  total_area_m2: 65,
  covered_area_m2: 60,
  rooms: 3,
  bedrooms: 2,
  bathrooms: 1,
  floor: '7',
  attributes: [
    {
      type: 'natural_light',
      value: 'high',
      provenance: 'stated',
      evidence: 'mucha luz natural',
    },
    {
      type: 'noise_level',
      value: 'quiet',
      provenance: 'inferred',
      evidence: 'al contrafrente con vista abierta',
    },
    {
      type: 'exposure',
      value: 'contrafrente',
      provenance: 'stated',
    },
  ],
};
sampleListing.matched = sampleListing.attributes;

describe('PropertyCard', () => {
  it('shows the main photo, and a placeholder when there is none or it fails to load', () => {
    const image = 'https://imgar.zonapropcdn.com/avisos/1/00/59/99/25/29/720x532/2075551297.jpg';
    const { container, rerender } = render(
      <PropertyCard listing={{ ...sampleListing, image }} />,
    );
    const photo = screen.getByRole('img', { name: 'Foto de Humboldt al 1900' });
    expect(photo).toHaveAttribute('src', image);
    expect(photo).toHaveAttribute('loading', 'lazy');

    fireEvent.error(photo);
    expect(screen.queryByRole('img', { name: /^Foto de/ })).toBeNull();
    expect(container.querySelector('.property-card-photo')).toBeInTheDocument();

    rerender(<PropertyCard listing={{ ...sampleListing, url: `${sampleListing.url}?b`, image: undefined }} />);
    expect(screen.queryByRole('img', { name: /^Foto de/ })).toBeNull();
    expect(container.querySelector('.property-card-photo')).toBeInTheDocument();
  });

  // "Sin datos de requisitos" was shown even when the ad publishes its
  // requirements and only the searcher's own data is missing. Missing data is
  // one muted line, never a pill.
  it.each([
    [[], 'A confirmar: no publica requisitos'],
    [[{ reason: 'missing', rule: { fact: 'guarantee', values: ['caucion'], evidence: 'Sistema FINAER' } }], 'A confirmar: publica requisitos · completá tus datos'],
    [[{ reason: 'unverifiable', rule: { fact: 'income_band', values: ['3'], evidence: 'Ingresos 3 veces el alquiler' } }], 'A confirmar: requisito no verificable'],
  ])('names why eligibility is unknown (%#)', (conditions, line) => {
    render(<PropertyCard listing={{ ...sampleListing, eligibility: { state: 'unknown', conditions } }} />);
    expect(screen.getByText(line)).toBeVisible();
    // The verdict's word and its reason read as one line, not twice.
    expect(screen.getAllByText(/A confirmar/)).toHaveLength(1);
    expect(screen.queryByText('Falta')).toBeNull();
  });

  // Seen live: an unconfirmed requirement left the card silent about what the
  // ad does not say (CONTEXT.md, Unconfirmed requirement).
  it('names the required qualities the ad neither supports nor contradicts', () => {
    render(
      <PropertyCard
        listing={{ ...sampleListing, qualitative_fit: 'unconfirmed', matched: [] }}
        requirements={[
          { type: 'neighborhood', value: 'palermo' },
          { type: 'natural_light', value: 'high' },
          { type: 'outdoor_space', value: 'balcon' },
        ]}
      />,
    );
    expect(
      screen.getByText('A confirmar: luz natural alta · balcón'),
    ).toBeVisible();
  });

  it('shows the street as the title and the rest of the address as the place', () => {
    const { rerender } = render(
      <PropertyCard
        listing={{ ...sampleListing, address: 'Jorge Newbery al 1800, Las Cañitas, Palermo' }}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Jorge Newbery al 1800' }),
    ).toBeVisible();
    expect(screen.getByText('Las Cañitas, Palermo')).toBeVisible();

    // The city adds nothing in a CABA search; the barrio stands in for it.
    rerender(
      <PropertyCard
        listing={{ ...sampleListing, address: 'Humboldt 1900, Capital Federal' }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Humboldt 1900' })).toBeVisible();
    expect(screen.getByText('Palermo')).toBeVisible();
    expect(screen.queryByText(/Capital Federal/)).toBeNull();

    rerender(<PropertyCard listing={{ ...sampleListing, address: undefined }} />);
    expect(
      screen.getByRole('heading', { name: 'Departamento en Palermo' }),
    ).toBeVisible();
  });

  // Seen live: ads write the cross streets after a period, and the whole line
  // became the title. A period after the house number ends the street; one
  // inside an abbreviation ("Av.") does not.
  it.each([
    ['BONPLAND 2348. Entre Paraguay y Charcas', 'BONPLAND 2348', 'Entre Paraguay y Charcas'],
    ['Av. Santa Fe 3200. Piso 4', 'Av. Santa Fe 3200', 'Piso 4'],
  ])('reads "%s" as street and place', (address, street, place) => {
    render(<PropertyCard listing={{ ...sampleListing, address }} />);
    expect(screen.getByRole('heading', { name: street })).toBeVisible();
    expect(screen.getByText(place)).toBeVisible();
  });

  // In the "Calificás" section the word would repeat on every card; the dot
  // stays, named for whoever reads a card on its own.
  it('keeps only the named dot on a card the searcher qualifies for', () => {
    render(
      <PropertyCard
        listing={{ ...sampleListing, eligibility: { state: 'eligible' } }}
      />,
    );
    expect(screen.getByRole('img', { name: 'Calificás' })).toBeInTheDocument();
    expect(screen.queryByText('Calificás')).toBeNull();
  });

  // The Ventana signature: the logo's square means "acá podés alquilar".
  it('marks the street with the orange square only when the searcher qualifies', () => {
    const { container, rerender } = render(
      <PropertyCard listing={{ ...sampleListing, eligibility: { state: 'eligible' } }} />,
    );
    expect(
      container.querySelector('h4 .ventana-mark'),
    ).toHaveAttribute('aria-hidden', 'true');

    for (const state of ['conditionally_eligible', 'unknown', 'ineligible'] as const) {
      rerender(<PropertyCard listing={{ ...sampleListing, eligibility: { state } }} />);
      expect(container.querySelector('.ventana-mark')).toBeNull();
    }
  });

  it('renders property price, expenses, and neighborhood', () => {
    render(<PropertyCard listing={sampleListing} />);

    expect(screen.getByText(/USD 850/i)).toBeVisible();
    expect(screen.getByText(/120\.000/i)).toBeVisible();
    expect(screen.getAllByText(/palermo/i)[0]).toBeVisible();
    expect(screen.getByText(/Humboldt al 1900/i)).toBeVisible();
  });

  it('renders the metrics as one line with only the published fields', () => {
    const { rerender } = render(<PropertyCard listing={sampleListing} />);

    expect(screen.getByText('3 amb · 2 dorm · 1 baño · 65 m²')).toBeVisible();

    rerender(<PropertyCard listing={{ ...sampleListing, bathrooms: null }} />);
    expect(screen.getByText('3 amb · 2 dorm · 65 m²')).toBeVisible();
  });

  it('explicitly warns when expenses are not published rather than showing zero', () => {
    const listingWithoutExpenses: Listing = {
      ...sampleListing,
      expenses: { amount: null, currency: null },
    };

    render(<PropertyCard listing={listingWithoutExpenses} />);

    expect(screen.getByText(/expensas no publicadas/i)).toBeVisible();
  });

  // Published facts quote the ad; an interpretation says it was inferred.
  // The distinction is in the words, so it survives greyscale and a screen reader.
  it('quotes published qualities and marks inferred ones as inferred', () => {
    render(<PropertyCard listing={sampleListing} />);
    const items = within(
      screen.getByRole('list', { name: 'Coincide con lo que pediste' }),
    ).getAllByRole('listitem');

    expect(items.map((item) => item.textContent)).toEqual([
      'Luz natural: alta, «mucha luz natural»',
      'Silencioso, inferida de «al contrafrente con vista abierta»',
      'Contrafrente',
    ]);
  });

  it('gives stated and inferred attributes distinct provenance hooks', () => {
    render(<PropertyCard listing={sampleListing} />);

    const statedItem = screen
      .getByText(/luz natural: alta/i)
      .closest('li') as HTMLLIElement;
    const inferredItem = screen
      .getByText(/silencioso/i)
      .closest('li') as HTMLLIElement;

    expect(statedItem).toHaveClass('is-published');
    expect(inferredItem).toHaveClass('is-inferred');
    expect(statedItem.className).not.toBe(inferredItem.className);
  });

  it('provides a link to the original listing source', () => {
    render(<PropertyCard listing={sampleListing} />);

    const link = screen.getByRole('link', { name: /ver en zonaprop/i });
    expect(link).toHaveAttribute(
      'href',
      'https://www.zonaprop.com.ar/propiedades/departamento-palermo-101.html',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  // The reply's "#N" points at the card by its rank; no card is singled out.
  it('shows the rank and an anchor for it, and never a featured mark', () => {
    const { container } = render(
      <PropertyCard listing={{ ...sampleListing, rank: 4 }} />,
    );

    expect(screen.getByText('#4')).toBeVisible();
    expect(container.querySelector('article')).toHaveAttribute(
      'id',
      'propiedad-4',
    );
    expect(screen.queryByText(/Destacada/)).toBeNull();
  });

  it('offers a single action, to the publication', () => {
    render(<PropertyCard listing={sampleListing} />);

    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Zonaprop · LOUNGE PROPIEDADES S.A.')).toBeVisible();
  });
});

describe('PropertyCard contact intent', () => {
  const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function recordingBackend(status = 201) {
    return vi.fn(async (_path: string, init: RequestInit) => {
      const sent = JSON.parse(init.body as string) as { intent_id: string };
      return new Response(
        JSON.stringify({
          intent_id: sent.intent_id,
          listing_id: '101',
          recorded: true,
        }),
        { status, headers: { 'Content-Type': 'application/json' } },
      );
    });
  }

  const contactControl = () =>
    screen.getByRole('link', { name: 'Ver en Zonaprop' });

  // A polite live region, mounted before it has anything to say so the message
  // is announced. It deliberately avoids role="status": the search workspace
  // owns the page's single status announcement.
  const contactNote = () => {
    const note = document.querySelector('.listing-contact-note');
    expect(note).not.toBeNull();
    expect(note).toHaveAttribute('aria-live', 'polite');
    return note as HTMLElement;
  };

  it('offers a visible, keyboard-reachable publication link on the card', async () => {
    vi.stubGlobal('fetch', recordingBackend());
    render(<PropertyCard listing={sampleListing} />);

    const contact = contactControl();
    expect(contact).toBeVisible();
    expect(contact).toHaveAttribute('href', sampleListing.url);
    expect(contact).toHaveAttribute('rel', 'noopener noreferrer');
    // An icon, not the "↗" character: iOS draws that one as an emoji.
    expect(contact).toHaveTextContent(/^Ver en Zonaprop$/);

    // Reachable by keyboard alone, and Enter activates it like a click.
    await userEvent.tab();
    expect(contact).toHaveFocus();
  });

  it('sends exactly {intent_id, source} to the listing contact-intents path', async () => {
    const fetchMock = recordingBackend();
    vi.stubGlobal('fetch', fetchMock);
    render(<PropertyCard listing={sampleListing} />);

    await userEvent.click(contactControl());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [requestPath, init] = fetchMock.mock.calls[0];
    expect(requestPath).toBe('/api/listings/101/contact-intents');
    expect(init.method).toBe('POST');

    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(['intent_id', 'source']);
    expect(body.source).toBe('search_result_card');
    expect(body.intent_id).toMatch(UUID_V4);
  });

  it('emits one event per deliberate activation, each with a new intent id', async () => {
    const fetchMock = recordingBackend();
    vi.stubGlobal('fetch', fetchMock);
    render(<PropertyCard listing={sampleListing} />);

    await userEvent.click(contactControl());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await userEvent.click(contactControl());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const ids = fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(init.body as string).intent_id,
    );
    expect(new Set(ids).size).toBe(2);

    // The card never keeps its own tally: the backend owns the aggregate.
    expect(screen.queryByText(/\b[12] interesad/i)).toBeNull();
  });

  it('keeps the contact path open but emits nothing when the listing has no stable id', async () => {
    const fetchMock = recordingBackend();
    vi.stubGlobal('fetch', fetchMock);
    const { id: _id, ...untraceable } = sampleListing;
    render(<PropertyCard listing={untraceable} />);

    const contact = contactControl();
    expect(contact).toHaveAttribute('href', sampleListing.url);
    expect(contact).toHaveAttribute('data-contact-tracking', 'unavailable');

    await userEvent.click(contact);

    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(contactNote()).toHaveTextContent(
        /no pudimos registrar tu interés/i,
      ),
    );
  });

  it('never derives the listing id from the publication URL', async () => {
    const fetchMock = recordingBackend();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          id: 'zonaprop-77',
          url: 'https://example.com/9999',
        }}
      />,
    );

    await userEvent.click(contactControl());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/listings/zonaprop-77/contact-intents',
    );
  });

  it('surfaces a lightweight notice when tracking fails, without blocking contact', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    render(<PropertyCard listing={sampleListing} />);

    const contact = contactControl();
    await userEvent.click(contact);

    await waitFor(() =>
      expect(contactNote()).toHaveTextContent(
        /no pudimos registrar tu interés/i,
      ),
    );
    // The searcher is not trapped: no dialog, no disabled control, and the link
    // to the publication is untouched.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(contact).toHaveAttribute('href', sampleListing.url);
    expect(contact).not.toHaveAttribute('aria-disabled');
  });

  it('styles the card actions with theme tokens and one pill shape', () => {
    const css = readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '..',
        'globals.css',
      ),
      'utf8',
    );

    const rule = (selector: string) => {
      const at = css.indexOf(selector);
      expect(at, `${selector} is missing from globals.css`).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };

    // Ink is the action color: the publication link is an outline, an inquiry fills.
    const contact = rule('.property-card-actions .listing-contact {');
    expect(contact).toMatch(/color:\s*var\(--foreground\)/);
    expect(rule('.property-card-actions .listing-inquiry {')).toMatch(
      /background:\s*var\(--primary\)/,
    );
    // No literal colors sneak in beside the tokens.
    expect(contact).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(rule('.property-card-actions :is(a, button) {')).toMatch(
      /border-radius:\s*var\(--radius-pill\)/,
    );
  });

  it('clears the failure notice once a later activation is recorded', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(recordingBackend());
    vi.stubGlobal('fetch', fetchMock);
    render(<PropertyCard listing={sampleListing} />);

    await userEvent.click(contactControl());
    await waitFor(() =>
      expect(contactNote()).toHaveTextContent(/no pudimos registrar/i),
    );

    await userEvent.click(contactControl());
    await waitFor(() => expect(contactNote()).toHaveTextContent(''));
  });
});

describe('PropertyCard eligibility', () => {
  it('carries its eligibility badge and the listing’s condition inside the card', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          rank: 2,
          eligibility: {
            state: 'conditionally_eligible',
            conditions: [
              {
                reason: 'discretionary',
                rule: {
                  fact: 'guarantee',
                  evidence: 'ver cuáles permite la propietaria',
                },
              },
            ],
          },
        }}
      />,
    );
    const badge = screen.getByText('Depende de la inmobiliaria');
    const condition = screen.getByText(/ver cuáles permite la propietaria/);
    expect(badge.closest('article')).not.toBeNull();
    expect(condition.closest('article')).toBe(badge.closest('article'));
  });

  // Seen in the spec 006 verification: a hard income rule whose band straddles
  // the threshold was labeled as the agency's decision; it is the searcher's
  // exact income that decides.
  it.each([
    [['near_line'], 'Depende de tus ingresos'],
    [['near_line', 'discretionary'], 'Depende de tus ingresos y de la inmobiliaria'],
  ])('names who decides a conditional verdict: %j', (reasons, label) => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'conditionally_eligible',
            conditions: reasons.map((reason) => ({
              reason,
              rule: { fact: 'income_band', evidence: 'tripliquen el alquiler' },
            })),
          },
        }}
      />,
    );
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.queryByText('Depende de la inmobiliaria')).toBeNull();
  });
});

describe('PropertyCard qualities', () => {
  // Seen live 2026-09-26: the searcher picked two amenities and the card listed
  // all ten qualities Hausy had parsed from the ad.
  it('shows only the qualities that answer the search', () => {
    const pool = { type: 'amenity', value: 'pileta', provenance: 'stated', evidence: 'PILETA' } as const;
    const gym = { type: 'amenity', value: 'gimnasio', provenance: 'stated', evidence: 'GYM' } as const;
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          attributes: [
            { type: 'amenity', value: 'seguridad', provenance: 'stated', evidence: 'SEGURIDAD' },
            pool,
            { type: 'outdoor_space', value: 'balcon', provenance: 'stated', evidence: 'SALIDA A BALCON' },
            gym,
          ],
          matched: [pool, gym],
        }}
      />,
    );

    const qualities = screen.getByRole('list', { name: 'Coincide con lo que pediste' });
    const items = within(qualities).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Pileta');
    expect(items[1]).toHaveTextContent('Gimnasio');
    expect(screen.queryByText('Balcón')).toBeNull();
    expect(screen.queryByText('Seguridad')).toBeNull();
  });

  // Seen live 2026-09-26: an ad names its amenities in one sentence, and the
  // card quoted that sentence once per amenity.
  it('quotes a sentence once when it names several of the asked qualities', () => {
    const sentence = 'Piscina, SUM, Parrilla, Gimnasio';
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          matched: [
            { type: 'amenity', value: 'gimnasio', provenance: 'stated', evidence: sentence },
            { type: 'amenity', value: 'pileta', provenance: 'stated', evidence: sentence },
          ],
        }}
      />,
    );

    const items = within(screen.getByRole('list', { name: 'Coincide con lo que pediste' })).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Gimnasio · Pileta, «Piscina, SUM, Parrilla, Gimnasio»');
    expect(screen.getAllByText(`«${sentence}»`)).toHaveLength(1);
  });

  it('shows no qualities when the search asked for none', () => {
    render(<PropertyCard listing={{ ...sampleListing, matched: undefined }} />);

    expect(screen.queryByRole('list', { name: 'Coincide con lo que pediste' })).toBeNull();
    expect(screen.queryByText(/luz natural/i)).toBeNull();
  });
});

describe('PropertyCard eligibility reason', () => {
  // The badge says who decides; the line under it says why, with this
  // listing's numbers. The threshold is the engine's, never recomputed here.
  it.each([
    [
      '2000000-3000000',
      'Pide ingresos de $2.478.000. Tu banda llega a $3.000.000: depende de tu monto exacto.',
    ],
    [
      '3000000-',
      'Pide ingresos de $2.478.000. Tu banda empieza en $3.000.000: depende de tu monto exacto.',
    ],
  ])('names the income asked for and the band near it: %s', (band, line) => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'conditionally_eligible',
            conditions: [
              {
                reason: 'near_line',
                threshold: 2478000,
                rule: { fact: 'income_band', values: ['3'] },
              },
            ],
          },
        }}
        situation={{ facts: factsFixture, declared: { income_band: [band] } }}
      />,
    );
    expect(screen.getByText(line)).toBeVisible();
  });

  it('says the agency decides, naming the fact in the catalog words', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'conditionally_eligible',
            conditions: [
              { reason: 'near_line', threshold: 2478000, rule: { fact: 'income_band' } },
              { reason: 'discretionary', rule: { fact: 'guarantee', values: ['caucion'] } },
              { reason: 'discretionary', rule: { fact: 'pets', values: ['none'] } },
            ],
          },
        }}
        situation={{
          facts: factsFixture,
          declared: { income_band: ['2000000-3000000'], guarantee: ['caucion'], pets: ['dog'] },
        }}
      />,
    );
    const lines = screen
      .getAllByText(/^(Pide ingresos|La inmobiliaria)/)
      .map((line) => line.textContent);
    expect(lines).toEqual([
      'Pide ingresos de $2.478.000. Tu banda llega a $3.000.000: depende de tu monto exacto.',
      'La inmobiliaria decide caso por caso si acepta tu garantía.',
      'La inmobiliaria decide caso por caso si acepta tus mascotas.',
    ]);
  });

  it('names what the searcher clears, income band in full', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'eligible',
            met: [
              { fact: 'guarantee', values: ['propietaria', 'caucion'] },
              { fact: 'pets', values: ['none'] },
              { fact: 'income_band', values: ['3'] },
            ],
          },
        }}
        situation={{
          facts: factsFixture,
          declared: { guarantee: ['caucion'], pets: ['none'], income_band: ['2000000-3000000'] },
        }}
      />,
    );
    expect(
      screen.getByText(
        'Cumplís lo que pide: seguro de caución, sin mascotas, tus ingresos de $2.000.000 a $3.000.000.',
      ),
    ).toBeVisible();
  });

  // Spec 007: the documented-income rule reads as the phrase the situation
  // bar uses, never as the bare answer "sí".
  it('names documented income as the searcher declared it', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'eligible',
            met: [
              { fact: 'guarantee', values: ['caucion'] },
              { fact: 'income_documented', values: ['yes'] },
            ],
          },
        }}
        situation={{
          facts: factsFixture,
          declared: { guarantee: ['caucion'], income_documented: ['yes'] },
        }}
      />,
    );
    expect(
      screen.getByText(
        'Cumplís lo que pide: seguro de caución, ingresos comprobables.',
      ),
    ).toBeVisible();
  });

  // Spec 008: a listing that only refuses another guarantee shows what it
  // refuses, in the catalog's words, instead of "Requisito no verificable".
  it('says which guarantee the listing refuses when it never accepted yours', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'unknown',
            conditions: [
              {
                reason: 'unconfirmed',
                rule: {
                  fact: 'guarantee',
                  values: ['caucion'],
                  evidence: 'No se aceptan seguros de caución',
                },
              },
            ],
          },
        }}
        situation={{ facts: factsFixture, declared: { guarantee: ['propietaria'] } }}
      />,
    );
    expect(
      screen.getByText('A confirmar: no acepta seguro de caución'),
    ).toBeVisible();
    expect(screen.queryByText(/requisito no verificable/i)).toBeNull();
  });

  // A missing fact outranks a discretionary rule: the verdict is unknown, so
  // the agency line must not appear on an "A confirmar" card.
  it('adds no line to an unknown verdict, which keeps its own reason', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'unknown',
            conditions: [
              { reason: 'missing', rule: { fact: 'guarantee', values: ['caucion'] } },
              { reason: 'discretionary', rule: { fact: 'pets', values: ['none'] } },
            ],
          },
        }}
        situation={{ facts: factsFixture, declared: { pets: ['dog'] } }}
      />,
    );
    expect(screen.queryByText(/^(Pide ingresos|La inmobiliaria|Cumplís)/)).toBeNull();
    expect(
      screen.getByText('A confirmar: publica requisitos · completá tus datos'),
    ).toBeVisible();
  });
});

describe('PropertyCard for a listing the searcher does not qualify for', () => {
  // Spec 009: opened from an empty search, each card says what it asks for
  // that the searcher lacks, in the catalog's words.
  it('names every unmet requirement under "No calificás"', () => {
    render(
      <PropertyCard
        listing={{
          ...sampleListing,
          eligibility: {
            state: 'ineligible',
            conditions: [
              { reason: 'not_met', rule: { fact: 'guarantee', values: ['caucion'] } },
              { reason: 'not_met', rule: { fact: 'guarantee', values: ['caucion'], operator: 'none_of' } },
              { reason: 'not_met', rule: { fact: 'pets', values: ['none'] } },
              { reason: 'not_met', rule: { fact: 'pets', values: ['none', 'cat'] } },
              { reason: 'not_met', threshold: 2478000, rule: { fact: 'income_band', values: ['3'] } },
              { reason: 'not_met', rule: { fact: 'income_documented', values: ['yes'] } },
              { reason: 'not_met', rule: { fact: 'smoking', evidence: 'No fumadores' } },
            ],
          },
        }}
        situation={{
          facts: factsFixture,
          declared: { guarantee: ['propietaria'], pets: ['dog'], income_band: ['1000000-2000000'], income_documented: ['no'] },
        }}
      />,
    );
    expect(screen.getByText('No calificás')).toBeVisible();
    expect(
      screen.getAllByText(/^(Pide|No acepta)/).map((line) => line.textContent),
    ).toEqual([
      'Pide seguro de caución',
      'No acepta seguro de caución',
      'No acepta mascotas',
      'No acepta perro',
      'Pide ingresos de $2.478.000',
      'Pide ingresos comprobables',
      'Pide: «No fumadores»',
    ]);
  });
});

describe('PropertyCard price alert', () => {
  const flagged: Listing = { ...sampleListing, price_alert: { below_median_pct: 56 } };

  it('names a rent far under its barrio and describes why', () => {
    render(<PropertyCard listing={flagged} />);
    expect(
      screen.getByRole('button', { name: 'Precio muy bajo para la zona' }),
    ).toHaveAccessibleDescription(
      '56% menos por m² que avisos parecidos en Palermo. No pagues seña sin ver la propiedad.',
    );
  });

  it('adds nothing to a card without an alert', () => {
    render(<PropertyCard listing={sampleListing} />);
    expect(screen.queryByRole('button', { name: /Precio muy bajo/ })).toBeNull();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('PropertyCard advertiser', () => {
  it("names the advertiser's record on the portal beside its name", () => {
    render(
      <PropertyCard listing={{ ...sampleListing, agency: 'Yacoub', advertiser_listings: 15182, advertiser_since: 2012 }} />,
    );
    expect(screen.getByText('Zonaprop · Yacoub · 15.182 avisos · desde 2012')).toBeVisible();
  });

  it('flags an advertiser the portal shows no profile for, and describes why', () => {
    render(<PropertyCard listing={{ ...sampleListing, agency: 'Juan', advertiser_no_profile: true }} />);
    expect(
      screen.getByRole('button', { name: 'Particular sin perfil en Zonaprop' }),
    ).toHaveAccessibleDescription(
      'Zonaprop no muestra su historial. No pagues seña sin ver la propiedad.',
    );
    expect(screen.getByText('Zonaprop · Juan')).toBeVisible();
  });

  it('adds nothing for an advertiser never read', () => {
    render(<PropertyCard listing={sampleListing} />);
    expect(screen.getByText('Zonaprop · LOUNGE PROPIEDADES S.A.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /sin perfil/ })).toBeNull();
  });
});

describe('PropertyCard questions', () => {
  const declared = { guarantee: ['caucion'], pets: ['dog'] };
  const situation = { facts: factsFixture, declared };

  function renderAsking(
    listing: Listing = sampleListing,
    questions: Partial<ListingQuestionsValue> = {},
  ) {
    const value: ListingQuestionsValue = {
      busy: false,
      answers: new Map(),
      ask: vi.fn(),
      showAnswer: vi.fn(),
      ...questions,
    };
    render(
      <ListingQuestions value={value}>
        <PropertyCard listing={listing} situation={situation} />
      </ListingQuestions>,
    );
    return value;
  }

  it('asks Hausy about the card from a labeled field, then gives the focus back', async () => {
    const user = userEvent.setup();
    const { ask } = renderAsking();
    const button = screen.getByRole('button', { name: 'Preguntar sobre Humboldt al 1900' });
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await user.click(button);
    const field = screen.getByRole('textbox', { name: 'Preguntale a Hausy sobre Humboldt al 1900' });
    expect(field).toHaveFocus();
    // The same bound POST /api/messages puts on a message.
    expect(field).toHaveAttribute('maxLength', '1000');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.type(field, ' ¿Tiene cochera? {Enter}');

    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 101 }),
      '¿Tiene cochera?',
      'Humboldt al 1900',
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('closes on Escape and returns to its button without asking', async () => {
    const user = userEvent.setup();
    const { ask } = renderAsking();
    const button = screen.getByRole('button', { name: 'Preguntar sobre Humboldt al 1900' });
    await user.click(button);

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(button).toHaveFocus();
    expect(ask).not.toHaveBeenCalled();
  });

  it('suggests what the card leaves open', async () => {
    const user = userEvent.setup();
    const { ask } = renderAsking({
      ...sampleListing,
      expenses: { amount: null as unknown as number, currency: 'ARS' },
      eligibility: { state: 'unknown' },
    });
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt al 1900' }));

    const suggested = within(screen.getByRole('group', { name: 'Preguntas sugeridas' }));
    expect(suggested.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '¿Acepta mi perro?',
      '¿Qué requisitos pide?',
      '¿Cuánto son las expensas?',
    ]);
    await user.click(suggested.getByRole('button', { name: '¿Acepta mi perro?' }));
    expect(ask).toHaveBeenCalledWith(expect.anything(), '¿Acepta mi perro?', 'Humboldt al 1900');
  });

  it('keeps the short answer once Hausy has it, and leads back to it', async () => {
    const user = userEvent.setup();
    const { showAnswer } = renderAsking(sampleListing, {
      answers: new Map([['101', { pending: false, verdict: 'Depende de la inmobiliaria.' }]]),
    });

    expect(screen.getByText('Depende de la inmobiliaria.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Ver respuesta sobre Humboldt al 1900' }));
    expect(showAnswer).toHaveBeenCalledWith('101');
  });

  it('says Hausy is reading while the answer is on its way, and holds the next question', async () => {
    const user = userEvent.setup();
    renderAsking(sampleListing, {
      busy: true,
      answers: new Map([['101', { pending: true, verdict: null }]]),
    });

    expect(screen.getByText('Hausy está leyendo el aviso…')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt al 1900' }));
    for (const button of within(screen.getByRole('group', { name: 'Preguntas sugeridas' })).getAllByRole('button')) {
      expect(button).toBeDisabled();
    }
  });

  it('offers no question where Hausy is not answering', () => {
    render(<PropertyCard listing={sampleListing} />);
    expect(screen.queryByRole('button', { name: /^Preguntar/ })).toBeNull();
  });
});
