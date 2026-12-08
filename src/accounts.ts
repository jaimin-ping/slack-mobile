import { api, clearLastWorkspace, getLastWorkspace, getSession, saveLastWorkspace, setSession, User, Workspace } from './api';
import { storage } from './storage';

/** An account that is signed in but not the one on screen right now (Slack-style account switching). */
export interface ParkedAccount {
  user: User;
  token: string;
  server: string;
  workspaces: Workspace[];
  lastSlug: string | null;
}

const KEY = 'ping-chat-parked-accounts';

async function readAll(): Promise<ParkedAccount[]> {
  const raw = await storage.get(KEY);

  try {
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

const writeAll = (accounts: ParkedAccount[]) => storage.set(KEY, JSON.stringify(accounts));

export const getParkedAccounts = (): Promise<ParkedAccount[]> => readAll();

/** Puts an account aside, replacing any earlier entry for the same person. */
export async function parkAccount(account: ParkedAccount): Promise<void> {
  const accounts = (await readAll()).filter((item) => item.user.id !== account.user.id);

  accounts.push(account);
  await writeAll(accounts);
}

export async function removeParkedAccount(userId: number): Promise<void> {
  await writeAll((await readAll()).filter((item) => item.user.id !== userId));
}

/** Parks whoever is signed in right now (if anyone), with a fresh workspace list so its rail badge stays close to right. */
export async function parkCurrentAccount(): Promise<void> {
  const current = getSession();

  if (!current) return;

  const workspaces = await api<Workspace[]>('/workspaces').catch(() => []);
  const lastSlug = await getLastWorkspace();

  await parkAccount({ user: current.user, token: current.token, server: current.server, workspaces, lastSlug });
}

/**
 * Makes a parked account the active one: removes it from the parked list, swaps the live session and
 * remembered workspace over to it, and hands back what it was last looking at.
 */
export async function activateParkedAccount(userId: number): Promise<ParkedAccount | null> {
  const accounts = await readAll();
  const index = accounts.findIndex((item) => item.user.id === userId);

  if (index === -1) return null;

  const [account] = accounts.splice(index, 1);
  await writeAll(accounts);
  await setSession({ server: account.server, token: account.token, user: account.user });

  if (account.lastSlug) await saveLastWorkspace(account.lastSlug);
  else await clearLastWorkspace();

  return account;
}
