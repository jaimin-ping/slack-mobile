import { storage } from './storage';

/**
 * A short diary of what happened to buzzes on this phone (arrived, shown, alarm started, answered, ...), kept on the
 * phone, so "why did the buzz not show?" can be answered later. It holds the last 200 lines and never throws.
 */
const KEY = 'buzz-diagnostic-log';
const MAX = 200;

let lines: string[] | null = null;
let saving: Promise<void> = Promise.resolve();

async function load(): Promise<string[]> {
  if (!lines) {
    try {
      lines = JSON.parse((await storage.get(KEY)) ?? '[]');
    } catch {
      lines = [];
    }
  }

  return lines as string[];
}

export function logBuzz(step: string, detail?: unknown): void {
  const text = `${new Date().toISOString()} ${step}${detail === undefined ? '' : ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`;

  console.log('[buzz]', step, detail ?? '');

  // Writes run one after another, so two quick lines never overwrite each other.
  saving = saving
    .then(async () => {
      const all = await load();

      all.push(text);
      if (all.length > MAX) all.splice(0, all.length - MAX);
      await storage.set(KEY, JSON.stringify(all));
    })
    .catch(() => {});
}

export async function readBuzzLog(): Promise<string> {
  await saving;

  return (await load()).join('\n');
}
