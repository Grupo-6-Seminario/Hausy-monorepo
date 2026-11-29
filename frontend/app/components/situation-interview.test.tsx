import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { factsFixture } from '@/lib/eligibility-facts.fixture';
import { SituationInterview } from './situation-interview';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function renderInterview() {
  const onDone = vi.fn();
  const onSkip = vi.fn();
  render(
    <SituationInterview
      open
      facts={factsFixture}
      initial={{}}
      saved={false}
      onDone={onDone}
      onSkip={onSkip}
      onClear={() => {}}
      returnFocus={createRef()}
    />,
  );
  return { onDone, onSkip };
}

// Lets every pending auto-advance run.
async function wait() {
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
}

// Taps an option and lets the auto-advance run.
async function answer(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
  await wait();
}

describe('SituationInterview', () => {
  it('does not finish with the answers when "Saltar" comes before the last one moves on', async () => {
    const { onDone, onSkip } = renderInterview();
    await answer('Seguro de caución');
    await answer('Sí');
    await answer('$2M a $3M');
    fireEvent.click(screen.getByRole('button', { name: 'Perro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Saltar' }));
    await wait();

    expect(onSkip).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('stays on the earlier question when "Pregunta anterior" comes before an answer moves on', async () => {
    renderInterview();
    await answer('Seguro de caución');
    await answer('Sí');
    fireEvent.click(screen.getByRole('button', { name: '$2M a $3M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pregunta anterior' }));
    await wait();

    expect(screen.getByText('2 de 4')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: '¿Podés comprobar ingresos?' }),
    ).toBeInTheDocument();
  });
});
