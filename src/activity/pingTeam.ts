import { api, Channel } from '../api';

/**
 * The person's Ping Team conversation (the read-only chat where leave, late coming, task and time-fix cards arrive). Its push
 * notifications carry only the workspace, not the conversation, so a tap looks it up here.
 */
export async function findPingTeam(slug: string): Promise<number | null> {
  try {
    const result = await api<{ channels: Channel[] }>(`/w/${slug}`);

    return result.channels.find((channel) => channel.app === 'ping_team')?.id ?? null;
  } catch {
    return null;
  }
}
