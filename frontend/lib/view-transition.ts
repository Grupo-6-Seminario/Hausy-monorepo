// The landing's exit.
//
// The first message turns the welcome view into the search workspace, which
// replaces almost the whole page. `morph` applies that change inside one
// browser view transition, so the landing fades out while the workspace makes
// its own entrance: the conversation panel slides in from the left and the
// results fade in after it (CSS, "Landing to workspace" in `app/globals.css`,
// keyed on `data-morphing` on `<html>` while it runs). On a phone the composer
// travels from the landing to its dock at the bottom. Follow-ups are frequent
// and never use it: their new content fades in where it lands.
//
// Where the browser cannot animate views, or the reader asked for reduced
// motion, the update is applied at once and nothing else changes.

import { flushSync } from 'react-dom';

import { prefersReducedMotion } from './utils';

let running: ViewTransition | undefined;

/**
 * Applies `update` (React state setters) as the landing's animated exit.
 * Resolves once the DOM shows the workspace; the animation may still be
 * running. Anything that renders into the workspace, like a request's
 * results, should wait for this.
 */
export function morph(update: () => void): Promise<void> {
  const root = document.documentElement;
  if (
    typeof document.startViewTransition !== 'function' ||
    prefersReducedMotion()
  ) {
    update();
    return Promise.resolve();
  }

  root.dataset.morphing = 'workspace';
  // The browser captures the old view first, then calls back; flushSync makes
  // React commit inside that callback so the new view is captured complete.
  const transition = document.startViewTransition(() => flushSync(update));
  running = transition;
  const settle = () => {
    if (running !== transition) return;
    running = undefined;
    delete root.dataset.morphing;
  };
  transition.finished.then(settle, settle);
  return transition.updateCallbackDone;
}
