import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Inquiry } from '@/lib/agency';
import { searchingPhrases } from '@/lib/inquiry';
import type { Listing } from '@/lib/types';

import { InquiryDialog } from './inquiry-dialog';
import { PropertyCard } from './property-card';

const preview: Inquiry = {
  listing_id: '12',
  preview_revision: 'revision-1',
  property: 'Gorriti 4800',
  agency: 'Inmobiliaria Demo',
  name: '',
  searching: ['2 ambientes', 'Palermo'],
  eligibility: 'conditionally_eligible',
  requirements: [
    {
      fact: 'guarantee',
      label: 'Garantía',
      requirement: 'Acepta garantía propietaria o seguro de caución',
      hardness: 'hard',
      declared: ['Seguro de caución'],
      outcome: 'met',
    },
    {
      fact: 'pets',
      label: 'Mascotas',
      requirement: 'Admite gato',
      hardness: 'discretionary',
      declared: [],
      outcome: 'missing',
    },
  ],
};

function respondWith(body: object, status = 200) {
  return Promise.resolve(Response.json(body, { status }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InquiryDialog', () => {
  it('shows what the agency would receive, then sends it with the same input', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => respondWith(preview))
      .mockImplementationOnce(() =>
        respondWith({ ...preview, name: 'Ana' }, 201),
      );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(
      <InquiryDialog
        listingId="12"
        title="Gorriti 4800"
        agency="Inmobiliaria Demo"
        declared={{ guarantee: ['caucion'] }}
        searching={['2 ambientes', 'Palermo']}
        onClose={() => {}}
      />,
    );

    expect(
      await screen.findByText(
        'Acepta garantía propietaria o seguro de caución',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Declaraste: Seguro de caución'),
    ).toBeInTheDocument();
    expect(screen.getByText('Cumplís')).toBeInTheDocument();
    expect(screen.getByText('No lo declaraste')).toBeInTheDocument();
    expect(screen.getByText('Falta este dato')).toBeInTheDocument();
    expect(
      screen.getByText('Lo que buscás: 2 ambientes · Palermo'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));

    expect(
      await screen.findByRole('heading', {
        name: 'Consulta enviada a Inmobiliaria Demo',
      }),
    ).toBeInTheDocument();
    const [previewCall, sendCall] = fetchMock.mock.calls;
    expect(previewCall[0]).toBe('/api/listings/12/inquiries/preview');
    expect(sendCall[0]).toBe('/api/listings/12/inquiries');
    const sent = JSON.parse(sendCall[1].body);
    expect(sent).toMatchObject({
      name: 'Ana',
      email: 'ana@example.com',
      preview_revision: 'revision-1',
      qualification: { guarantee: ['caucion'] },
      searching: ['2 ambientes', 'Palermo'],
    });
    expect(sent.inquiry_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refreshes changed requirements and asks for consent again without losing contact details', async () => {
    const updated = {
      ...preview,
      preview_revision: 'revision-2',
      requirements: [
        {
          ...preview.requirements[0],
          requirement: 'Acepta únicamente seguro de caución',
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => respondWith(preview))
      .mockImplementationOnce(() =>
        respondWith(
          {
            code: 'preview_changed',
            error: 'La propiedad cambió. Revisá la consulta antes de enviarla.',
          },
          409,
        ),
      )
      .mockImplementationOnce(() => respondWith(updated))
      .mockImplementationOnce(() =>
        respondWith({ ...updated, name: 'Ana' }, 201),
      );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(
      <InquiryDialog
        listingId="12"
        title="Gorriti 4800"
        declared={{ guarantee: ['caucion'] }}
        searching={[]}
        onClose={() => {}}
      />,
    );
    await screen.findByText('Admite gato');
    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));
    expect(
      await screen.findByText('Acepta únicamente seguro de caución'),
    ).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('La propiedad cambió');
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));
    await screen.findByRole('heading', { name: /^Consulta enviada a/ });
    const firstSend = JSON.parse(fetchMock.mock.calls[1][1].body);
    const secondSend = JSON.parse(fetchMock.mock.calls[3][1].body);
    expect(secondSend.preview_revision).toBe('revision-2');
    expect(secondSend.inquiry_id).toBe(firstSend.inquiry_id);
  });

  it('shows the stored contact when a retry returns an earlier receipt', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => respondWith(preview))
        .mockImplementationOnce(() =>
          Promise.reject(new Error('Se cortó la conexión.')),
        )
        .mockImplementationOnce(() =>
          respondWith({
            ...preview,
            name: 'Ana',
            email: 'original@example.com',
          }),
        ),
    );
    const user = userEvent.setup();
    render(
      <InquiryDialog
        listingId="12"
        title="Gorriti 4800"
        declared={{}}
        searching={[]}
        onClose={() => {}}
      />,
    );
    await screen.findByText('Admite gato');
    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'original@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));
    await screen.findByRole('alert');
    await user.clear(screen.getByLabelText('Email'));
    await user.type(screen.getByLabelText('Email'), 'edited@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));
    const receipt = await screen.findByRole('status');
    expect(receipt).toHaveTextContent('original@example.com');
    expect(receipt).not.toHaveTextContent('edited@example.com');
  });

  it('keeps the form and says why when the server refuses the send', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => respondWith(preview))
        .mockImplementationOnce(() =>
          respondWith(
            {
              error:
                'Dejá un email o un WhatsApp para que la inmobiliaria te responda.',
            },
            400,
          ),
        ),
    );
    const user = userEvent.setup();
    render(
      <InquiryDialog
        listingId="12"
        title="Gorriti 4800"
        declared={{}}
        searching={[]}
        onClose={() => {}}
      />,
    );

    await screen.findByText('Admite gato');
    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Dejá un email o un WhatsApp para que la inmobiliaria te responda.',
    );
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana');
  });
});

describe('InquiryDialog presentation', () => {
  function renderDialog(onClose = vi.fn(), onSent = vi.fn()) {
    render(
      <InquiryDialog
        listingId="12"
        title="Gorriti 4800"
        agency="Inmobiliaria Demo"
        declared={{ guarantee: ['caucion'] }}
        searching={['2 ambientes', 'Palermo']}
        onClose={onClose}
        onSent={onSent}
      />,
    );
    return { onClose, onSent };
  }

  it('names the agency and the street, and says one contact is enough', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respondWith(preview)));
    renderDialog();

    expect(
      screen.getByRole('dialog', { name: 'Consulta a Inmobiliaria Demo' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Gorriti 4800')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
      'Email o WhatsApp: con uno alcanza',
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Lo que recibe Inmobiliaria Demo',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'También van tu nombre, contacto y mensaje. Tu presupuesto y lo que viste, no.',
      ),
    ).toBeInTheDocument();
  });

  it('turns into a block that says where the answer goes and what happens next', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => respondWith(preview))
        .mockImplementationOnce(() =>
          respondWith({ ...preview, name: 'Ana', email: 'ana@example.com' }, 201),
        ),
    );
    const user = userEvent.setup();
    const { onClose, onSent } = renderDialog();
    await screen.findByText('Admite gato');
    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));

    const done = await screen.findByRole('status');
    // A block, not an inline <output> whose background broke per line.
    expect(done.tagName).toBe('DIV');
    expect(done).toHaveFocus();
    expect(
      within(done).getByRole('heading', {
        name: 'Consulta enviada a Inmobiliaria Demo',
      }),
    ).toBeInTheDocument();
    expect(done).toHaveTextContent('Te responde a ana@example.com');
    expect(done).toHaveTextContent(
      'La inmobiliaria recibe tu consulta y lo que declaraste',
    );
    expect(done).toHaveTextContent('Te escribe al contacto que dejaste');
    expect(onSent).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Seguir viendo' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('closes faster than it opened, from its button or Escape', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respondWith(preview)));
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    const dialog = screen.getByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    // The exit runs before the dialog leaves.
    expect(dialog).toHaveAttribute('data-closing');
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(dialog).not.toHaveAttribute('open');
  });

  it('does not call onClose after it has left mid-exit', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respondWith(preview)));
    const { onClose } = renderDialog();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
      cleanup();
      vi.advanceTimersByTime(1000);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('searchingPhrases', () => {
  it('never tells the agency the budget', () => {
    expect(
      searchingPhrases([
        { type: 'neighborhood', value: 'palermo' },
        { type: 'max_price', value: '900000' },
        { type: 'max_expenses', value: '100000' },
      ]),
    ).toEqual(['Palermo']);
  });

  // The agency reads the chips the searcher saw, not the planner's bounds.
  it('names a count asked both ways as that one count', () => {
    expect(
      searchingPhrases([
        { type: 'operation', value: 'alquiler' },
        { type: 'max_rooms', value: '2' },
        { type: 'min_rooms', value: '2' },
        { type: 'neighborhood', value: 'palermo' },
      ]),
    ).toEqual(['2 ambientes', 'Palermo']);
  });
});

describe('PropertyCard inquiry action', () => {
  const managed: Listing = {
    id: 12,
    source: 'agency',
    url: 'https://example.com/inmobiliaria-demo/gorriti-4800',
    neighborhood: 'palermo',
    agency: 'Inmobiliaria Demo',
    address: 'Gorriti 4800',
    description: 'Dos ambientes.',
    price: { amount: 850000, currency: 'ARS' },
    expenses: { amount: 110000, currency: 'ARS' },
    managed: true,
    eligibility: { state: 'eligible' },
  };

  // A managed listing's primary action is the inquiry; the publication stays
  // one quiet link that still records the contact intent.
  it('offers an inquiry on a listing an agency manages in Hausy', async () => {
    const fetchMock = vi.fn(async (_path: string, init: RequestInit) => {
      const sent = JSON.parse(init.body as string) as { intent_id: string };
      return Response.json(
        { intent_id: sent.intent_id, listing_id: '12', recorded: true },
        { status: 201 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<PropertyCard listing={managed} />);

    expect(screen.getByRole('button', { name: 'Consultar' })).toBeVisible();
    const notice = screen.getByRole('link', { name: 'Ver aviso' });
    expect(notice).toHaveAttribute('href', managed.url);
    expect(screen.getAllByRole('link')).toHaveLength(1);

    await userEvent.click(notice);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/listings/12/contact-intents',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });

  it('offers none on a scraped listing or to someone a strict requirement rules out', () => {
    const { rerender } = render(
      <PropertyCard listing={{ ...managed, managed: false }} />,
    );
    expect(
      screen.queryByRole('button', { name: 'Consultar' }),
    ).toBeNull();
    rerender(
      <PropertyCard
        listing={{ ...managed, eligibility: { state: 'ineligible' } }}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Consultar' }),
    ).toBeNull();
    // Without an inquiry the publication is the card's one action again.
    expect(screen.getByRole('link', { name: 'Ver en Hausy' })).toBeVisible();
  });

  it('opens the dialog for that listing and returns focus to it on close', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => respondWith(preview)),
    );
    const user = userEvent.setup();
    render(<PropertyCard listing={managed} />);

    await user.click(screen.getByRole('button', { name: 'Consultar' }));
    expect(
      screen.getByRole('dialog', { name: 'Consulta a Inmobiliaria Demo' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Consultar' })).toHaveFocus();
  });

  it('marks the card "Consultada hoy" for the rest of the session once sent', async () => {
    const listing = { ...managed, id: 77 };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => respondWith(preview))
        .mockImplementationOnce(() =>
          respondWith({ ...preview, name: 'Ana', email: 'ana@example.com' }, 201),
        ),
    );
    const user = userEvent.setup();
    const { unmount } = render(<PropertyCard listing={listing} />);
    await user.click(screen.getByRole('button', { name: 'Consultar' }));
    await screen.findByText('Admite gato');
    await user.type(screen.getByLabelText('Nombre'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar consulta' }));
    await screen.findByRole('status');

    // The card behind already says so; it takes no second inquiry.
    expect(screen.getByText('Consultada hoy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Consultar' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Seguir viendo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('link', { name: 'Ver aviso' })).toHaveFocus();

    // A new list during the same visit remembers it.
    unmount();
    render(<PropertyCard listing={listing} />);
    expect(screen.getByText('Consultada hoy')).toBeVisible();
  });
});
