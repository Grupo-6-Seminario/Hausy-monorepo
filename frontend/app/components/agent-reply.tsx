'use client';

import { Fragment, type ReactNode, useEffect, useState } from 'react';

import { prefersReducedMotion } from '@/lib/utils';

type ReplyBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'rule' }
  | { type: 'list'; ordered: boolean; items: string[] };

function appendListItem(blocks: ReplyBlock[], ordered: boolean, text: string) {
  const previous = blocks.at(-1);
  if (previous?.type === 'list' && previous.ordered === ordered) {
    previous.items.push(text);
    return;
  }
  blocks.push({ type: 'list', ordered, items: [text] });
}

function parseReply(reply: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];

  for (const rawLine of reply.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^-{3,}$/.test(line)) {
      blocks.push({ type: 'rule' });
      continue;
    }

    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      blocks.push({ type: 'heading', text: heading[1] });
      continue;
    }

    const numbered = line.match(/^\d+[.)]\s+(.+)$/);
    if (numbered) {
      appendListItem(blocks, true, numbered[1]);
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      appendListItem(blocks, false, bullet[1]);
      continue;
    }

    blocks.push({ type: 'paragraph', text: line });
  }

  return blocks;
}

// "#N" names the card ranked N; with a way to show it, it is a button.
function renderReferences(text: string, onCard?: (rank: number) => void) {
  if (!onCard) return text;
  return text.split(/(#\d+)/g).map((part, index) => {
    if (index % 2 === 0) return part;
    const rank = Number(part.slice(1));
    return (
      <button
        key={index}
        type="button"
        className="reply-reference"
        aria-label={`Ver la propiedad ${part}`}
        onClick={() => onCard(rank)}
      >
        {part}
      </button>
    );
  });
}

function renderInline(text: string, onCard?: (rank: number) => void): ReactNode[] {
  // Italics must hug their text, so a lone "3 * 2" stays literal.
  return text.split(/(\*\*[^*]+\*\*|\*[^\s*](?:[^*]*[^\s*])?\*)/g).map((part, index) => {
    // split puts the captured markers at odd indices.
    if (index % 2 === 1 && part.startsWith('**')) {
      return <strong key={index}>{renderReferences(part.slice(2, -2), onCard)}</strong>;
    }
    if (index % 2 === 1) {
      return <em key={index}>{renderReferences(part.slice(1, -1), onCard)}</em>;
    }
    return <Fragment key={index}>{renderReferences(part, onCard)}</Fragment>;
  });
}

// Keys are positions: a streamed reply only grows at its end, so every block
// keeps its node while text is added.
function renderBlocks(blocks: ReplyBlock[], onCard?: (rank: number) => void) {
  return blocks.map((block, index) => {
    if (block.type === 'rule') return <hr key={index} />;
    if (block.type === 'heading') {
      return <h3 key={index}>{renderInline(block.text, onCard)}</h3>;
    }
    if (block.type === 'list') {
      const List = block.ordered ? 'ol' : 'ul';
      return (
        <List key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, onCard)}</li>
          ))}
        </List>
      );
    }
    return <p key={index}>{renderInline(block.text, onCard)}</p>;
  });
}

export function AgentReply({
  reply,
  onCard,
}: {
  reply: string;
  // Shows the card a "#N" names; without it "#N" stays text.
  onCard?: (rank: number) => void;
}) {
  return (
    <section className="agent-reply" aria-label="Explicación de Hausy">
      {renderBlocks(parseReply(reply), onCard)}
    </section>
  );
}

// useDrainedText reveals `target` a few characters per animation frame:
// max(2, ceil(buffer / 10)), so bursts from the network read as steady typing.
// When the target is replaced by a longer final text with the same beginning,
// it keeps draining from where it was. Reduced motion shows it at once.
export function useDrainedText(target: string): string {
  const [count, setCount] = useState(0);
  const instant =
    typeof requestAnimationFrame !== 'function' || prefersReducedMotion();
  useEffect(() => {
    if (instant || count >= target.length) return;
    const frame = requestAnimationFrame(() =>
      setCount((shown) =>
        Math.min(
          target.length,
          shown + Math.max(2, Math.ceil((target.length - shown) / 10)),
        ),
      ),
    );
    return () => cancelAnimationFrame(frame);
  }, [instant, count, target]);
  return instant ? target : target.slice(0, count);
}
