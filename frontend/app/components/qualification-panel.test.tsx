import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { factsFixture } from '@/lib/eligibility-facts.fixture';
import type { Qualification } from '@/lib/types';

import {
  describeQualification,
  QualificationPanel,
} from './qualification-panel';

afterEach(() => vi.unstubAllGlobals());

const facts = factsFixture;

// routes answers fetch by URL; anything unrouted fails the way a missing
// backend does.
function routes(answers: Record<string, () => Response>) {
  const fetchMock = vi.fn((url: string) => {
    const answer = answers[url];
    return answer
      ? Promise.resolve(answer())
      : Promise.reject(new Error('unreachable'));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const factsOK = () => Response.json({ facts });

// The page owns the qualification; the panel shows and changes it.
function Panel({
  onChange,
  ...props
}: Partial<ComponentProps<typeof QualificationPanel>>) {
  const [value, setValue] = useState<Qualification>(props.value ?? {});
  return (
    <QualificationPanel
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

async function open() {
  await userEvent.click(await screen.findByText(/Tu situación/));
}

describe('QualificationPanel', () => {
  it('asks the questions the backend serves and turns the answers into a qualification', async () => {
    const fetchMock = routes({ '/api/eligibility/facts': factsOK });
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);
    await open();

    await userEvent.click(screen.getByLabelText('Garantía propietaria'));
    await userEvent.click(
      within(
        screen.getByRole('group', { name: '¿Podés comprobar tus ingresos?' }),
      ).getByLabelText('Sí'),
    );
    await userEvent.click(screen.getByLabelText('Perro'));
    await userEvent.selectOptions(
      screen.getByLabelText('Ingresos mensuales'),
      '2000000-3000000',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar estos datos' }),
    );

    expect(onChange).toHaveBeenLastCalledWith({
      guarantee: ['propietaria'],
      income_documented: ['yes'],
      pets: ['dog'],
      income_band: ['2000000-3000000'],
    });
    // Anonymous: the questions are read, the profile is neither read nor saved.
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/eligibility/facts',
    ]);
  });

  it('confirms what it kept instead of just closing', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    render(<Panel onChange={vi.fn()} />);
    await open();

    await userEvent.click(screen.getByLabelText('Garantía propietaria'));
    await userEvent.click(screen.getByLabelText('Perro'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar estos datos' }),
    );

    expect(screen.getByText('garantía propietaria · perro')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Queda en este dispositivo.',
    );
    await userEvent.click(screen.getByText('Editar'));
    expect(screen.getByLabelText('Perro')).toBeChecked();
    expect(screen.getByLabelText('Perro')).toBeVisible();
  });

  it('says a confirmed situation went to the account', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    const onConfirm = vi.fn();
    render(
      <Panel
        value={{ guarantee: ['caucion'] }}
        onConfirm={onConfirm}
        savedTo="account"
      />,
    );
    await open();
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar estos datos' }),
    );

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Guardado en tu cuenta.',
    );
  });

  it('keeps "Ninguna" apart from the pets it denies', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);
    await open();

    await userEvent.click(screen.getByLabelText('Perro'));
    await userEvent.click(screen.getByLabelText('Ninguna'));
    expect(screen.getByLabelText('Perro')).not.toBeChecked();
    await userEvent.click(screen.getByLabelText('Gato'));
    expect(screen.getByLabelText('Ninguna')).not.toBeChecked();
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar estos datos' }),
    );

    expect(onChange).toHaveBeenLastCalledWith({ pets: ['cat'] });
  });

  // A single choice could be changed but never taken back: clicking the marked
  // option clears it, and the fact is left undeclared.
  it('clears a marked option when it is clicked again', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);
    await open();

    const documented = within(
      screen.getByRole('group', { name: '¿Podés comprobar tus ingresos?' }),
    ).getByLabelText('Sí');
    await userEvent.click(documented);
    expect(documented).toBeChecked();
    await userEvent.click(documented);
    expect(documented).not.toBeChecked();

    const dog = screen.getByLabelText('Perro');
    await userEvent.click(dog);
    await userEvent.click(dog);
    await userEvent.click(screen.getByLabelText('Seguro de caución'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar estos datos' }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ guarantee: ['caucion'] });
  });

  // Seen in a production build: nothing rendered until the catalog arrived.
  it('holds the place of the questions while they load', async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    render(<Panel onChange={vi.fn()} />);

    const skeleton = screen.getByRole('status', {
      name: 'Cargando las preguntas',
    });
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('group')).toBeNull();

    answer(factsOK());
    expect(await screen.findByText(/Tu situación/)).toBeVisible();
    expect(screen.queryByLabelText('Cargando las preguntas')).toBeNull();
  });

  it('stays out of the way when the questions cannot be loaded', async () => {
    const fetchMock = routes({});
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByText(/Tu situación/)).toBeNull(),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it('can be skipped', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);
    await open();
    await userEvent.click(
      screen.getByRole('button', { name: 'Buscar sin esto' }),
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Ingresos mensuales')).not.toBeVisible();
  });

  // What the closed panel shows is what searches send: skipping after
  // answering takes the answers back.
  it('declares nothing once "Buscar sin esto" is chosen', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    const onChange = vi.fn();
    render(<Panel onChange={onChange} />);
    await open();
    await userEvent.click(screen.getByLabelText('Perro'));
    expect(onChange).toHaveBeenLastCalledWith({ pets: ['dog'] });
    await userEvent.click(
      screen.getByRole('button', { name: 'Buscar sin esto' }),
    );

    expect(onChange).toHaveBeenLastCalledWith({});
    expect(screen.getByText(/Tu situación/)).toHaveTextContent('Opcional');
    await open();
    expect(screen.getByLabelText('Perro')).not.toBeChecked();
  });

  // Seen after "Empezar de nuevo": the panel said "Opcional" while the
  // qualification was still in use.
  it('shows the qualification it is given when it mounts again', async () => {
    routes({ '/api/eligibility/facts': factsOK });
    render(<Panel value={{ guarantee: ['caucion'], pets: ['dog'] }} />);

    expect(await screen.findByText('seguro de caución · perro')).toBeVisible();
  });
});

describe('describeQualification', () => {
  it('names what a search uses with the catalog labels', () => {
    expect(
      describeQualification(
        {
          guarantee: ['caucion'],
          income_band: ['2000000-3000000'],
          income_documented: ['yes'],
          pets: ['dog', 'cat'],
        },
        facts,
      ),
    ).toBe(
      'seguro de caución · ingresos comprobables · perro, gato · $2.000.000 a $3.000.000',
    );
    expect(describeQualification({ pets: ['none'] }, facts)).toBe(
      'sin mascotas',
    );
    expect(describeQualification({ guarantee: ['caucion'] }, [])).toBe('');
  });
});
