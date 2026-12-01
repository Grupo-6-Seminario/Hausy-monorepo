import {
  act,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Listing } from '@/lib/types';
import { SearchExperience } from './components/search-experience';
import { withFacts } from '@/lib/eligibility-facts.fixture';
import {
  clearSituation,
  loadSituation,
  saveSituation,
  skipSituation,
} from '@/lib/situation-storage';

const sampleListing: Listing = {
  id: 101,
  source: 'zonaprop',
  url: 'https://www.zonaprop.com.ar/101',
  neighborhood: 'palermo',
  address: 'Humboldt 1900',
  description: 'Muy luminoso',
  price: { amount: 900, currency: 'USD' },
  expenses: { amount: 110000, currency: 'ARS' },
  rooms: 2,
  bedrooms: 1,
  bathrooms: 1,
  total_area_m2: 50,
  attributes: [
    {
      type: 'natural_light',
      value: 'high',
      provenance: 'stated',
      evidence: 'Muy luminoso',
    },
  ],
};
sampleListing.matched = sampleListing.attributes;

beforeEach(() => {
  window.sessionStorage.clear();
  // A page keeps its situation in memory when storage is unavailable, as it
  // is here; each test is a fresh page. These journeys skipped the interview
  // on an earlier visit; 'the situation' starts from nothing.
  clearSituation();
  skipSituation();
});

afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
  vi.unstubAllGlobals();
});

// localStorage is not available in this test environment; stub it the way the
// theme tests do.
function installStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
}

// Answers every turn the way the backend does, echoing the qualification the
// request carried as the one the verdicts used.
function echoTurns() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body: unknown = JSON.parse(
      typeof init?.body === 'string' ? init.body : '{}',
    );
    const qualification =
      typeof body === 'object' && body !== null && 'qualification' in body
        ? body.qualification
        : {};
    return Response.json({
      reply: 'Respuesta del agente.',
      listings: [
        { ...sampleListing, rank: 1, eligibility: { state: 'eligible' } },
      ],
      qualification,
    });
  });
}

function sentBodies(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => url === '/api/agent')
    .map(([, init]) => JSON.parse(String(init.body)));
}

// The composer's own submit: the closing call to action shares its name.
// jsdom gives <search> no landmark role, so the form is reached via its field.
function composerSubmit() {
  const form = screen
    .getByRole('textbox', { name: /qué estás buscando/i })
    .closest('form') as HTMLFormElement;
  return within(form).getByRole('button', { name: 'Buscar' });
}

describe('SearchExperience', () => {
  it('uses the Hausy company name throughout the primary experience', () => {
    render(<SearchExperience />);
    const previousCompanyName = ['An', 'gus'].join('');

    expect(screen.getByRole('link', { name: 'Hausy, inicio' })).toBeVisible();
    expect(document.body).not.toHaveTextContent(previousCompanyName);
  });

  it('makes the prompt the primary action with the luminary canvas beneath it', () => {
    render(<SearchExperience />);

    const textbox = screen.getByRole('textbox', {
      name: /qué estás buscando/i,
    });
    expect(textbox).toBeVisible();
    expect(
      composerSubmit(),
    ).toBeVisible();
    expect(document.querySelector('[data-prompt-luminary]')).toBeInstanceOf(
      HTMLCanvasElement,
    );
    expect(document.querySelector('[data-prompt-stage]')).toHaveAttribute(
      'data-active',
      'false',
    );
  });

  it('presents the agent explanation as a readable recommendation brief', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            reply: [
              '## Por qué las elegí',
              '1. **#1 Humboldt 1900**: prioriza la luz natural y mantiene el presupuesto.',
              '2. **#2 Thames 2200**: ofrece más silencio, pero queda un poco más lejos.',
              '',
              '## Qué falta confirmar',
              '- El aviso no publica orientación.',
            ].join('\n'),
            listings: [sampleListing],
            requirements: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )),
    );
    render(<SearchExperience />);

    await user.type(screen.getByRole('textbox'), 'Busco mucha luz{Enter}');

    const log = await screen.findByRole('log', {
      name: /conversación con Hausy/i,
    });
    // The reply reveals a few characters per frame; wait for its last line.
    await within(log).findByText('El aviso no publica orientación.');
    const explanation = within(log).getByRole('region', {
      name: /explicación de Hausy/i,
    });
    expect(
      within(explanation).getByRole('heading', { name: 'Por qué las elegí' }),
    ).toBeVisible();
    expect(within(explanation).getAllByRole('listitem')).toHaveLength(3);
    expect(
      within(explanation).getByRole('button', { name: 'Ver la propiedad #1' }),
    ).toBeVisible();
    expect(within(explanation).queryByText(/\*\*/)).toBeNull();
    // "#1" in the reply names a card the page can reach by its rank.
    expect(document.getElementById('propiedad-1')).toHaveTextContent(
      'Humboldt 1900',
    );
    // The workspace drops the composer's GPU wash.
    expect(document.querySelector('[data-prompt-luminary]')).toBeNull();
  });

  it('keeps an empty query in place and explains what is missing', async () => {
    const user = userEvent.setup();
    render(<SearchExperience />);

    await user.click(composerSubmit());

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Contanos al menos una necesidad o preferencia.',
    );
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('opens the workspace as one animated change before asking Hausy, and sends a follow-up without one', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ reply: 'Respuesta del agente.', listings: [] }),
      );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    // The browser captures the old view before it lets the page change.
    let captureOldView = () => {};
    const startViewTransition = vi.fn((update: () => void) => {
      const updated = new Promise<void>((resolve) => {
        captureOldView = () => {
          update();
          resolve();
        };
      });
      return {
        updateCallbackDone: updated,
        ready: updated,
        finished: new Promise<void>(() => {}),
      };
    });
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: startViewTransition,
    });
    try {
      render(<SearchExperience />);

      await user.type(screen.getByRole('textbox'), 'Dos ambientes{Enter}');

      expect(startViewTransition).toHaveBeenCalledOnce();
      expect(document.documentElement).toHaveAttribute(
        'data-morphing',
        'workspace',
      );
      expect(
        screen.getByRole('heading', {
          name: 'Encontrá dónde podés alquilar',
        }),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();

      await act(async () => captureOldView());

      expect(
        screen.getByRole('heading', { name: 'Tu búsqueda' }),
      ).toBeVisible();
      expect(screen.getByText('Dos ambientes')).toBeVisible();
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/agent', expect.anything()),
      );
      await screen.findByText('Respuesta del agente.');

      // A follow-up is frequent: it joins the conversation with a short fade
      // of its own, not a page-wide transition.
      await user.type(screen.getByRole('textbox'), 'Con balcón{Enter}');
      expect(startViewTransition).toHaveBeenCalledOnce();
      expect(screen.getByText('Con balcón')).toBeVisible();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      document.documentElement.removeAttribute('data-morphing');
    }
  });

  it('prefills the landing situation from a signed-in profile', async () => {
    installStorage({ hausy_signed_in: '1' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ guarantee: ['caucion'] }));
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    expect(await screen.findByText('Caución')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/me/qualification',
      expect.anything(),
    );
  });

  it('shows the qualification in use and lets the user edit it', async () => {
    const user = userEvent.setup();
    saveSituation({
      guarantee: ['propietaria'],
      income_band: ['2000000-3000000'],
    });
    vi.stubGlobal('fetch', withFacts(echoTurns()));
    render(<SearchExperience />);

    await user.type(screen.getByRole('textbox'), 'Alquiler en Palermo{Enter}');

    expect(
      await screen.findByText('Garantía propietaria · $2M a $3M'),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    // The interview starts from what was already declared.
    const interview = await within(screen.getByRole('log')).findByRole(
      'region',
      { name: '¿Qué garantía tenés?' },
    );
    expect(
      within(interview).getByRole('button', { name: 'Propietaria' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  // Seen in the app: the chips showed the backend field ("max price 1000
  // USD", "neighborhood palermo") instead of a phrase the searcher reads.
  it('names each condition it is using as a short Spanish phrase', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(
        Response.json({
          reply: 'Respuesta del agente.',
          listings: [sampleListing],
          requirements: [
            { type: 'max_price', value: '1000 USD' },
            { type: 'min_rooms', value: '3' },
            { type: 'max_rooms', value: '3' },
            { type: 'neighborhood', value: 'villa_crespo' },
            { type: 'operation', value: 'alquiler' },
            { type: 'amenity', value: 'cochera' },
            { type: 'excluye_exposure', value: 'contrafrente' },
          ],
        }),
      )),
    );
    render(<SearchExperience />);

    await user.type(screen.getByRole('textbox'), 'Con balcón{Enter}');

    const criteria = await screen.findByRole('list', {
      name: 'Criterios que estoy usando',
    });
    expect(
      within(criteria)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual([
      'Hasta USD 1.000',
      '3 ambientes',
      'Villa Crespo',
      'Con cochera',
      'Sin contrafrente',
    ]);
  });

  it('starts a new line on Shift+Enter without sending', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    await user.type(
      screen.getByRole('textbox'),
      'Mucha luz{Shift>}{Enter}{/Shift}y poco ruido',
    );

    expect(screen.getByRole('textbox')).toHaveValue('Mucha luz\ny poco ruido');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a nuanced query and renders property listings in box card fashion inline', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          reply: 'Entendido. Encontré 1 propiedad con excelente luz natural.',
          listings: [sampleListing],
          requirements: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    const query =
      'Busco dos dormitorios en Palermo, hasta USD 1.000. Priorizo luz natural y poco ruido por encima del balcón.';

    await user.type(screen.getByRole('textbox'), query);
    await user.click(composerSubmit());

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(query),
      }),
    );

    expect(
      await screen.findByText(
        'Entendido. Encontré 1 propiedad con excelente luz natural.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Humboldt 1900')).toBeVisible();
    expect(screen.getByText(/USD 900/i)).toBeVisible();
    expect(screen.getByText(/luz natural: alta/i)).toBeVisible();
    // Modal dialog is NOT rendered
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('allows multi-turn interaction without blocking modal dialogs', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: 'Primer turno: 1 propiedad encontrada.',
            listings: [sampleListing],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: 'Segundo turno: requisitos actualizados.',
            listings: [
              {
                ...sampleListing,
                id: 102,
                address: 'Thames 2200',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    const input = screen.getByRole('textbox');
    await user.type(input, 'Busco en Palermo{Enter}');

    expect(
      await screen.findByText('Primer turno: 1 propiedad encontrada.'),
    ).toBeVisible();
    expect(screen.getByText('Humboldt 1900')).toBeVisible();

    // Query box remains editable and in view for follow-up questions
    await user.clear(input);
    await user.type(input, '¿Tienen balcón?{Enter}');

    expect(
      await screen.findByText('Segundo turno: requisitos actualizados.'),
    ).toBeVisible();
    expect(screen.getByText('Thames 2200')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps completed user and agent turns visible and clears the composer for a follow-up', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            reply: 'Encontré una opción que prioriza luz y silencio.',
            listings: [sampleListing],
            requirements: [{ type: 'barrio', value: 'Palermo' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )),
    );
    render(<SearchExperience />);

    const composer = screen.getByRole('textbox', {
      name: /qué estás buscando/i,
    });
    await user.type(composer, 'Quiero vivir en Palermo con mucha luz{Enter}');

    expect(
      await screen.findByRole('log', { name: /conversación con Hausy/i }),
    ).toBeVisible();
    expect(
      screen.getByText('Quiero vivir en Palermo con mucha luz'),
    ).toBeVisible();
    expect(
      await screen.findByText(
        'Encontré una opción que prioriza luz y silencio.',
      ),
    ).toBeVisible();
    expect(composer).toHaveValue('');
    expect(composer).toHaveFocus();
  });

  it('keeps the current shortlist visible while Hausy handles a follow-up', async () => {
    const user = userEvent.setup();
    let finishFollowUp: ((response: Response) => void) | undefined;
    const followUpResponse = new Promise<Response>((resolve) => {
      finishFollowUp = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: 'Primera selección.',
            listings: [sampleListing],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockReturnValueOnce(followUpResponse);
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    const composer = screen.getByRole('textbox');
    await user.type(composer, 'Busco algo luminoso{Enter}');
    expect(await screen.findByText('Primera selección.')).toBeVisible();

    await user.type(composer, '¿Y si priorizamos silencio?{Enter}');

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Buscando en avisos de CABA',
    );
    expect(document.querySelector('[data-prompt-stage]')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(screen.getByText('Humboldt 1900')).toBeVisible();

    finishFollowUp?.(
      new Response(
        JSON.stringify({
          reply: 'Selección actualizada.',
          listings: [sampleListing],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    expect(await screen.findByText('Selección actualizada.')).toBeVisible();
  });

  it('lets the user stop a slow request and restores the message for editing', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    });
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    const composer = screen.getByRole('textbox');
    await user.type(composer, 'Dos dormitorios y poco ruido{Enter}');
    await user.click(await screen.findByRole('button', { name: /detener/i }));

    expect(fetchMock.mock.calls[0][1]?.signal).toHaveProperty('aborted', true);
    expect(composer).toHaveValue('Dos dormitorios y poco ruido');
    expect(composer).toHaveFocus();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('exposes the same search journey as a structured browser tool returning listings', async () => {
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            reply: 'Respuesta del agente.',
            listings: [sampleListing],
            requirements: [],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )),
    );
    const registerTool = vi.fn();
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: { registerTool },
    });
    render(<SearchExperience />);

    expect(registerTool).toHaveBeenCalledOnce();
    const tool = registerTool.mock.calls[0][0];
    expect(tool.name).toBe('search_properties');

    const result = await tool.execute({
      query: 'Dos dormitorios con luz natural',
    });

    expect(await screen.findByText('Respuesta del agente.')).toBeVisible();
    expect(screen.getByText('Humboldt 1900')).toBeVisible();
    expect(result).toMatchObject({
      status: 'complete',
      query: 'Dos dormitorios con luz natural',
      reply: 'Respuesta del agente.',
      listings: [sampleListing],
    });
  });
});

it.each(['json', 'stream', 'clarification'])(
  'uses the server qualification for an inquiry after a %s turn',
  async (transport) => {
    const user = userEvent.setup();
    const turn = {
      reply: 'Encontré una propiedad.',
      qualification: { guarantee: ['caucion'] },
      listings: [{ ...sampleListing, managed: true, eligibility: { state: 'eligible' } }],
      requirements: [],
    };
    let asked = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (input === '/api/agent') {
        if (transport === 'clarification' && !asked) {
          asked = true;
          return Response.json({ clarification: {
            id: 'guarantee', source: 'garantía', kind: 'qualification',
            prompt: '¿Qué garantía tenés?',
            choices: [{ id: 'caucion', label: 'Seguro de caución' }],
          } });
        }
        if (transport === 'stream') {
          return new Response(
            [JSON.stringify({ type: 'results', ...turn }), JSON.stringify({ type: 'done', ...turn })].join('\n') + '\n',
            { headers: { 'Content-Type': 'application/x-ndjson' } },
          );
        }
        return Response.json(turn);
      }
      if (input === '/api/listings/101/inquiries/preview') {
        return Response.json({
          listing_id: '101', property: 'Humboldt 1900', agency: 'Demo', name: '',
          eligibility: 'eligible', requirements: [],
        });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox', { name: /qué estás buscando/i }), 'Tengo caución y busco en Palermo{Enter}');
    if (transport === 'clarification') {
      await user.click(await screen.findByRole('radio', { name: 'Seguro de caución' }));
      await user.click(screen.getByRole('button', { name: 'Continuar búsqueda' }));
    }
    await user.click(await screen.findByRole('button', { name: 'Consultar' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/listings/101/inquiries/preview', expect.anything()));
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/listings/101/inquiries/preview');
    const body = call?.[1]?.body;
    if (typeof body !== 'string') throw new Error('Expected a JSON inquiry request');
    expect(JSON.parse(body).qualification).toEqual({ guarantee: ['caucion'] });
  },
);

// A streamed turn the test writes one NDJSON event at a time.
function streamedTurn() {
  const encoder = new TextEncoder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    },
  });
  return {
    response: new Response(body, {
      headers: { 'Content-Type': 'application/x-ndjson' },
    }),
    push: (event: object) =>
      act(async () =>
        stream.enqueue(encoder.encode(JSON.stringify(event) + '\n')),
      ),
    end: () => act(async () => stream.close()),
  };
}

// Animation frames the test runs by hand.
function manualFrames() {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queue.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    run(count = 1) {
      for (let i = 0; i < count; i++) {
        const due = [...queue.values()];
        queue.clear();
        act(() => due.forEach((callback) => callback(performance.now())));
      }
    },
  };
}

const twoRoomsInPalermo = [
  { type: 'neighborhood', value: 'palermo' },
  { type: 'min_rooms', value: '2' },
  { type: 'max_rooms', value: '2' },
  { type: 'operation', value: 'alquiler' },
];

describe('the conversation while a turn streams', () => {
  it('keeps the same reply node when the turn completes, and drains the text by frames', async () => {
    const user = userEvent.setup();
    const frames = manualFrames();
    const turn = streamedTurn();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValueOnce(turn.response)),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Dos ambientes{Enter}');

    const log = await screen.findByRole('log');
    await turn.push({
      type: 'results',
      listings: [{ ...sampleListing, rank: 1 }],
      requirements: twoRoomsInPalermo,
    });
    const streamed = '0123456789'.repeat(10);
    await turn.push({ type: 'reply', delta: streamed });
    const reply = () =>
      within(log).getByRole('region', { name: 'Explicación de Hausy' });

    // A buffer of 100 shows 10, then ceil(90 / 10) = 9, then 9 more.
    frames.run();
    expect(reply().textContent).toBe(streamed.slice(0, 10));
    frames.run();
    expect(reply().textContent).toBe(streamed.slice(0, 19));
    frames.run();
    expect(reply().textContent).toBe(streamed.slice(0, 28));

    const item = log.lastElementChild;
    const itemClass = item?.className;
    const final = `${streamed} y la cierro.`;
    await turn.push({
      type: 'done',
      reply: final,
      listings: [{ ...sampleListing, rank: 1 }],
      requirements: twoRoomsInPalermo,
    });
    await turn.end();

    // Completing the turn continues the drain where it was: no jump back.
    expect(final.startsWith(reply().textContent ?? '')).toBe(true);
    frames.run(40);
    expect(reply().textContent).toBe(final);
    // The same element, with the same classes: nothing remounts or replays.
    expect(log.lastElementChild).toBe(item);
    expect(item?.className).toBe(itemClass);
    expect(item).toBeInTheDocument();
  });

  it('shows one progress indicator built from what the stream reports', async () => {
    const user = userEvent.setup();
    const turn = streamedTurn();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValueOnce(turn.response)),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Dos ambientes{Enter}');

    expect(await screen.findByRole('status')).toHaveTextContent(
      /^Buscando en avisos de CABA$/,
    );

    await turn.push({
      type: 'results',
      listings: [{ ...sampleListing, rank: 1 }],
      requirements: twoRoomsInPalermo,
      hidden_ineligible: 5,
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Entendí: Palermo · 2 ambientes1 aviso · 5 no aceptan tu situación',
      ),
    );

    await turn.push({ type: 'reply', delta: 'El #1 queda en Palermo.' });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByText(/Consultando el inventario/)).toBeNull();
  });

  it('leaves out the refused count when nothing was refused', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi.fn().mockResolvedValue(
          Response.json({
            reply: 'Una opción.',
            listings: [{ ...sampleListing, rank: 1 }],
            requirements: [{ type: 'neighborhood', value: 'palermo' }],
          }),
        ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');

    expect(await screen.findByText('1 aviso')).toBeVisible();
    expect(screen.getByText('Entendí: Palermo')).toBeVisible();
  });

  it('scrolls to and highlights the card a "#N" names', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi.fn().mockResolvedValue(
          Response.json({
            reply: 'El #1 queda en Palermo.',
            listings: [{ ...sampleListing, rank: 1 }],
          }),
        ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');

    await user.click(
      await screen.findByRole('button', { name: 'Ver la propiedad #1' }),
    );

    const card = document.getElementById('propiedad-1');
    expect(scrollIntoView.mock.contexts).toEqual([card]);
    expect(card).toHaveAttribute('data-highlighted');
    await waitFor(() => expect(card).not.toHaveAttribute('data-highlighted'));
  });
});

describe('editable criteria', () => {
  const light = { type: 'natural_light', value: 'high' };
  const palermo = { type: 'neighborhood', value: 'palermo' };
  const minRooms = { type: 'min_rooms', value: '2' };
  const maxRooms = { type: 'max_rooms', value: '2' };

  // The first turn returns the chips; the next ones wait for the test.
  function conversation() {
    const later: ((response: Response) => void)[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          reply: 'Primera selección.',
          listings: [{ ...sampleListing, rank: 1 }],
          requirements: [palermo, light, minRooms, maxRooms],
        }),
      )
      .mockImplementation(
        () => new Promise<Response>((resolve) => later.push(resolve)),
      );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    const sent = () => sentBodies(fetchMock).at(-1);
    const answer = (requirements: object[], reply = 'Listo.') =>
      act(async () =>
        later.shift()?.(
          Response.json({
            reply,
            listings: [{ ...sampleListing, rank: 1 }],
            requirements,
          }),
        ),
      );
    const fail = (status: number) =>
      act(async () =>
        later.shift()?.(
          Response.json(
            { error: 'Esa condición ya no está en la búsqueda.', code: 'stale' },
            { status },
          ),
        ),
      );
    return { sent, answer, fail };
  }

  async function searched(user: ReturnType<typeof userEvent.setup>) {
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo con luz{Enter}');
    await screen.findByText('Primera selección.');
  }

  it('removes a chip by its requirements, dims the list meanwhile and undoes with restore', async () => {
    const user = userEvent.setup();
    const { sent, answer } = conversation();
    await searched(user);

    await user.click(
      screen.getByRole('button', { name: 'Quitar Luz natural: alta' }),
    );

    expect(sent()).toEqual({
      session_id: expect.stringMatching(/^browser-/),
      remove: [light],
      qualification: {},
    });
    const log = screen.getByRole('log');
    expect(
      within(log).getByText('Quito la condición «Luz natural: alta»'),
    ).toBeVisible();
    expect(within(log).getByText(/enviado desde el chip/)).toBeVisible();
    // The list stays, dimmed and busy; the chip leaves at once.
    const results = screen.getByRole('region', { name: 'Análisis y resultados' });
    expect(results).toHaveAttribute('aria-busy', 'true');
    expect(within(results).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Actualizando…',
    );
    expect(within(results).getByText('Humboldt 1900')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Quitar Luz natural: alta' }),
    ).toBeNull();

    await answer([palermo, minRooms, maxRooms], 'Saqué esa condición. Ahora hay 4 avisos.');
    await screen.findByText('Saqué esa condición. Ahora hay 4 avisos.');
    expect(results).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByText('No pude sacarlo')).toBeNull();

    await user.click(within(log).getByRole('button', { name: 'Deshacer' }));
    expect(sent()).toMatchObject({ restore: [light] });
    expect(sent()).not.toHaveProperty('message');
    expect(within(log).getByText('Vuelvo a sumar «Luz natural: alta»')).toBeVisible();

    await answer([palermo, light, minRooms, maxRooms], 'Volví a sumar esa condición. Ahora hay 2 avisos.');
    await screen.findByText('Volví a sumar esa condición. Ahora hay 2 avisos.');
    expect(
      screen.getByRole('button', { name: 'Quitar Luz natural: alta' }),
    ).toBeVisible();
    // Nothing is left to undo once it is back.
    expect(within(log).queryByRole('button', { name: 'Deshacer' })).toBeNull();
  });

  it('removes both bounds of a merged range chip', async () => {
    const user = userEvent.setup();
    const { sent } = conversation();
    await searched(user);

    await user.click(screen.getByRole('button', { name: 'Quitar 2 ambientes' }));

    expect(sent()).toMatchObject({ remove: [minRooms, maxRooms] });
  });

  it('says so and keeps the chip when Hausy refuses the removal', async () => {
    const user = userEvent.setup();
    const { fail } = conversation();
    await searched(user);

    await user.click(
      screen.getByRole('button', { name: 'Quitar Luz natural: alta' }),
    );
    await fail(409);

    expect(await screen.findByText('No pude sacarlo')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Quitar Luz natural: alta' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull();
    // The composer stays the searcher's own.
    expect(screen.getByRole('textbox')).toHaveValue('');
  });
});

describe('failures and clarifications', () => {
  it('explains a network failure in Spanish and retries the same message', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        Response.json({ reply: 'Ahora sí.', listings: [sampleListing] }),
      );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Busco en Palermo{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos buscar. Probá de nuevo',
    );
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Ahora sí.')).toBeVisible();
    const messages = fetchMock.mock.calls
      .filter(([url]) => url === '/api/agent')
      .map(([, init]) => JSON.parse(init.body).message);
    expect(messages).toEqual(['Busco en Palermo', 'Busco en Palermo']);
  });

  it('shows the request in the conversation while a clarification answer runs', async () => {
    const user = userEvent.setup();
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(
            Response.json({
              clarification: {
                id: 'q1',
                request: 'Busco dos habitaciones en Palermo',
                source: 'dos habitaciones',
                prompt: '¿Ambientes o dormitorios?',
                kind: 'search',
                choices: [{ id: 'dormitorios', label: 'Dos dormitorios' }],
              },
            }),
          )
          .mockReturnValueOnce(
            new Promise<Response>((resolve) => (finish = resolve)),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(
      screen.getByRole('textbox'),
      'Busco dos habitaciones en Palermo{Enter}',
    );
    await user.click(await screen.findByRole('radio', { name: 'Dos dormitorios' }));
    await user.click(screen.getByRole('button', { name: 'Continuar búsqueda' }));

    const log = await screen.findByRole('log');
    expect(
      within(log).getByText('Busco dos habitaciones en Palermo'),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: '¿Ambientes o dormitorios?' }),
    ).toBeNull();

    await act(async () =>
      finish(Response.json({ reply: 'Dos dormitorios, entonces.', listings: [] })),
    );
    expect(await screen.findByText('Dos dormitorios, entonces.')).toBeVisible();
  });
});

describe('the situation', () => {
  beforeEach(() => clearSituation());

  async function search(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole('textbox'), 'Alquiler en Palermo{Enter}');
    await screen.findByText('Respuesta del agente.');
  }

  it('asks in the conversation once, then searches again with the answers', async () => {
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await search(user);

    const log = screen.getByRole('log');
    const interview = await within(log).findByRole('region', {
      name: '¿Qué garantía tenés?',
    });
    expect(within(interview).getByText('1 de 4')).toBeVisible();
    expect(within(interview).getByRole('heading')).toHaveFocus();
    await user.click(
      within(interview).getByRole('button', { name: 'Seguro de caución' }),
    );
    // Each answer moves on by itself.
    await within(log).findByRole('heading', {
      name: '¿Podés comprobar ingresos?',
    });
    await user.click(within(log).getByRole('button', { name: 'Sí' }));
    await within(log).findByRole('heading', { name: '¿Cuánto ganás por mes?' });
    await user.click(within(log).getByRole('button', { name: '$2M a $3M' }));
    await within(log).findByRole('heading', { name: '¿Tenés mascotas?' });
    expect(within(log).getByText('4 de 4')).toBeVisible();
    await user.click(within(log).getByRole('button', { name: 'Perro' }));

    await waitFor(() => expect(sentBodies(fetchMock)).toHaveLength(2));
    expect(sentBodies(fetchMock)[1]).toMatchObject({
      message: 'Alquiler en Palermo',
      qualification: {
        guarantee: ['caucion'],
        income_documented: ['yes'],
        income_band: ['2000000-3000000'],
        pets: ['dog'],
      },
    });
    expect(
      await screen.findByText(
        'Caución · ingresos comprobables · perro · $2M a $3M',
      ),
    ).toBeVisible();
    expect(within(log).queryByRole('region', { name: /\?$/ })).toBeNull();
    // The answers join the search's chips, each one a way to change it.
    const chips = within(screen.getByRole('list', { name: 'Tu situación' }));
    for (const name of [
      'Caución, cambiar garantía',
      'Ingresos comprobables, cambiar ingresos comprobables',
      '$2M a $3M, cambiar ingreso mensual',
      'Perro, cambiar mascotas',
    ]) {
      expect(chips.getByRole('button', { name })).toBeVisible();
    }
    // The same message went again; the log says why.
    expect(screen.getByText('de nuevo, con tu situación')).toBeVisible();
    expect(loadSituation().data).toEqual({
      guarantee: ['caucion'],
      income_documented: ['yes'],
      income_band: ['2000000-3000000'],
      pets: ['dog'],
    });
  });

  it('asks one answer again from its chip', async () => {
    saveSituation({ guarantee: ['caucion'] });
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await search(user);
    await user.click(
      screen.getByRole('button', { name: 'Caución, cambiar garantía' }),
    );

    const interview = await within(screen.getByRole('log')).findByRole(
      'region',
      { name: '¿Qué garantía tenés?' },
    );
    expect(within(interview).queryByText(/de 4/)).toBeNull();
    expect(
      within(interview).getByRole('button', { name: 'Seguro de caución' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await user.click(
      within(interview).getByRole('button', { name: 'Propietaria' }),
    );

    await waitFor(() => expect(sentBodies(fetchMock)).toHaveLength(2));
    expect(sentBodies(fetchMock)[1].qualification).toEqual({
      guarantee: ['propietaria'],
    });
  });

  it('asks while the first search is still running, and keeps asking when it lands', async () => {
    const user = userEvent.setup();
    let finish: (response: Response) => void = () => {};
    const fetchMock = echoTurns();
    const echo = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Alquiler en Palermo{Enter}');

    await user.click(
      await screen.findByRole('button', { name: 'Sumar garantía' }),
    );
    const log = screen.getByRole('log');
    await within(log).findByRole('region', { name: '¿Qué garantía tenés?' });

    // The first results do not replace the question being answered.
    await act(async () =>
      finish(
        Response.json({
          reply: 'Respuesta del agente.',
          listings: [
            { ...sampleListing, rank: 1, eligibility: { state: 'eligible' } },
          ],
          qualification: {},
        }),
      ),
    );
    await screen.findByText('Respuesta del agente.');
    const interview = within(log).getByRole('region', {
      name: '¿Qué garantía tenés?',
    });
    expect(within(interview).queryByText(/de 4/)).toBeNull();

    fetchMock.mockImplementation(echo);
    await user.click(
      within(interview).getByRole('button', { name: 'Seguro de caución' }),
    );
    await waitFor(() => expect(sentBodies(fetchMock)).toHaveLength(2));
    expect(sentBodies(fetchMock)[1].qualification).toEqual({
      guarantee: ['caucion'],
    });
  });

  it('declares it on the landing from one line, before the first search', async () => {
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    await user.click(
      await screen.findByRole('button', { name: 'Sumá tu garantía e ingresos' }),
    );
    const interview = screen.getByRole('dialog', {
      name: '¿Qué garantía tenés?',
    });
    await user.click(
      within(interview).getByRole('button', { name: 'Seguro de caución' }),
    );
    await within(interview).findByRole('heading', {
      name: '¿Podés comprobar ingresos?',
    });
    await user.click(within(interview).getByRole('button', { name: 'Sí' }));
    await within(interview).findByRole('heading', {
      name: '¿Cuánto ganás por mes?',
    });
    await user.click(
      within(interview).getByRole('button', { name: 'Prefiero no decir' }),
    );
    await within(interview).findByRole('heading', { name: '¿Tenés mascotas?' });
    await user.click(within(interview).getByRole('button', { name: 'Perro' }));

    expect(
      await screen.findByText('Caución · ingresos comprobables · perro'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/agent', expect.anything());

    await search(user);
    expect(sentBodies(fetchMock)[0].qualification).toEqual({
      guarantee: ['caucion'],
      income_documented: ['yes'],
      pets: ['dog'],
    });
    // Already declared: the results do not offer the interview again.
    expect(within(screen.getByRole('log')).queryByRole('region', { name: /\?$/ })).toBeNull();
  });

  it('keeps "Ahora no" undeclared and does not offer it again', async () => {
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    const first = render(<SearchExperience />);
    await search(user);
    const log = screen.getByRole('log');
    const interview = await within(log).findByRole('region', { name: /\?$/ });
    await user.click(
      within(interview).getByRole('button', { name: 'Ahora no' }),
    );

    expect(within(log).queryByRole('region', { name: /\?$/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Sumá tu garantía e ingresos' }),
    ).toHaveFocus();
    // Each answer stays a chip away.
    expect(
      screen.getByRole('button', { name: 'Sumar garantía' }),
    ).toBeVisible();
    expect(sentBodies(fetchMock)).toHaveLength(1);
    expect(loadSituation()).toEqual({ data: null, skipped: true });

    // Another visit within 30 days searches without it.
    first.unmount();
    window.sessionStorage.clear();
    render(<SearchExperience />);
    await search(user);
    expect(
      within(screen.getByRole('log')).queryByRole('region', { name: /\?$/ }),
    ).toBeNull();
  });

  it('does not search again when an answer changes nothing', async () => {
    saveSituation({ guarantee: ['caucion'] });
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await search(user);
    await user.click(
      screen.getByRole('button', { name: 'Caución, cambiar garantía' }),
    );
    await user.click(
      within(screen.getByRole('log')).getByRole('button', {
        name: 'Seguro de caución',
      }),
    );

    await waitFor(() =>
      expect(
        within(screen.getByRole('log')).queryByRole('region', { name: /\?$/ }),
      ).toBeNull(),
    );
    expect(sentBodies(fetchMock)).toHaveLength(1);
  });

  it('closes on Escape as "Ahora no"', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', withFacts(echoTurns()));
    render(<SearchExperience />);
    await search(user);
    const log = screen.getByRole('log');
    await within(log).findByRole('region', { name: /\?$/ });
    await user.keyboard('{Escape}');

    expect(within(log).queryByRole('region', { name: /\?$/ })).toBeNull();
    expect(loadSituation().skipped).toBe(true);
  });

  it('brings back what this device kept, on the landing and in the search', async () => {
    saveSituation({ guarantee: ['caucion'], pets: ['dog'] });
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);

    expect(await screen.findByText('Caución · perro')).toBeVisible();
    await search(user);
    expect(sentBodies(fetchMock)[0].qualification).toEqual({
      guarantee: ['caucion'],
      pets: ['dog'],
    });
    expect(screen.getByText('Caución · perro')).toBeVisible();
    expect(within(screen.getByRole('log')).queryByRole('region', { name: /\?$/ })).toBeNull();
  });

  it('forgets everything on "Borrar mis datos" and searches without it', async () => {
    saveSituation({ guarantee: ['caucion'] });
    const user = userEvent.setup();
    const fetchMock = echoTurns();
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await search(user);
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    await user.click(
      await within(screen.getByRole('log')).findByRole('button', {
        name: 'Borrar mis datos',
      }),
    );

    await waitFor(() => expect(sentBodies(fetchMock)).toHaveLength(2));
    expect(sentBodies(fetchMock)[1].qualification).toEqual({});
    expect(loadSituation().data).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'Sumá tu garantía e ingresos' }),
    ).toBeVisible();
  });

  // Seen after "Empezar de nuevo": the landing said "Opcional" while the
  // qualification was still applied.
  it('shows on the landing the qualification still in use after starting over', async () => {
    const user = userEvent.setup();
    saveSituation({ guarantee: ['caucion'] });
    vi.stubGlobal('fetch', withFacts(echoTurns()));
    render(<SearchExperience />);
    await search(user);
    await user.click(screen.getByRole('button', { name: 'Empezar de nuevo' }));

    expect(await screen.findByText('Caución')).toBeVisible();
    expect(screen.queryByText(/opcional/)).toBeNull();
  });
});

// The conversation column on a wide screen is as wide as the reader drags it.
describe('the conversation column', () => {
  beforeEach(() => vi.stubGlobal('innerWidth', 1600));

  async function search(user: ReturnType<typeof userEvent.setup>) {
    vi.stubGlobal('fetch', withFacts(echoTurns()));
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Alquiler en Palermo{Enter}');
    await screen.findByText('Respuesta del agente.');
  }

  it('widens from the keyboard up to three eighths of the screen and remembers it', async () => {
    const user = userEvent.setup();
    installStorage();
    await search(user);
    const handle = screen.getByRole('separator', {
      name: 'Ancho de la conversación',
    });

    handle.focus();
    await user.keyboard('{End}');
    // 37.5% of 1600px.
    expect(handle).toHaveAttribute('aria-valuenow', '600');
    await user.keyboard('{ArrowLeft}');
    expect(handle).toHaveAttribute('aria-valuenow', '584');
    await user.keyboard('{Home}');
    expect(handle).toHaveAttribute('aria-valuenow', '300');
    expect(localStorage.getItem('hausy.workspace.conversation-width')).toBe('300');
  });

  it('opens at three eighths of the screen until the reader narrows it', async () => {
    const user = userEvent.setup();
    installStorage();
    await search(user);
    const handle = screen.getByRole('separator', {
      name: 'Ancho de la conversación',
    });

    // 37.5% of 1600px.
    expect(handle).toHaveAttribute('aria-valuenow', '600');
    handle.focus();
    await user.keyboard('{ArrowLeft}');
    expect(handle).toHaveAttribute('aria-valuenow', '584');
  });

  it('opens at the width this device kept, within the bounds', async () => {
    const user = userEvent.setup();
    installStorage({ 'hausy.workspace.conversation-width': '9000' });
    await search(user);

    expect(
      screen.getByRole('separator', { name: 'Ancho de la conversación' }),
    ).toHaveAttribute('aria-valuenow', '600');
  });

  it('is not on the landing', () => {
    render(<SearchExperience />);
    expect(screen.queryByRole('separator')).toBeNull();
  });
});

// Below 640px the results are the page and the conversation is a sheet.
describe('the phone workspace', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 640px'),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }));
  });

  function answer(reply: string, count = 1) {
    return Response.json({
      reply,
      listings: Array.from({ length: count }, (_, index) => ({
        ...sampleListing,
        id: 101 + index,
        rank: index + 1,
      })),
    });
  }

  const sheetButton = () =>
    screen.getByRole('button', { name: /la conversación$/ });

  it('asks the situation above the composer with the sheet folded', async () => {
    clearSituation();
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(answer('Diez opciones.', 10))),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');

    const interview = await screen.findByRole('region', {
      name: '¿Qué garantía tenés?',
    });
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
    expect(interview.closest('[inert]')).toBeNull();
    expect(
      within(interview).getByRole('button', { name: 'Propietaria' }),
    ).toBeVisible();
  });

  it('fits the header to a count of the selection and one menu', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(answer('Diez opciones.', 10))),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Diez opciones.');

    // A native popover, closed until its button opens it (the e2e opens it);
    // closed, its items have no accessible names to query by.
    const button = screen.getByRole('button', { name: 'Menú' });
    const menu = document.getElementById(
      button.getAttribute('popovertarget') ?? '',
    );
    expect(menu?.tagName).toBe('NAV');
    expect(menu).toHaveAttribute('popover', 'auto');
    expect(menu).toHaveAttribute('aria-label', 'Menú');
    const items = within(menu as HTMLElement);
    expect(items.getByText('Ingresar')).toHaveAttribute('href', '/ingresar');
    expect(items.getByText('Soy inmobiliaria')).toHaveAttribute(
      'href',
      '/inmobiliaria',
    );
    expect(items.getByText('Cómo funciona').tagName).toBe('BUTTON');
    expect(items.getByText('Tema').tagName).toBe('BUTTON');

    await user.click(sheetButton());
    await user.click(
      screen.getByRole('button', { name: 'Ver selección, 10 propiedades' }),
    );
    expect(scrollTo).toHaveBeenCalled();
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
  });

  it('toggles the sheet from its handle, lowers it on Escape and keeps the hidden part out of reach', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(answer('Una opción en Palermo.'))),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Una opción en Palermo.');

    // At peek only the last line and the composer show.
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
    expect(screen.getByRole('log').closest('[inert]')).not.toBeNull();
    expect(screen.getByText('Una opción en Palermo.', { selector: '.sheet-status' })).toBeVisible();

    // A tap raises the lowered sheet to half and lowers a raised one.
    await user.click(sheetButton());
    expect(sheetButton()).toHaveAccessibleName('Bajar la conversación');
    expect(sheetButton()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('log').closest('[inert]')).toBeNull();
    await user.click(sheetButton());
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
    expect(sheetButton()).toHaveAttribute('aria-expanded', 'false');

    await user.click(sheetButton());
    await user.click(screen.getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('folds the search into one line above the chat, opened in place', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi.fn().mockResolvedValue(
          Response.json({
            reply: 'Una opción en Palermo.',
            listings: [{ ...sampleListing, rank: 1 }],
            requirements: [
              { type: 'neighborhood', value: 'palermo' },
              { type: 'amenity', value: 'cochera' },
            ],
          }),
        ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Una opción en Palermo.');
    await user.click(sheetButton());

    const summary = screen.getByRole('button', { name: /^Tu búsqueda/ });
    expect(summary).toHaveTextContent('Palermo · Con cochera');
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    const chips = screen.getByRole('list', { name: 'Criterios que estoy usando' });
    expect(chips.closest('[inert]')).not.toBeNull();

    await user.click(summary);
    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(chips.closest('[inert]')).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'Empezar de nuevo' }),
    ).toHaveLength(1);
    expect(chips).toContainElement(
      screen.getByRole('button', { name: 'Quitar Con cochera' }),
    );
  });

  // Seen live: replies open with "## Mi lectura", which says nothing at peek.
  it('peeks at the first sentence of the reply, not its heading', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValue(
            answer('## Mi lectura\n#1 Humboldt 1900 prioriza la luz.'),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');

    expect(
      await screen.findByText('#1 Humboldt 1900 prioriza la luz.', {
        selector: '.sheet-status',
      }),
    ).toBeVisible();
  });

  it('lowers the sheet to peek when a "#N" brings its card into view', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal(
      'fetch',
      withFacts(vi.fn().mockResolvedValue(answer('El #1 queda en Palermo.'))),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByRole('button', { name: 'Ver la propiedad #1' });
    await user.click(sheetButton());

    await user.click(screen.getByRole('button', { name: 'Ver la propiedad #1' }));

    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
    const card = document.getElementById('propiedad-1');
    expect(scrollIntoView.mock.contexts).toEqual([card]);
    expect(card).toHaveFocus();
  });

  it('rises to half once while a follow-up runs, then stays where it is put', async () => {
    const user = userEvent.setup();
    let finish: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(answer('Primera selección.'))
          .mockReturnValueOnce(
            new Promise<Response>((resolve) => {
              finish = resolve;
            }),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    // The first search leaves the results as the page.
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');

    await user.type(screen.getByRole('textbox'), 'Con balcón{Enter}');
    expect(await screen.findByText('Buscando en avisos de CABA', { selector: '.sheet-status' })).toBeVisible();
    expect(sheetButton()).toHaveAccessibleName('Bajar la conversación');

    await user.keyboard('{Escape}');
    finish?.(answer('Sumé balcón.'));
    await screen.findByText('Sumé balcón.', { selector: '.sheet-status' });
    expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
  });
});

describe('a question about one card', () => {
  const card = { ...sampleListing, rank: 1, eligibility: { state: 'unknown' as const } };
  const answered = '**Depende de la inmobiliaria.**\nEl aviso dice «Mascotas a convenir».';

  function conversation() {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card] }))
      .mockResolvedValue(Response.json({ reply: answered, listings: [card] }));
    vi.stubGlobal('fetch', withFacts(fetchMock));
    return fetchMock;
  }

  async function askAboutTheCard(user: ReturnType<typeof userEvent.setup>) {
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Preguntale a Hausy sobre Humboldt 1900' }),
      '¿Acepta mi perro?{Enter}',
    );
    return within(await screen.findByRole('log')).findByText('Depende de la inmobiliaria.');
  }

  const lastTurn = () => within(screen.getByRole('log').querySelector('li:last-of-type') as HTMLElement);

  it('asks about that listing alone and answers in the conversation, verdict first', async () => {
    const user = userEvent.setup();
    const fetchMock = conversation();
    await askAboutTheCard(user);

    expect(sentBodies(fetchMock).at(-1)).toMatchObject({ message: '¿Acepta mi perro?', listing_id: '101' });
    const turn = lastTurn();
    expect(turn.getByRole('button', { name: 'Ir a la propiedad #1 · Humboldt 1900' })).toBeVisible();
    expect(turn.getByText('¿Acepta mi perro?')).toBeVisible();
    // Bold once the reply is whole.
    await waitFor(() => expect(turn.getByText('Depende de la inmobiliaria.').tagName).toBe('STRONG'));
    // A question is not a search: no progress of one.
    expect(turn.queryByText(/^\d+ avisos?$/)).toBeNull();
    expect(turn.queryByText(/^Entendí/)).toBeNull();
    // The list stays, and the card keeps the short answer.
    const listing = within(document.getElementById('propiedad-1') as HTMLElement);
    expect(listing.getByText('Depende de la inmobiliaria.')).toBeVisible();
    expect(listing.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' })).toHaveFocus();
  });

  it('leads from the answer back to the card and to its publication', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    conversation();
    await askAboutTheCard(user);
    const publication = within(document.getElementById('propiedad-1') as HTMLElement).getByRole('link', {
      name: /Ver en Zonaprop/,
    });
    const opened = vi.spyOn(publication, 'click').mockImplementation(() => {});

    await user.click(lastTurn().getByRole('button', { name: /Ver en Zonaprop/ }));
    expect(opened).toHaveBeenCalledOnce();

    await user.click(lastTurn().getByRole('button', { name: 'Volver a la propiedad' }));
    const listing = document.getElementById('propiedad-1');
    expect(scrollIntoView.mock.contexts).toContain(listing);
    expect(listing).toHaveFocus();
  });

  it('leads back to the asked card even after a later search reorders the list', async () => {
    const user = userEvent.setup();
    Element.prototype.scrollIntoView = vi.fn();
    const other = { ...sampleListing, id: 202, url: 'https://www.zonaprop.com.ar/202', address: 'Gorriti 4870' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card, { ...other, rank: 2 }] }))
      .mockResolvedValueOnce(Response.json({ reply: answered, listings: [card, { ...other, rank: 2 }] }))
      .mockResolvedValueOnce(
        Response.json({ reply: 'Con balcón.', listings: [{ ...other, rank: 1 }, { ...card, rank: 2 }] }),
      );
    vi.stubGlobal('fetch', withFacts(fetchMock));
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.click(screen.getByRole('button', { name: '¿Cuánto pago por mes?' }));
    const log = screen.getByRole('log');
    await within(log).findByText('Depende de la inmobiliaria.');
    await user.type(screen.getByRole('textbox', { name: 'Sumá a tu búsqueda' }), 'Con balcón{Enter}');
    await screen.findByText('Con balcón.');

    const asked = screen.getByRole('button', { name: 'Ir a la propiedad #1 · Humboldt 1900' });
    const answer = within(asked.closest('li') as HTMLElement);
    await user.click(answer.getByRole('button', { name: 'Volver a la propiedad' }));

    expect(document.getElementById('propiedad-2')).toHaveFocus();
    expect(document.getElementById('propiedad-2')).toHaveTextContent('Humboldt 1900');
  });

  it('keeps only the short answer on the card, however the reply is laid out', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card] }))
          .mockResolvedValue(
            Response.json({ reply: '**Sí, lo acepta.** El aviso dice «Se aceptan mascotas».', listings: [card] }),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.click(screen.getByRole('button', { name: '¿Cuánto pago por mes?' }));

    const listing = within(document.getElementById('propiedad-1') as HTMLElement);
    expect(await listing.findByText('Sí, lo acepta.')).toBeVisible();
    expect(listing.queryByText(/Se aceptan mascotas/)).toBeNull();
  });

  it('says the ad could not be read when Hausy cannot answer, and keeps the composer as it was', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card] }))
          .mockResolvedValue(
            Response.json({ error: 'El agente local no pudo responder.', code: 'agent_unavailable' }, { status: 502 }),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.click(screen.getByRole('button', { name: '¿Cuánto pago por mes?' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos leer el aviso. Probá de nuevo');
    expect(screen.getByRole('textbox', { name: 'Sumá a tu búsqueda' })).toHaveValue('');
    expect(screen.queryByText('Hausy está leyendo el aviso…')).toBeNull();
  });

  it('says so when the card is no longer in the search', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card] }))
          .mockResolvedValue(
            Response.json({ error: 'Esa propiedad ya no está en tu búsqueda.', code: 'stale_listing' }, { status: 409 }),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.click(screen.getByRole('button', { name: '¿Cuánto pago por mes?' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Esa propiedad ya no está en tu búsqueda.');
  });

  it('says how long to wait when the question hits the rate limit', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      withFacts(
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ reply: 'Primera selección.', listings: [card] }))
          .mockResolvedValue(
            Response.json(
              { error: 'Hiciste muchas consultas seguidas. Probá de nuevo en unos minutos.', code: 'rate_limited' },
              { status: 429 },
            ),
          ),
      ),
    );
    render(<SearchExperience />);
    await user.type(screen.getByRole('textbox'), 'Palermo{Enter}');
    await screen.findByText('Primera selección.');
    await user.click(screen.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' }));
    await user.click(screen.getByRole('button', { name: '¿Cuánto pago por mes?' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Hiciste muchas consultas seguidas. Probá de nuevo en unos minutos.',
    );
  });

  it('takes the reader from the card to the whole answer', async () => {
    const user = userEvent.setup();
    conversation();
    await askAboutTheCard(user);

    await user.click(screen.getByRole('button', { name: 'Ver respuesta sobre Humboldt 1900' }));

    expect(screen.getByRole('log').querySelector('li:last-of-type .message-agent')).toHaveFocus();
  });

  it('sends a typed follow-up as a search again', async () => {
    const user = userEvent.setup();
    const fetchMock = conversation();
    await askAboutTheCard(user);

    await user.type(screen.getByRole('textbox', { name: 'Sumá a tu búsqueda' }), 'Con balcón{Enter}');

    await waitFor(() => expect(sentBodies(fetchMock)).toHaveLength(3));
    expect(sentBodies(fetchMock).at(-1)).not.toHaveProperty('listing_id');
  });

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('max-width: 640px'),
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }));
    });

    const sheetButton = () => screen.getByRole('button', { name: /^(Ver|Bajar) la conversación$/ });

    it('opens the sheet to half on the answer alone, until the reader goes back', async () => {
      const user = userEvent.setup();
      Element.prototype.scrollIntoView = vi.fn();
      conversation();
      await askAboutTheCard(user);

      expect(sheetButton()).toHaveAccessibleName('Bajar la conversación');
      expect(lastTurn().getByRole('button', { name: 'Ver toda la conversación' })).toBeVisible();

      await user.click(lastTurn().getByRole('button', { name: 'Ver toda la conversación' }));
      expect(lastTurn().queryByRole('button', { name: 'Ver toda la conversación' })).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Ver respuesta sobre Humboldt 1900' }));
      expect(sheetButton()).toHaveAccessibleName('Bajar la conversación');
      expect(lastTurn().getByRole('button', { name: 'Ver toda la conversación' })).toBeVisible();

      await user.click(lastTurn().getByRole('button', { name: 'Volver a la propiedad' }));
      expect(sheetButton()).toHaveAccessibleName('Ver la conversación');
      expect(document.getElementById('propiedad-1')).toHaveFocus();
    });
  });
});
