'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  dragVelocity,
  type DragSample,
  FLICK,
  halfSnap,
  rubberBand,
  settleSnap,
  type Snap,
  type SnapPoints,
  trackDrag,
} from '@/lib/sheet-snap';
import { PHONE, useMediaQuery } from '@/lib/media';
import { prefersReducedMotion } from '@/lib/utils';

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
// finger from the handle, then settled on a snap with --ease-drawer. A tap on
// the handle raises the lowered sheet to half or lowers a raised one. Snaps
// are React state; positions never are.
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
  const toggleRef = useRef<HTMLButtonElement>(null);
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

  // The snaps follow the sheet's height and the composer's. A window resize
  // jumps to the current snap; a composer that changes height (the interview
  // strip arriving or leaving) glides the sheet with it, as one surface.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const handle = handleRef.current;
    const dockBox = dockRef.current;
    const body = bodyRef.current;
    if (!on || !panel || !handle || !dockBox) return;
    const shell = panel.closest<HTMLElement>('.site-shell');
    let entered = false;
    let frame = 0;
    let dockHeight = dockBox.offsetHeight;
    // A slide waiting for the next frame; a later report keeps it.
    let gliding = false;
    // Starts the dock `from` px below its place and slides it home.
    const slideDock = (from: string, duration: number) => {
      dockBox.style.transition = 'none';
      dockBox.style.transform = `translate3d(0, ${from}, 0)`;
      void dockBox.offsetHeight;
      dockBox.style.transition = `transform ${duration}ms ${SETTLE}`;
      dockBox.style.transform = '';
    };
    const measure = () => {
      const height = panel.offsetHeight;
      // How much the composer grew since the last report.
      const grew = dockBox.offsetHeight - dockHeight;
      dockHeight = dockBox.offsetHeight;
      // A pixel of rounding as the dock settles into place is not a change.
      if (entered && Math.abs(grew) > 2 && !prefersReducedMotion()) {
        gliding = true;
        // Before this frame paints, a grown dock still sits where it was. A
        // shrunk one stays put: lifting it would open a gap at the bottom.
        if (grew > 0) {
          dockBox.style.transition = 'none';
          dockBox.style.transform = `translate3d(0, ${grew}px, 0)`;
        }
      }
      const peekHeight = handle.offsetHeight + dockBox.offsetHeight;
      const peek = Math.max(0, height - peekHeight);
      // The chat keeps room to show under the search line. An opened
      // summary does not count: half stays put while the reader looks.
      const log = body?.querySelector('[role="log"]');
      const drawer = body?.querySelector<HTMLElement>('.sheet-summary-drawer');
      const chatTop = log
        ? log.getBoundingClientRect().top -
          panel.getBoundingClientRect().top -
          (drawer?.offsetHeight ?? 0)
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
        const glide = gliding;
        gliding = false;
        if (glide) {
          dockBox.style.transition = `transform 300ms ${SETTLE}`;
          dockBox.style.transform = '';
        }
        if (resettle && !drag.current?.active) {
          settle(snapRef.current, glide ? 300 : 0);
        }
      });
      if (!entered) {
        // It rises into place from below the screen the first time, the
        // composer with it.
        entered = true;
        write(height);
        void panel.offsetHeight;
        settle(snapRef.current);
        // Leaving the landing, the view transition carries the composer to
        // the dock itself (globals.css, "Landing to workspace").
        if (!prefersReducedMotion() && !document.documentElement.dataset.morphing) {
          slideDock('100%', 400);
        }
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
      for (const box of [panel, body, dockBox]) {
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
      // A tap that caught a moving sheet settles it; it does not also toggle.
      if (state.frozen) {
        suppressClick();
        release(settleSnap(y.current, 0, points.current));
      }
      return;
    }
    suppressClick();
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

  // The click that follows a drag or a catch is not a tap.
  function suppressClick() {
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 60);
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
        toggleRef.current?.focus();
      }
      onSnap('peek');
    };
    document.addEventListener('keydown', lower);
    return () => document.removeEventListener('keydown', lower);
  }, [on, snap, onSnap]);

  const raised = snap !== 'peek';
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
                aria-hidden={raised}
              >
                {status}
              </p>
              <ChevronUp className="sheet-chevron" aria-hidden="true" />
            </div>
            {/* Covers the whole handle, so a tap anywhere on it toggles; the
                status stays outside it to keep announcing. */}
            <button
              ref={toggleRef}
              type="button"
              className="sheet-toggle"
              aria-label={
                raised ? 'Bajar la conversación' : 'Ver la conversación'
              }
              aria-expanded={raised}
              onClick={() => onSnap(raised ? 'peek' : 'half')}
            />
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

interface SheetSummaryProps {
  // The criteria in use, joined into the one line that shows.
  line: string;
  // How many situation chips the line leaves out.
  more: number;
  children: ReactNode;
}

// The phone sheet's search, folded into one line above the chat. A tap opens
// its chips in place; the chat keeps the rest of the sheet.
export function SheetSummary({ line, more, children }: SheetSummaryProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="sheet-summary">
      <button
        type="button"
        className="sheet-summary-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="sr-only">Tu búsqueda: </span>
        <span className="sheet-summary-line">{line}</span>
        {more > 0 ? (
          <span className="sheet-summary-more">
            <span aria-hidden="true">+{more}</span>
            <span className="sr-only">, y {more} datos de tu situación</span>
          </span>
        ) : null}
        <ChevronDown aria-hidden="true" />
      </button>
      <div
        id={id}
        className="sheet-summary-drawer"
        data-open={open ? '' : undefined}
        inert={!open}
      >
        <div>{children}</div>
      </div>
    </div>
  );
}
