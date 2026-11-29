import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgentReply } from './agent-reply';

describe('AgentReply', () => {
  it('renders bold and italic markers instead of printing the asterisks', () => {
    const { container } = render(
      <AgentReply
        reply={
          '- El #1 dice: *"APTO FINAER y GARANTÍA YA"*\n' +
          '**Tu garantía.** Precio 3 * 2 ambientes.'
        }
      />,
    );

    expect(container.querySelector('em')?.textContent).toBe(
      '"APTO FINAER y GARANTÍA YA"',
    );
    expect(container.querySelector('strong')?.textContent).toBe('Tu garantía.');
    expect(container.textContent).toBe(
      'El #1 dice: "APTO FINAER y GARANTÍA YA"Tu garantía. Precio 3 * 2 ambientes.',
    );
  });

  // Seen live: the writer separates sections with "---", which printed as text.
  it('draws a "---" line as a rule', () => {
    const { container } = render(
      <AgentReply reply={'Primera parte.\n---\nSegunda parte.'} />,
    );

    expect(container.querySelector('hr')).not.toBeNull();
    expect(container.textContent).not.toContain('---');
  });

  it('turns "#N" into a button that shows that card', () => {
    const onCard = vi.fn();
    render(
      <AgentReply
        reply={'**#2 Thames 2200** es más silenciosa que el #1.'}
        onCard={onCard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ver la propiedad #2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ver la propiedad #1' }));

    expect(onCard.mock.calls).toEqual([[2], [1]]);
  });

  it('shows a long reply whole, with no toggle to read it', () => {
    const reply = [
      '## Turno 1',
      'Una palabra más. '.repeat(40).trim(),
      '1. Un punto que **sigue entero** al final.',
      '2. Y otro más.',
    ].join('\n');
    render(<AgentReply reply={reply} />);

    expect(screen.getByRole('heading', { name: 'Turno 1' })).toBeVisible();
    expect(screen.getByText('Y otro más.')).toBeVisible();
    expect(screen.getByText('sigue entero')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
