import { useEffect, useState } from 'react';

/**
 * One counter for the whole app: every in-flight network call (src/api.ts's `send`) bumps it up and
 * down, so the top loading bar shows for any request without each screen wiring its own spinner.
 */
let activeRequests = 0;
let listeners: Array<(active: boolean) => void> = [];

const notify = () => listeners.forEach((listener) => listener(activeRequests > 0));

export function startLoading() {
  activeRequests += 1;
  if (activeRequests === 1) notify();
}

export function stopLoading() {
  activeRequests = Math.max(0, activeRequests - 1);
  if (activeRequests === 0) notify();
}

export function useGlobalLoading(): boolean {
  const [active, setActive] = useState(activeRequests > 0);

  useEffect(() => {
    listeners.push(setActive);
    return () => {
      listeners = listeners.filter((listener) => listener !== setActive);
    };
  }, []);

  return active;
}
