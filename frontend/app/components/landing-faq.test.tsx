import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LandingFaq } from './landing-faq';

function respondWith(body: unknown, status = 200) {
  return Promise.resolve(Response.json(body, { status }));
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>, call: number) {
  const [url, init] = fetchMock.mock.calls[call];
  expect(url).toBe('/api/faq');
  expect(init.method).toBe('POST');
  return JSON.parse(init.body);
}

async function openChat(onSearch = vi.fn()) {
  const user = userEvent.setup();
  render(<LandingFaq onSearch={onSearch} />);
  await user.click(screen.getByRole('button', { name: '¿Tenés otra pregunta?' }));
  const chat = screen.getByRole('region', { name: '¿Tenés otra pregunta?' });
  const field = within(chat).getByRole('textbox', { name: 'Tu pregunta' });
  return { user, chat, field };
}

// jsdom has no layout, so it lacks scrollIntoView; opening the chat scrolls to its field.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LandingFaq', () => {
  it('opens a question to show its answer', async () => {
    const user = userEvent.setup();
    render(<LandingFaq onSearch={vi.fn()} />);
    const question = screen.getByRole('button', { name: '¿Cuánto cuesta?' });
    expect(question).toHaveAttribute('aria-expanded', 'false');

    await user.click(question);

    expect(question).toHaveAttribute('aria-expanded', 'true');
    const answer = document.getElementById(question.getAttribute('aria-controls') ?? '');
    expect(answer).toHaveTextContent(
      'Buscar es gratis. Estamos evaluando un plan pago para quien haga muchas consultas por mes.',
    );
  });

  it('opens and closes a question from the keyboard', async () => {
    const user = userEvent.setup();
    render(<LandingFaq onSearch={vi.fn()} />);
    const question = screen.getByRole('button', { name: '¿Qué hacen con mis datos?' });
    question.focus();

    await user.keyboard('{Enter}');
    expect(question).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');

    expect(question).toHaveAttribute('aria-expanded', 'false');
    const answer = document.getElementById(question.getAttribute('aria-controls') ?? '');
    expect(answer).toHaveAttribute('inert');
  });

  it('sends the earlier questions with the new one, at most four, and shows each reply', async () => {
    let call = 0;
    const fetchMock = vi.fn(() => {
      call += 1;
      return respondWith({ reply: `Respuesta ${call}`, kind: 'answer' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { user, chat, field } = await openChat();

    await user.click(
      within(chat).getByRole('button', { name: '¿Qué es un seguro de caución?' }),
    );
    expect(await within(chat).findByText('Respuesta 1')).toBeVisible();
    for (const [index, question] of ['¿Es gratis?', '¿Y mis datos?', '¿Quién publica?', '¿Hay app?'].entries()) {
      await user.type(field, `  ${question}  {Enter}`);
      expect(await within(chat).findByText(`Respuesta ${index + 2}`)).toBeVisible();
    }

    const first = sentBody(fetchMock, 0);
    expect(first).toEqual({
      session_id: expect.any(String),
      questions: ['¿Qué es un seguro de caución?'],
    });
    expect(sentBody(fetchMock, 4)).toEqual({
      session_id: first.session_id,
      questions: ['¿Es gratis?', '¿Y mis datos?', '¿Quién publica?', '¿Hay app?'],
    });
  });

  it('shows an off-topic reply in the thread', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        respondWith({
          reply: 'Solo puedo ayudarte con Hausy y con tu búsqueda de alquiler.',
          kind: 'off_topic',
        }),
      ),
    );
    const { user, chat, field } = await openChat();

    await user.type(field, 'Escribime un poema{Enter}');

    const thread = within(chat).getByRole('log', { name: 'Conversación con Hausy' });
    expect(within(thread).getByText('Escribime un poema')).toBeVisible();
    expect(
      await within(thread).findByText('Solo puedo ayudarte con Hausy y con tu búsqueda de alquiler.'),
    ).toBeVisible();
  });

  it('hands a search question to the landing search with "Buscar esto"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        respondWith({
          reply: 'Eso lo busco en el buscador de arriba.',
          kind: 'search',
        }),
      ),
    );
    const onSearch = vi.fn();
    const { user, chat, field } = await openChat(onSearch);

    await user.type(field, 'Busco 2 ambientes en Palermo{Enter}');
    await user.click(await within(chat).findByRole('button', { name: 'Buscar esto' }));

    expect(onSearch).toHaveBeenCalledWith('Busco 2 ambientes en Palermo');
  });

  it.each([
    {
      outcome: 'too many questions',
      response: () =>
        respondWith({ error: 'Esperá un minuto antes de preguntar de nuevo.', code: 'rate_limited' }, 429),
      shown: 'Esperá un minuto antes de preguntar de nuevo.',
    },
    {
      outcome: 'the chat being off',
      response: () => respondWith({ error: 'El chat no está disponible.', code: 'unavailable' }, 503),
      shown: 'El chat no está disponible.',
    },
    {
      outcome: 'a failed answer',
      response: () =>
        respondWith({ error: 'No pude responder. Probá de nuevo.', code: 'agent_unavailable' }, 502),
      shown: 'No pude responder. Probá de nuevo.',
    },
    {
      outcome: 'a malformed reply',
      response: () => respondWith({ reply: 'Hola', kind: 'chisme' }),
      shown: 'No pude responder. Probá de nuevo.',
    },
    {
      outcome: 'no connection',
      response: () => Promise.reject(new TypeError('Failed to fetch')),
      shown: 'No pude responder. Probá de nuevo.',
    },
  ])('shows $outcome under the question and lets the visitor ask again', async ({ response, shown }) => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(response)
      .mockImplementationOnce(() => respondWith({ reply: 'Ahora sí.', kind: 'answer' }));
    vi.stubGlobal('fetch', fetchMock);
    const { user, chat, field } = await openChat();

    await user.type(field, '¿Cómo funciona?{Enter}');
    expect(await within(chat).findByText(shown)).toBeVisible();
    await user.type(field, '¿Y ahora?{Enter}');

    expect(await within(chat).findByText('Ahora sí.')).toBeVisible();
  });

  it('does not send a question over 400 characters', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { user, chat, field } = await openChat();

    await user.click(field);
    await user.paste('a'.repeat(401));
    await user.keyboard('{Enter}');

    expect(within(chat).getByText(/Acortala a 400 caracteres/)).toBeVisible();
    expect(within(chat).getByRole('button', { name: 'Enviar pregunta' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
