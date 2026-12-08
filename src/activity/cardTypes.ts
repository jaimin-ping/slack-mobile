/**
 * The Ping Team cards in chat (leave, late coming, tasks, time fixes, "not checked in"): what the server puts on a message
 * whose `event` is one of these. Only the one that matches `event` is filled, the others are null. A card's `kind` (or `card`)
 * is why it was sent to this person; its `status` is how the thing stands now (the server rebuilds it on every fetch).
 */
export interface PersonRef {
  id: number;
  name: string;
  avatar_url?: string | null;
}

export type CardEvent = 'leave' | 'notice' | 'taskreq' | 'leavechange' | 'logchange' | 'attn';

export const CARD_EVENTS: readonly string[] = ['leave', 'notice', 'taskreq', 'leavechange', 'logchange', 'attn'];

export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveItem {
  kind: 'request' | 'submitted' | 'inform' | 'approved' | 'rejected' | 'cancelled' | 'edited' | 'absent' | 'absent_team' | string;
  id: number;
  workspace_id: number;
  user: PersonRef | null;
  type: 'sick' | 'casual' | 'personal' | 'festival' | 'wfh' | 'other' | 'absent' | string;
  type_label: string;
  half: 'first' | 'second' | null;
  from_time: string | null;
  to_time: string | null;
  availability: string | null;
  start_date: string;
  end_date: string;
  dates_label: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  decided_by: { id: number; name: string } | null;
  decided_at: string | null;
  decision_note: string | null;
  auto: boolean;
  worked_minutes: number;
  informs: { id: number; name: string }[];
  created_at: string;
  /** Edits and "I worked" waiting for HR, and the decided ones (the Leave tab's list has them; a card does not). */
  changes?: LeaveChangeItem[];
}

export interface LeaveChangeItem {
  /** Why it was sent to this person. */
  card: 'request' | 'submitted' | 'approved' | 'rejected' | string;
  id: number;
  leave_id: number;
  /** An edit of the leave, or "I worked on this leave". */
  kind: 'edit' | 'worked';
  data: { type?: string; half?: string | null; from_time?: string | null; to_time?: string | null; start_date?: string; end_date?: string; reason?: string; date?: string; minutes?: number };
  summary: string;
  note: string | null;
  status: LeaveStatus;
  user: PersonRef | null;
  decided_by: { id: number; name: string } | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  leave: LeaveItem | null;
}

/** Late coming or early going. A removed notice is only `{kind, removed: true, id}`. */
export interface NoticeItem {
  kind: 'reported' | 'team' | string;
  removed?: boolean;
  id: number;
  workspace_id?: number;
  type?: 'late' | 'early';
  user?: PersonRef | null;
  date?: string;
  date_label?: string;
  time?: string;
  time_label?: string;
  reason?: string;
  informs?: { id: number; name: string }[];
  actual_label?: string | null;
  /** Minutes: positive is later than said, negative is earlier. */
  actual_diff_minutes?: number | null;
  created_at?: string;
}

export interface TaskRequestItem {
  kind: 'asked' | 'got' | string;
  id: number;
  user: PersonRef | null;
  note: string | null;
  asked: boolean;
  status: 'open' | 'done' | 'found' | 'cancelled' | string;
  resolved_by: { id: number; name: string; role: string | null } | null;
  task: { id: number; title: string; status: string } | null;
  resolved_at: string | null;
  found: { note: string; from: { id: number; name: string; role: string | null } | null } | null;
  created_at: string;
}

export interface LogChangeItem {
  /** Why it was sent to this person; "edited" is HR changing someone's time directly. */
  card: 'request' | 'submitted' | 'approved' | 'rejected' | 'edited' | string;
  id: number;
  log_id: number;
  type: string | null;
  what: string;
  lines: string[];
  note: string | null;
  status: LeaveStatus;
  user: PersonRef | null;
  by: PersonRef | null;
  decided_by: { id: number; name: string } | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

export interface AttnItem {
  kind: 'missing' | 'missing_team' | string;
  date: string;
  people: PersonRef[];
}
