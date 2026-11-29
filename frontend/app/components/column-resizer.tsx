'use client';

import { useEffect, useRef } from 'react';

interface ColumnResizerProps {
  label: string;
  // Where this device keeps the chosen width.
  storageKey: string;
  // The parent's non-inherited custom property the grid reads the width from.
  property: string;
  min: number;
  // The width the stylesheet gives when nothing was chosen.
  fallback: number;
}

// Up to three eighths of the window: a quarter less than half.
const maxWidth = (min: number) => Math.max(min, Math.round(window.innerWidth * 0.375));

function read(key: string): number | undefined {
  try {
    return Number(localStorage.getItem(key)) || undefined;
  } catch {
    return undefined;
  }
}

function keep(key: string, width: number | undefined) {
  try {
    if (width === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(width));
  } catch {
    // Private mode: the width lasts as long as the page.
  }
}

/**
 * A window splitter for the column before it. Dragging writes the width
 * straight to the parent's custom property, so no React render runs per frame.
 * Arrows step 16px (Shift 64px), Home and End jump to the bounds, and a double
 * click returns to the stylesheet's width.
 */
export function ColumnResizer({ label, storageKey, property, min, fallback }: ColumnResizerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useRef<number | undefined>(undefined);

  // Clamps and applies a width; undefined returns to the stylesheet's.
  const apply = (next: number | undefined) => {
    const handle = ref.current;
    const parent = handle?.parentElement;
    if (!handle || !parent) return;
    const max = maxWidth(min);
    width.current =
      next === undefined ? undefined : Math.min(max, Math.max(min, Math.round(next)));
    if (width.current === undefined) parent.style.removeProperty(property);
    else parent.style.setProperty(property, `${width.current}px`);
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(width.current ?? Math.min(max, fallback)));
  };

  useEffect(() => {
    apply(read(storageKey));
    // A narrower window lowers the bound; the column follows it.
    const fit = () => apply(width.current);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- apply only reads refs and props fixed for the page.
  }, []);

  const current = () => width.current ?? fallback;

  return (
    <div
      ref={ref}
      className="column-resizer"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A focusable, draggable separator is the ARIA window splitter; an <hr> cannot be one.
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuenow={fallback}
      tabIndex={0}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16;
        const next = {
          ArrowLeft: current() - step,
          ArrowRight: current() + step,
          Home: min,
          End: maxWidth(min),
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        apply(next);
        keep(storageKey, width.current);
      }}
      onPointerDown={(event) => {
        if (event.button > 0) return;
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const start = current();
        const move = (e: PointerEvent) => apply(start + e.clientX - startX);
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          keep(storageKey, width.current);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      }}
      onDoubleClick={() => {
        apply(undefined);
        keep(storageKey, undefined);
      }}
    />
  );
}
