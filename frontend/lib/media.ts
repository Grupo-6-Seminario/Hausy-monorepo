import { useSyncExternalStore } from 'react';

// Below this width the workspace is a phone's: results fill the page and the
// conversation and the Entrevista breve are bottom sheets.
export const PHONE = '(max-width: 640px)';

// Whether a media query matches, following it as the window changes. The
// server renders as if it did not.
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (change) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener('change', change);
      return () => list?.removeEventListener('change', change);
    },
    () => window.matchMedia?.(query).matches ?? false,
    () => false,
  );
}
