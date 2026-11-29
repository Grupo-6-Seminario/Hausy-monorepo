import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { SearchExperience } from './components/search-experience';

it('lets visitors edit an example search before submitting it', async () => {
  const user = userEvent.setup();
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  render(<SearchExperience />);
  await user.click(
    screen.getByRole('button', { name: '2 amb en Palermo, con luz' }),
  );
  const composer = screen.getByRole('textbox', {
    name: '¿Qué estás buscando?',
  });
  expect(composer).toHaveValue(
    'Busco 2 ambientes en Palermo con mucha luz natural. Puedo estirar un poco el presupuesto si vale la pena.',
  );
  expect(composer).toHaveFocus();
  expect(fetchSpy).not.toHaveBeenCalledWith('/api/agent', expect.anything());
  fetchSpy.mockRestore();
});

it('shows how each listing reads with an example card that cannot be opened', () => {
  render(<SearchExperience />);
  const example = screen.getByRole('region', {
    name: 'Así te mostramos cada aviso',
  });

  expect(example).toHaveTextContent('Aviso de ejemplo');
  expect(example).toHaveTextContent('Si calificás, y por qué');
  expect(example).toHaveTextContent('Cita o interpretación');
  expect(example).toHaveTextContent('Lo que el aviso no dice');
  // An invented listing never links to a portal or records a contact.
  expect(screen.queryByRole('link', { name: /Ver en Zonaprop/ })).toBeNull();
});
