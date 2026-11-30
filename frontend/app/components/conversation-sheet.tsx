'use client';

import { ChevronUp } from 'lucide-react';
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';

import {
  dragVelocity,
  type DragSample,
  FLICK,
  halfSnap,
  nextSnap,
  rubberBand,
  settleSnap,
  type Snap,
  type SnapPoints,
  trackDrag,
} from '@/lib/sheet-snap';
import { PHONE, useMediaQuery } from '@/lib/media';
import { prefersReducedMotion } from '@/lib/utils';

const cycleLabel: Record<Snap, [string, string]> = {
  peek: ['Ver', 'Ver la conversación'],
  half: ['Ampliar', 'Ampliar la conversación'],
  full: ['Bajar', 'Bajar la conversación'],
};

const SETTLE = 'var(--ease-drawer)';

interface ConversationSheetProps {
  // A phone with results: the conversation leaves the page for the sheet.
  active: boolean;
  snap: Snap;
  onSnap: (snap: Snap) => void;
  // The current progress line or the start of the last reply, for the peek.
  status: string;
  // The composer, docked under the sheet so it stays in reach at every snap.
  dock: ReactNode;
  children: ReactNode;
}

// The phone's conversation sheet. Wider screens, and a phone before results,
// see its parts in the page as before: every wrapper is `display: contents`.
// On a phone the panel is moved only by writing its transform: 1:1 under the
// finger from the handle, then settled on a snap with --ease-drawer. Snaps are
// React state; positions never are.
export function ConversationSheet({
  active,
  snap,
  onSnap,
  status,
  dock,
  children,
}: ConversationSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const cycleRef = useRef<HTMLButtonElement>(null);
  const points = useRef<SnapPoints>({ full: 0, half: 0, peek: 0 });
  // Where the panel was last written, and the snap it is settling on.
  const y = useRef(0);
  const settling = useRef<Snap | null>(null);
  const snapRef = useRef(snap);
  const drag = useRef<{
    id: number;
    startY: number;
    from: number;
    active: boolean;
    frozen: boolean;
    samples: DragSample[];
  } | null>(null);
  const dragged = useRef(false);
  const endPress = useRef(() => {});
  const phone = useMediaQuery(PHONE);
  const on = active && phone;

  function write(next: number, transition = 'none') {
    const panel = panelRef.current;
    if (!panel) return;
    y.current = next;
    panel.style.transition = transition;
    panel.style.transform = `translate3d(0, ${next}px, 0)`;
  }

  // Settles on a snap. The body ends where the screen does, so its log
  // scrolls through what shows.
  function settle(target: Snap, duration = 400) {
    settling.current = target;
    if (bodyRef.current) {
      bodyRef.current.style.paddingBottom = `${points.current[target]}px`;
    }
    write(
      points.current[target],
      prefersReducedMotion() ? 'none' : `transform ${duration}ms ${SETTLE}`,
    );
  }

  // The snaps follow the sheet's height and the composer's; a resize jumps
  // to the current one without animating.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const handle = handleRef.current;
    const dockBox = dockRef.current;
    const body = bodyRef.current;
    if (!on || !panel || !handle || !dockBox) return;
    const shell = panel.closest<HTMLElement>('.site-shell');
    let entered = false;
    let frame = 0;
    const measure = () => {
      const height = panel.offsetHeight;
      const peekHeight = handle.offsetHeight + dockBox.offsetHeight;
      const peek = Math.max(0, height - peekHeight);
      // The chat keeps room to show under the title and chips.
      const log = body?.querySelector('[role="log"]');
      const chatTop = log
        ? log.getBoundingClientRect().top - panel.getBoundingClientRect().top
        : 0;
      const half = halfSnap({
        height,
        peek,
        dock: dockBox.offsetHeight,
        chatTop,
      });
      // The observer's first report repeats what was just measured.
      if (
        entered &&
        points.current.peek === peek &&
        points.current.half === half
      ) {
        return;
      }
      points.current = { full: 0, half, peek };
      panel.style.paddingBottom = `${dockBox.offsetHeight}px`;
      // The last card stays above the peek, and a resized sheet settles on
      // its snap again. A frame later: settling resizes the chat, and
      // resizing inside an observer's report would loop the observers.
      const resettle = entered;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        shell?.style.setProperty('--sheet-peek', `${peekHeight}px`);
        if (resettle && !drag.current?.active) settle(snapRef.current, 0);
      });
      if (!entered) {
        // It rises into place from below the screen the first time.
        entered = true;
        write(height);
        void panel.offsetHeight;
        settle(snapRef.current);
      }
    };
    measure();
    const resize = new ResizeObserver(measure);
    // Border boxes: the paddings written here must not report back.
    resize.observe(panel, { box: 'border-box' });
    resize.observe(dockBox, { box: 'border-box' });
    // Chips added above the chat shrink it, and the half snap follows.
    const log = body?.querySelector('[role="log"]');
    if (log) resize.observe(log, { box: 'border-box' });
    return () => {
      // A drag in progress ends with the sheet: its listeners would write
      // to a panel that is back in the page.
      endPress.current();
      drag.current = null;
      resize.disconnect();
      cancelAnimationFrame(frame);
      shell?.style.removeProperty('--sheet-peek');
      for (const box of [panel, body]) {
        box?.style.removeProperty('transform');
        box?.style.removeProperty('transition');
        box?.style.removeProperty('padding-bottom');
      }
    };
  }, [on]);

  useEffect(() => () => endPress.current(), []);

  useEffect(() => {
    snapRef.current = snap;
    if (!on || settling.current === snap) return;
    settle(snap);
  }, [on, snap]);

  // Where the panel is on screen right now, mid-settle included.
  function live() {
    const panel = panelRef.current;
    if (!panel || typeof DOMMatrix === 'undefined') return y.current;
    return new DOMMatrix(getComputedStyle(panel).transform).m42;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!on || drag.current || event.button > 0) return;
    // A finger landing on a settling sheet catches it where it is.
    const now = live();
    const frozen = Math.abs(now - y.current) > 1;
    if (frozen) write(now);
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      from: now,
      active: false,
      frozen,
      samples: [{ y: event.clientY, t: event.timeStamp }],
    };
    // The window hears the press out: a quick flick leaves the handle before
    // the drag starts, so it cannot hold the pointer yet.
    const stop = new AbortController();
    const options = { signal: stop.signal };
    endPress.current = () => stop.abort();
    window.addEventListener('pointermove', onPointerMove, options);
    window.addEventListener('pointerup', onPointerUp, options);
    window.addEventListener('pointercancel', onPointerUp, options);
  }

  function onPointerMove(event: globalThis.PointerEvent) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    // A tap on the button stays a tap until the finger actually moves.
    if (!state.active) {
      if (Math.abs(event.clientY - state.startY) < 6) return;
      state.active = true;
      handleRef.current?.setPointerCapture(event.pointerId);
    }
    const { full, peek } = points.current;
    write(rubberBand(state.from + event.clientY - state.startY, full, peek));
    trackDrag(state.samples, event.clientY, event.timeStamp);
  }

  function onPointerUp(event: globalThis.PointerEvent) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    endPress.current();
    if (!state.active) {
      if (state.frozen) release(settleSnap(y.current, 0, points.current));
      return;
    }
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 60);
    const velocity = dragVelocity(state.samples);
    const target = settleSnap(y.current, velocity, points.current);
    // A flick lands at about the speed it left the finger: the curve starts
    // near 2.25 times its average speed.
    const distance = Math.abs(points.current[target] - y.current);
    const duration =
      Math.abs(velocity) > FLICK
        ? Math.min(400, Math.max(220, (2.25 * distance) / Math.abs(velocity)))
        : 400;
    release(target, duration);
  }

  function release(target: Snap, duration?: number) {
    settle(target, duration);
    onSnap(target);
  }

  // Escape lowers a raised sheet, unless a dialog or the menu takes it first.
  // Focus left in what hides goes to the sheet's button.
  useEffect(() => {
    if (!on || snap === 'peek') return;
    const lower = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [popover]:popover-open'))
        return;
      event.preventDefault();
      if (bodyRef.current?.contains(document.activeElement)) {
        cycleRef.current?.focus();
      }
      onSnap('peek');
    };
    document.addEventListener('keydown', lower);
    return () => document.removeEventListener('keydown', lower);
  }, [on, snap, onSnap]);

  const [cycleText, cycleName] = cycleLabel[snap];
  return (
    <div className="conversation-sheet">
      <div
        ref={panelRef}
        className="sheet-panel"
        data-snap={on ? snap : undefined}
      >
        {on ? (
          // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- The pointer drag has its keyboard equivalent in the button.
          <div
            ref={handleRef}
            className="sheet-handle"
            onPointerDown={onPointerDown}
            onClickCapture={(event) => {
              if (!dragged.current) return;
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <span className="sheet-grab" aria-hidden="true" />
            <div className="sheet-line">
              <p
                className="sheet-status"
                aria-live="polite"
                // The log says it itself once it shows.
                aria-hidden={snap !== 'peek'}
              >
                {status}
              </p>
              <button
                ref={cycleRef}
                type="button"
                className="sheet-cycle"
                aria-label={cycleName}
                onClick={() => onSnap(nextSnap(snap))}
              >
                <ChevronUp aria-hidden="true" />
                {cycleText}
              </button>
            </div>
          </div>
        ) : null}
        <div ref={bodyRef} className="sheet-body" inert={on && snap === 'peek'}>
          {children}
        </div>
      </div>
      <div ref={dockRef} className="sheet-dock">
        {dock}
      </div>
    </div>
  );
}
