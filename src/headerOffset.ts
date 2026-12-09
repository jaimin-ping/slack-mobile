import { useEffect, useState } from 'react';

/**
 * How tall the workspace header is, so the top loading bar can sit right below it instead of
 * overlapping it. Reported by WorkspaceHeader itself, since every tab shares that one component.
 */
let headerOffset = 0;
let listeners: Array<(value: number) => void> = [];

export function setHeaderOffset(value: number) {
  if (headerOffset === value) return;
  headerOffset = value;
  listeners.forEach((listener) => listener(headerOffset));
}

export function useHeaderOffset(): number {
  const [value, setValue] = useState(headerOffset);

  useEffect(() => {
    listeners.push(setValue);
    return () => {
      listeners = listeners.filter((listener) => listener !== setValue);
    };
  }, []);

  return value;
}
