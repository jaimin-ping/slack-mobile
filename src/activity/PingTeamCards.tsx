import { ReactNode, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { getMembers } from '../workspaceData';
import { AttnItem, LeaveChangeItem, LeaveItem, LeaveStatus, LogChangeItem, NoticeItem, TaskRequestItem } from './cardTypes';
import { clock, prettyDay } from './time';

/**
 * The Ping Team cards in chat: leave, leave changes, late coming / early going, task requests, time fixes and the
 * "not checked in" alert. The wording, chips and buttons follow the web app's cards; the colours follow the theme.
 */

// ---------- helpers ----------

export type Tone = 'amber' | 'emerald' | 'rose' | 'sky' | 'violet' | 'indigo' | 'red' | 'slate';

// Four looks only, so a screen never turns into a rainbow: teal (good, brand), amber (waiting, careful), red (bad) and grey (the rest).
// The other names stay so the cards keep saying what they mean, and each one maps onto one of the four.
const TEAL = { dark: '#2dd4bf', light: '#0f766e' };
const RED = { dark: '#f87171', light: '#b91c1c' };
const GREY = { dark: '#cbd5e1', light: '#475569' };

const BASE: Record<Exclude<Tone, 'slate'>, { dark: string; light: string }> = {
  amber: { dark: '#fbbf24', light: '#92400e' },
  emerald: TEAL,
  rose: RED,
  sky: GREY,
  violet: GREY,
  indigo: GREY,
  red: RED,
};

const TEAL_TINT = 'rgba(20,184,166,0.18)';
const RED_TINT = 'rgba(239,68,68,0.16)';
const GREY_TINT = 'rgba(148,163,184,0.16)';

const TINT: Record<Exclude<Tone, 'slate'>, string> = {
  amber: 'rgba(245,158,11,0.18)',
  emerald: TEAL_TINT,
  rose: RED_TINT,
  sky: GREY_TINT,
  violet: GREY_TINT,
  indigo: GREY_TINT,
  red: RED_TINT,
};

/** The background and text colour of a tone, for the theme in use (also for boxes that are not pills). */
export function toneStyle(tone: Tone, colors: ThemeColors, isDark: boolean): { bg: string; fg: string } {
  return tone === 'slate' ? { bg: colors.inputBg, fg: colors.textSecondary } : { bg: TINT[tone], fg: BASE[tone][isDark ? 'dark' : 'light'] };
}

/** A coloured pill (type, status, time, actual). Colours that read on the dark themes and on the light one. */
export function Pill({ text, tone, colors, isDark, strong }: { text: string; tone: Tone; colors: ThemeColors; isDark: boolean; strong?: boolean }) {
  const bg = tone === 'slate' ? colors.inputBg : TINT[tone];
  const fg = tone === 'slate' ? colors.textSecondary : BASE[tone][isDark ? 'dark' : 'light'];

  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderColor: tone === 'slate' ? colors.line : 'transparent', borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: strong ? '800' : '700' }}>{text}</Text>
    </View>
  );
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'amber' },
  approved: { label: 'Approved', tone: 'emerald' },
  rejected: { label: 'Rejected', tone: 'rose' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
};

/** "Waiting" / "Taken back" are what the change cards call pending and cancelled. */
const CHANGE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: 'amber' },
  approved: { label: 'Approved', tone: 'emerald' },
  rejected: { label: 'Rejected', tone: 'rose' },
  cancelled: { label: 'Taken back', tone: 'slate' },
};

/** "Nov 26, 3:05 PM" for when something was decided. */
const decidedAt = (iso: string | null) => (iso ? `${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock(iso)}` : '');

const lower = (value: string) => value.charAt(0).toLowerCase() + value.slice(1);

/** HR, admins and the owner approve (a manager does not); the web hides the buttons on your own request. */
function useCanApprove(meId: number, force?: boolean): boolean {
  if (force) return true;

  const role = getMembers().find((member) => member.id === meId)?.role;

  return role === 'owner' || role === 'admin' || role === 'hr';
}

function useCardStyles() {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return { colors, isDark, styles };
}

/** One card: a coloured header strip (title, and a status pill on the right) over a body. */
function Shell({ title, right, border, tint, children }: { title: string; right?: ReactNode; border: string; tint: string; children: ReactNode }) {
  const { styles } = useCardStyles();

  return (
    <View style={[styles.card, { borderColor: border }]}>
      <View style={[styles.head, { backgroundColor: tint, borderBottomColor: border }]}>
        <Text style={styles.headTitle}>{title}</Text>
        {right}
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

function Quote({ text }: { text: string }) {
  const { styles } = useCardStyles();

  return (
    <View style={styles.quote}>
      <Text style={styles.quoteText}>“{text}”</Text>
    </View>
  );
}

// ---------- buttons ----------

type Decision = 'approved' | 'rejected';

/**
 * Approve / Reject. `confirm` first asks for an optional note and then confirms (the leave card); otherwise the buttons act at
 * once and "+ Note" adds a note first (leave changes and time fixes). It shows the result until the live update replaces the card.
 */
export function DecideButtons({ path, confirm, onDecided }: { path: string; confirm?: boolean; onDecided?: () => void }) {
  const { colors, styles } = useCardStyles();
  const [stage, setStage] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Decision | null>(null);

  const send = async (decision: Decision) => {
    setBusy(true);
    setError(null);

    try {
      await api(path, 'POST', { decision, note: note.trim() || null });
      setDone(decision);
      onDecided?.();
    } catch (e) {
      const failure = e as ApiError;

      setError((confirm ? failure.field?.('decision') : undefined) ?? failure.message ?? 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return <Text style={styles.doneText}>{confirm ? (done === 'approved' ? '✅ You approved it' : '❌ You rejected it') : done === 'approved' ? '✅ Approved' : '❌ Rejected'}</Text>;
  }

  return (
    <View style={styles.decide}>
      {confirm && stage ? (
        <>
          <TextInput
            accessibilityLabel={stage === 'approved' ? 'Note for the approval' : 'Reason for rejecting'}
            autoFocus
            maxLength={300}
            onChangeText={setNote}
            placeholder={stage === 'approved' ? 'Note (optional), e.g. Enjoy!' : 'Reason (optional), e.g. Release week'}
            placeholderTextColor={colors.muted}
            style={styles.noteInput}
            value={note}
          />
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => send(stage)} style={[styles.go, stage === 'rejected' && styles.goReject, busy && styles.off]}>
              <Text style={styles.goText}>{busy ? 'Saving…' : stage === 'approved' ? 'Approve' : 'Reject'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => { setStage(null); setError(null); }} style={styles.plain}>
              <Text style={styles.plainText}>Cancel</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          {!confirm && noteOpen && (
            <TextInput accessibilityLabel="Note for them" maxLength={300} onChangeText={setNote} placeholder="Note for them (optional)" placeholderTextColor={colors.muted} style={styles.noteInput} value={note} />
          )}
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => (confirm ? setStage('approved') : send('approved'))} style={[styles.go, busy && styles.off]}>
              <Text style={styles.goText}>✓ Approve</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => (confirm ? setStage('rejected') : send('rejected'))} style={[styles.plain, styles.plainReject, busy && styles.off]}>
              <Text style={[styles.plainText, styles.plainRejectText]}>✕ Reject</Text>
            </Pressable>
            {!confirm && !noteOpen && (
              <Pressable accessibilityRole="button" onPress={() => setNoteOpen(true)} style={styles.link}>
                <Text style={styles.linkText}>+ Note</Text>
              </Pressable>
            )}
          </View>
        </>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

// ---------- leave ----------

const LEAVE_TYPE: Record<string, { icon: string; label: string; tone: Tone }> = {
  sick: { icon: '🤒', label: 'Sick leave', tone: 'rose' },
  casual: { icon: '🌤️', label: 'Casual leave', tone: 'sky' },
  personal: { icon: '🧳', label: 'Personal leave', tone: 'violet' },
  festival: { icon: '🪔', label: 'Festival leave', tone: 'amber' },
  other: { icon: '📝', label: 'Other leave', tone: 'slate' },
  wfh: { icon: '🏠', label: 'Work from home', tone: 'emerald' },
  absent: { icon: '🚫', label: 'No check-in', tone: 'red' },
};

const LEAVE_HEAD: Record<string, string> = {
  approved: '✅ Leave approved',
  rejected: '❌ Leave rejected',
  cancelled: '↩️ Leave cancelled',
  absent: '🚫 No check-in',
  absent_team: '🚫 No check-in',
  edited: '✏️ Leave changed by HR',
  request: '🌴 New leave request',
  submitted: '🌴 Leave request sent',
  inform: '🌴 Leave request',
};

const daysLabel = (days: number) => (days === 0.5 ? 'Half day' : `${days} ${days === 1 ? 'day' : 'days'}`);

export function LeaveCard({ leave, meId, slug, asApprover }: { leave: LeaveItem; meId: number; slug: string; /** Preview only. */ asApprover?: boolean }) {
  const { colors, isDark, styles } = useCardStyles();
  const canApprove = useCanApprove(meId, asApprover);
  const mine = leave.user?.id === meId;
  const who = mine ? 'You' : (leave.user?.name ?? 'Someone');
  const type = LEAVE_TYPE[leave.type] ?? LEAVE_TYPE.sick;
  const status = STATUS[leave.status] ?? STATUS.pending;
  const kind = leave.kind;
  const typeName = lower(leave.type_label ?? type.label);

  const line =
    kind === 'edited'
      ? 'HR changed your leave. It is now:'
      : kind === 'absent'
        ? `You didn’t check in on ${leave.dates_label} and had no leave, so it was marked as leave.`
        : kind === 'absent_team'
          ? `${who} didn’t check in on ${leave.dates_label} and had no leave, so it was marked as leave.`
          : kind === 'submitted'
            ? `You asked for ${typeName}`
            : kind === 'approved' || kind === 'rejected' || kind === 'cancelled'
              ? `${mine ? 'Your' : `${who}’s`} ${typeName} was ${kind}`
              : `${who} asked for ${typeName}`;

  const buttons = kind === 'request' && leave.status === 'pending' && canApprove && !mine;

  return (
    <Shell
      border={colors.line}
      right={<Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />}
      tint={colors.inputBg}
      title={LEAVE_HEAD[kind] ?? '🌴 Leave'}
    >
      <Text style={styles.lead}>{line}</Text>
      <View style={styles.chips}>
        <Pill colors={colors} isDark={isDark} text={`${type.icon} ${type.label}`} tone={type.tone} />
        <Pill colors={colors} isDark={isDark} strong text={`📅 ${leave.dates_label}`} tone="slate" />
        <Pill colors={colors} isDark={isDark} text={daysLabel(leave.days)} tone="slate" />
        {leave.availability && <Pill colors={colors} isDark={isDark} text={`🕐 ${leave.availability}`} tone="sky" />}
      </View>
      <Quote text={leave.reason} />
      {leave.decided_by && leave.status !== 'pending' && leave.status !== 'cancelled' && (
        <Text style={styles.small}>
          {leave.status === 'approved' ? 'Approved' : 'Rejected'} by <Text style={styles.bold}>{leave.decided_by.id === meId ? 'you' : leave.decided_by.name}</Text>
          {leave.decided_at ? ` · ${decidedAt(leave.decided_at)}` : ''}
          {leave.decision_note ? ` · “${leave.decision_note}”` : ''}
        </Text>
      )}
      {kind === 'absent' && (
        <View style={styles.hint}>
          <Text style={styles.hintText}>
            Were you working, or was it another kind of leave? Open <Text style={styles.bold}>My Activity → Leave</Text>: <Text style={styles.bold}>Edit</Text> it, or add the hours with{' '}
            <Text style={styles.bold}>I worked on this leave</Text>. HR approves it.
          </Text>
        </View>
      )}
      {buttons && <DecideButtons confirm path={`/w/${slug}/leaves/${leave.id}/decide`} />}
    </Shell>
  );
}

// ---------- leave change ----------

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;

  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};

export function LeaveChangeCard({ change, meId, slug, asApprover }: { change: LeaveChangeItem; meId: number; slug: string; asApprover?: boolean }) {
  const { colors, isDark, styles } = useCardStyles();
  const canApprove = useCanApprove(meId, asApprover);
  const mine = change.user?.id === meId;
  const who = mine ? 'You' : (change.user?.name ?? 'Someone');
  const card = change.card ?? 'request';
  const worked = change.kind === 'worked';
  const status = CHANGE_STATUS[change.status] ?? CHANGE_STATUS.pending;
  const head =
    card === 'approved'
      ? worked ? '✅ Work on leave approved' : '✅ Leave change approved'
      : card === 'rejected'
        ? worked ? '❌ Work on leave not approved' : '❌ Leave change not approved'
        : card === 'submitted'
          ? '📨 Sent for approval'
          : worked ? '💼 Worked on leave' : '✏️ Leave change request';
  const line = worked
    ? `${who} ${mine ? 'say you' : 'says they'} worked ${duration(change.data.minutes ?? 0)} on a leave day.`
    : `${who} ${mine ? 'asked' : 'asks'} to change ${mine ? 'your' : 'their'} ${change.leave?.type_label ? lower(change.leave.type_label) : 'leave'}.`;
  const leaveType = change.leave ? (LEAVE_TYPE[change.leave.type] ?? LEAVE_TYPE.sick) : null;

  return (
    <Shell border={colors.line} right={<Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />} tint={colors.inputBg} title={head}>
      <Text style={styles.lead}>{line}</Text>
      {change.leave && leaveType && (
        <Text style={styles.small}>
          Leave now: {leaveType.icon} {change.leave.type_label} · {change.leave.dates_label}
        </Text>
      )}
      <View style={styles.highlight}>
        <Text style={styles.highlightText}>
          {worked ? '💼' : '➡️'} {change.summary}
        </Text>
      </View>
      {change.kind === 'edit' && !!change.data.reason && <Quote text={change.data.reason} />}
      {!!change.note && <Quote text={change.note} />}
      {change.decided_by && change.status !== 'pending' && (
        <Text style={styles.small}>
          {change.status === 'approved' ? 'Approved' : change.status === 'rejected' ? 'Rejected' : 'Taken back'} by <Text style={styles.bold}>{change.decided_by.id === meId ? 'you' : change.decided_by.name}</Text>
          {change.decided_at ? ` · ${decidedAt(change.decided_at)}` : ''}
          {change.decision_note ? ` · “${change.decision_note}”` : ''}
        </Text>
      )}
      {card === 'request' && change.status === 'pending' && canApprove && !mine && <DecideButtons path={`/w/${slug}/leave-changes/${change.id}/decide`} />}
    </Shell>
  );
}

// ---------- late coming / early going ----------

const NOTICE = {
  late: { icon: '⏰', title: 'Late coming', verb: 'will arrive late on', prefix: 'Arriving by', tone: 'amber' as const, border: 'rgba(245,158,11,0.45)', tint: 'rgba(245,158,11,0.12)' },
  early: { icon: '🚪', title: 'Early going', verb: 'will leave early on', prefix: 'Leaving at', tone: 'emerald' as const, border: 'rgba(20,184,166,0.45)', tint: 'rgba(20,184,166,0.12)' },
};

const span = (minutes: number) => {
  const value = Math.abs(minutes);

  return value >= 60 ? `${Math.floor(value / 60)}h ${String(value % 60).padStart(2, '0')}m` : `${value} min`;
};

/** What happened against what was said: arrived 20 min after, left as said, not checked in yet... */
export function Actual({ notice, colors, isDark }: { notice: NoticeItem; colors: ThemeColors; isDark: boolean }) {
  const late = (notice.type ?? 'late') === 'late';
  const diff = notice.actual_diff_minutes ?? 0;

  if (!notice.actual_label) {
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const upcoming = (notice.date ?? '') >= `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

    return <Pill colors={colors} isDark={isDark} text={upcoming ? (late ? '⏳ Not checked in yet' : '⏳ Not checked out yet') : late ? 'No check-in' : 'No check-out'} tone="slate" />;
  }

  const text = late
    ? `✅ Checked in ${notice.actual_label}${diff > 5 ? ` · ${span(diff)} after` : diff < -5 ? ` · ${span(diff)} early` : ' · on time'}`
    : `🏁 Checked out ${notice.actual_label}${diff < -5 ? ` · ${span(diff)} before` : diff > 5 ? ` · stayed ${span(diff)} longer` : ' · as said'}`;
  const bad = late ? diff > 5 : diff < -5;

  return <Pill colors={colors} isDark={isDark} text={text} tone={bad ? 'rose' : 'emerald'} />;
}

export function NoticeCard({ notice, meId }: { notice: NoticeItem; meId: number }) {
  const { colors, isDark, styles } = useCardStyles();

  if (notice.removed) {
    return (
      <View style={styles.removed}>
        <Text style={styles.removedText}>⏰ This heads-up was removed.</Text>
      </View>
    );
  }

  const config = NOTICE[notice.type ?? 'late'];
  const mine = notice.user?.id === meId;
  const told = (notice.informs ?? []).map((person) => (person.id === meId ? 'you' : person.name));

  return (
    <Shell border={config.border} tint={config.tint} title={`${config.icon} ${notice.kind === 'reported' ? `${config.title} reported` : config.title}`}>
      <Text style={styles.lead}>
        <Text style={styles.bold}>{mine ? 'You' : (notice.user?.name ?? 'Someone')}</Text> {config.verb} <Text style={styles.bold}>{notice.date_label}</Text>
      </Text>
      <View style={styles.chips}>
        <Pill colors={colors} isDark={isDark} text={`🕙 ${config.prefix} ${notice.time_label}`} tone={config.tone} />
        <Actual colors={colors} isDark={isDark} notice={notice} />
      </View>
      {!!notice.reason && <Quote text={notice.reason} />}
      {told.length > 0 && <Text style={styles.small}>👥 Told: {told.join(', ')}</Text>}
    </Shell>
  );
}

// ---------- need a task ----------

const TASK_STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Waiting', tone: 'amber' },
  done: { label: 'Handled', tone: 'emerald' },
  found: { label: 'Found work', tone: 'emerald' },
};

export function TaskRequestCard({ ask, meId }: { ask: TaskRequestItem; meId: number }) {
  const { colors, isDark, styles } = useCardStyles();
  const got = ask.kind === 'got';
  const status = TASK_STATUS[ask.status] ?? { label: 'Cancelled', tone: 'slate' as Tone };
  const mine = ask.user?.id === meId;

  return (
    <Shell
      border="rgba(20,184,166,0.45)"
      right={<Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />}
      tint="rgba(20,184,166,0.12)"
      title={got ? '✅ You got a task' : '🙋 Needs a task'}
    >
      {got ? (
        ask.task ? (
          <>
            <Text style={styles.lead}>
              <Text style={styles.bold}>{ask.resolved_by?.name ?? 'Someone'}</Text>
              {ask.resolved_by?.role ? ` (${ask.resolved_by.role.toUpperCase()})` : ''} gave you a task: <Text style={styles.bold}>{ask.task.title}</Text>.
            </Text>
            <Text style={styles.small}>Open Tasks to see the details.</Text>
          </>
        ) : (
          <Text style={styles.lead}>
            <Text style={styles.bold}>{ask.resolved_by?.name ?? 'Someone'}</Text> handled your request.
          </Text>
        )
      ) : (
        <Text style={styles.lead}>
          <Text style={styles.bold}>{mine ? 'You' : (ask.user?.name ?? 'Someone')}</Text> {mine ? 'are' : 'is'} checked in and asked for a task.
        </Text>
      )}
      {!!ask.note && <Quote text={ask.note} />}
      {ask.status === 'found' && ask.found && (
        <Text style={styles.small}>
          🔎 {mine ? 'You' : (ask.user?.name ?? 'Someone')} found work
          {ask.found.from ? ` from ${ask.found.from.id === meId ? 'you' : ask.found.from.name}${ask.found.from.role ? ` (${ask.found.from.role})` : ''}` : ' on their own'}
          {ask.found.note ? ` · “${ask.found.note}”` : ''}
        </Text>
      )}
      {!got && ask.status !== 'open' && ask.status !== 'found' && ask.resolved_by && (
        <Text style={styles.small}>
          {ask.status === 'done' ? 'Handled' : 'Cancelled'} by {ask.resolved_by.id === meId ? 'you' : ask.resolved_by.name}
          {ask.resolved_by.id !== ask.user?.id && ask.resolved_by.role ? ` (${ask.resolved_by.role})` : ''}
          {ask.task ? ` · task: ${ask.task.title}` : ''}
        </Text>
      )}
      {!got && ask.status === 'open' && <Text style={styles.small}>Open My Activity → Team activity → Need a task to give them work.</Text>}
    </Shell>
  );
}

// ---------- time fix ----------

const FIX_ICON: Record<string, string> = { day: '💻', lunch: '🍴', tea: '☕', away: '🙋', out_for_work: '💼' };

export function LogChangeCard({ change, meId, slug, asApprover }: { change: LogChangeItem; meId: number; slug: string; asApprover?: boolean }) {
  const { colors, isDark, styles } = useCardStyles();
  const canApprove = useCanApprove(meId, asApprover);
  const mine = change.user?.id === meId;
  const card = change.card ?? 'request';
  const status = CHANGE_STATUS[change.status] ?? CHANGE_STATUS.pending;
  const head =
    card === 'approved' ? '✅ Time fix approved'
      : card === 'rejected' ? '❌ Time fix not approved'
        : card === 'submitted' ? '📨 Time fix sent for approval'
          : card === 'edited' ? '✏️ Your time was changed'
            : '🕘 Time fix request';
  const what = lower(change.what);
  const line =
    card === 'edited'
      ? `${change.by?.name ?? 'HR'} changed your ${what}.`
      : card === 'request'
        ? `${change.user?.name ?? 'Someone'} asks to fix their time.`
        : `${mine ? 'Your' : change.user?.name ? `${change.user.name}’s` : 'Their'} ${what}.`;

  return (
    <Shell border={colors.line} right={<Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />} tint={colors.inputBg} title={head}>
      <View style={styles.row}>
        {card === 'request' && change.user && <Avatar size={28} user={change.user} />}
        <Text style={[styles.lead, styles.flex]}>{line}</Text>
      </View>
      <Text style={styles.small}>
        {FIX_ICON[change.type ?? 'day'] ?? '🕘'} {change.what}
      </Text>
      <View style={styles.highlight}>
        {change.lines.map((item) => (
          <Text key={item} style={styles.highlightText}>
            ➡️ {item}
          </Text>
        ))}
      </View>
      {!!change.note && <Quote text={change.note} />}
      {change.decided_by && change.status !== 'pending' && card !== 'edited' && (
        <Text style={styles.small}>
          {change.status === 'approved' ? 'Approved' : change.status === 'rejected' ? 'Rejected' : 'Taken back'} by <Text style={styles.bold}>{change.decided_by.id === meId ? 'you' : change.decided_by.name}</Text>
          {change.decided_at ? ` · ${decidedAt(change.decided_at)}` : ''}
          {change.decision_note ? ` · “${change.decision_note}”` : ''}
        </Text>
      )}
      {card === 'request' && change.status === 'pending' && canApprove && !mine && <DecideButtons path={`/w/${slug}/attendance/changes/${change.id}/decide`} />}
    </Shell>
  );
}

// ---------- not checked in ----------

export function CheckinAlertCard({ alert }: { alert: AttnItem }) {
  const { styles } = useCardStyles();
  const missing = alert.kind === 'missing';

  return (
    <Shell
      border="rgba(245,158,11,0.45)"
      right={<Text style={styles.small}>{prettyDay(alert.date)}</Text>}
      tint="rgba(245,158,11,0.12)"
      title={missing ? '⏰ You haven’t checked in' : `⏰ Not checked in yet · ${alert.people.length}`}
    >
      {missing ? (
        <>
          <Text style={styles.lead}>Half the day has gone and you haven’t checked in. You have no leave for today either.</Text>
          <Text style={styles.small}>Check in from My Activity, or apply for leave. If the whole day passes without a check-in, it is marked as leave.</Text>
        </>
      ) : (
        <>
          <Text style={styles.lead}>These people haven’t checked in and have no leave today:</Text>
          <View style={styles.chips}>
            {alert.people.map((person) => (
              <View key={person.id} style={styles.person}>
                <Avatar size={22} user={person} />
                <Text style={styles.personText}>{person.name}</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </Shell>
  );
}

// Leaves a type or two used only by the cards above.
export type { LeaveStatus };

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.cardBg, borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
    head: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 8, justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10 },
    headTitle: { color: colors.text, flex: 1, fontSize: 14, fontWeight: '800' },
    body: { gap: 10, padding: 14 },
    lead: { color: colors.text, fontSize: 15, lineHeight: 21 },
    bold: { fontWeight: '800' },
    small: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    quote: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, padding: 10 },
    quoteText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
    highlight: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, gap: 4, padding: 10 },
    highlightText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    hint: { backgroundColor: 'rgba(245,158,11,0.14)', borderRadius: 10, padding: 10 },
    hintText: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
    row: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    flex: { flex: 1 },
    removed: { alignSelf: 'flex-start', backgroundColor: colors.inputBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    removedText: { color: colors.muted, fontSize: 13, fontStyle: 'italic' },
    person: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 8, paddingVertical: 4 },
    personText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    decide: { gap: 8 },
    buttons: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    go: { backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
    goReject: { backgroundColor: colors.danger },
    goText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
    plain: { borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
    plainText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    plainReject: { borderColor: colors.danger },
    plainRejectText: { color: colors.danger },
    link: { padding: 8 },
    linkText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
    noteInput: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, color: colors.text, fontSize: 14, padding: 10 },
    doneText: { color: colors.textSecondary, fontSize: 13, fontWeight: '800' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600' },
    off: { opacity: 0.55 },
  });
