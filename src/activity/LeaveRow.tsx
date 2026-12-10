import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { confirmAlert } from '../confirm';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { LeaveChangeItem, LeaveItem } from './cardTypes';
import { daysLabel, duration, typeOf } from './leaveConfig';
import { DecideButtons, Pill, Tone, toneStyle } from './PingTeamCards';
import { isoDay } from './time';

const STATUS: Record<LeaveItem['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'amber' },
  approved: { label: 'Approved', tone: 'emerald' },
  rejected: { label: 'Rejected', tone: 'rose' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
};

const CHANGE_STATUS: Record<LeaveItem['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for HR', tone: 'amber' },
  approved: { label: 'Approved', tone: 'emerald' },
  rejected: { label: 'Rejected', tone: 'rose' },
  cancelled: { label: 'Taken back', tone: 'slate' },
};

/** One edit / "I worked" line inside a leave row: what, how it stands, and Take back while it waits. */
function ChangeLine({ change, slug, meId, canDecide, onChanged }: { change: LeaveChangeItem; slug: string; meId: number; canDecide: boolean; onChanged: () => void }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = change.status === 'pending';
  const mine = change.user?.id === meId;
  const status = CHANGE_STATUS[change.status];

  const takeBack = async () => {
    if (busy) return;

    setBusy(true);
    setError(null);

    try {
      await api(`/w/${slug}/leave-changes/${change.id}/cancel`, 'POST', {});
      onChanged();
    } catch {
      setError('Could not take it back. Try again.');
      setBusy(false);
    }
  };

  return (
    <View style={[styles.change, pending && styles.changeWaiting]}>
      <Text style={styles.changeTitle}>
        {change.kind === 'worked' ? '💼 Worked on leave' : '✏️ Change'}: <Text style={styles.changeSummary}>{change.summary}</Text>
      </Text>
      <Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />
      {change.kind === 'edit' && !!change.data.reason && <Text style={styles.meta}>Reason: “{change.data.reason}”</Text>}
      {!!change.note && <Text style={styles.meta}>“{change.note}”</Text>}
      {change.decided_by && !pending && (
        <Text style={styles.meta}>
          {change.status === 'approved' ? 'Approved' : 'Rejected'} by {change.decided_by.id === meId ? 'you' : change.decided_by.name}
          {change.decision_note ? ` · “${change.decision_note}”` : ''}
        </Text>
      )}
      {pending && canDecide && !mine && <DecideButtons onDecided={onChanged} path={`/w/${slug}/leave-changes/${change.id}/decide`} />}
      {pending && mine && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={takeBack} style={[styles.small, busy && styles.off]}>
          <Text style={styles.smallText}>{busy ? 'Taking back…' : 'Take back'}</Text>
        </Pressable>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

/**
 * One leave in "My requests": type, status, dates, reason, who was told, how it was decided, the edits and work added to it, and the
 * actions that apply (Edit or Request change, I worked on this leave, Cancel request) with the same conditions as the web app.
 */
export default function LeaveRow({
  leave,
  meId,
  slug,
  first,
  showPerson = false,
  onChanged,
  onEdit,
  onWorked,
}: {
  leave: LeaveItem;
  meId: number;
  slug: string;
  first: boolean;
  /** Team activity (HR, admins, owner): says whose leave it is, and offers Approve / Reject and Edit for other people's. */
  showPerson?: boolean;
  onChanged: () => void;
  onEdit: (leave: LeaveItem) => void;
  /** Only where "I worked on this leave" exists (My requests). */
  onWorked?: (leave: LeaveItem) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const type = typeOf(leave.type);
  const tint = toneStyle(type.tone, colors, isDark);
  const status = STATUS[leave.status];
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const today = isoDay(new Date());
  const mine = leave.user?.id === meId;
  const changes = leave.changes ?? [];
  const editWaiting = changes.some((change) => change.kind === 'edit' && change.status === 'pending');
  const canCancel = mine && !leave.auto && (leave.status === 'pending' || (leave.status === 'approved' && leave.start_date > today));
  const canEdit = (mine && (leave.status === 'pending' || (leave.status === 'approved' && !editWaiting))) || (showPerson && !mine && (leave.status === 'pending' || leave.status === 'approved'));
  const canAddWork = mine && Boolean(onWorked) && leave.status === 'approved' && leave.start_date <= today;
  // The ones waiting always; the decided ones, the last three.
  const shownChanges = [...changes.filter((change) => change.status === 'pending'), ...changes.filter((change) => change.status === 'approved' || change.status === 'rejected').slice(0, 3)];

  const cancel = () =>
    confirmAlert(
      'Cancel this leave request?',
      `${type.label} · ${leave.dates_label}. ${leave.status === 'approved' ? 'It was already approved; HR and the people you told are told it’s off.' : 'The request is withdrawn before anyone decides.'}`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            setCancelError(null);

            try {
              await api(`/w/${slug}/leaves/${leave.id}/cancel`, 'POST', {});
              onChanged();
            } catch (e) {
              const failure = e as ApiError;

              setCancelError(failure.errors?.leave?.[0] ?? failure.message ?? 'Could not cancel. Try again.');
              setBusy(false);
            }
          },
        },
      ],
    );

  return (
    <View style={[styles.row, !first && styles.rowLine]}>
      <View style={styles.top}>
        {showPerson && leave.user ? (
          <Avatar size={42} user={leave.user} />
        ) : (
          <View style={[styles.icon, { backgroundColor: tint.bg }]}>
            <Text style={styles.iconText}>{type.icon}</Text>
          </View>
        )}
        <View style={styles.body}>
          {showPerson && (
            <Text numberOfLines={1} style={styles.person}>
              {leave.user?.id === meId ? 'You' : leave.user?.name}
            </Text>
          )}
          <View style={styles.pills}>
            <Pill colors={colors} isDark={isDark} text={type.label} tone={type.tone} />
            <Pill colors={colors} isDark={isDark} text={status.label} tone={status.tone} />
            {leave.auto && <Pill colors={colors} isDark={isDark} text="🤖 No check-in that day" tone="red" />}
            {leave.worked_minutes > 0 && <Pill colors={colors} isDark={isDark} text={`💼 Worked ${duration(leave.worked_minutes)}`} tone="emerald" />}
          </View>
          <Text style={styles.dates}>
            📅 {leave.dates_label} <Text style={styles.days}>· {daysLabel(leave.days)}</Text>
          </Text>
          {!!leave.availability && (
            <View style={styles.pills}>
              <Pill colors={colors} isDark={isDark} text={`🕐 ${leave.availability}`} tone="sky" />
            </View>
          )}
          {!!leave.reason && <Text style={styles.reason}>{leave.reason}</Text>}
          {leave.informs.length > 0 && <Text style={styles.meta}>👥 Informed: {leave.informs.map((person) => person.name).join(', ')}</Text>}
          {leave.decided_by && (leave.status === 'approved' || leave.status === 'rejected') && (
            <Text style={styles.meta}>
              {leave.status === 'approved' ? 'Approved' : 'Rejected'} by {leave.decided_by.id === meId ? 'you' : leave.decided_by.name}
              {leave.decision_note ? ` · “${leave.decision_note}”` : ''}
            </Text>
          )}
        </View>
      </View>

      {shownChanges.map((change) => (
        <ChangeLine key={change.id} canDecide={showPerson} change={change} meId={meId} onChanged={onChanged} slug={slug} />
      ))}

      {showPerson && leave.status === 'pending' && !mine && <DecideButtons confirm onDecided={onChanged} path={`/w/${slug}/leaves/${leave.id}/decide`} />}

      {(canEdit || canAddWork || canCancel) && (
        <View style={styles.actions}>
          {canEdit && (
            <Pressable accessibilityRole="button" onPress={() => onEdit(leave)} style={styles.action}>
              <Text style={styles.actionText}>✏️ {leave.status === 'pending' ? 'Edit' : 'Request change'}</Text>
            </Pressable>
          )}
          {canAddWork && (
            <Pressable accessibilityRole="button" onPress={() => onWorked?.(leave)} style={[styles.action, { backgroundColor: toneStyle('emerald', colors, isDark).bg }]}>
              <Text style={[styles.actionText, { color: toneStyle('emerald', colors, isDark).fg }]}>💼 I worked on this leave</Text>
            </Pressable>
          )}
          {canCancel && (
            <Pressable accessibilityRole="button" disabled={busy} onPress={cancel} style={[styles.action, busy && styles.off]}>
              <Text style={styles.actionText}>{busy ? 'Cancelling…' : 'Cancel request'}</Text>
            </Pressable>
          )}
        </View>
      )}
      {cancelError && (
        <Text accessibilityRole="alert" style={styles.error}>
          {cancelError}
        </Text>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { gap: 10, paddingVertical: 12 },
    rowLine: { borderTopColor: colors.line, borderTopWidth: 1 },
    top: { flexDirection: 'row', gap: 12 },
    icon: { alignItems: 'center', borderRadius: 12, height: 42, justifyContent: 'center', width: 42 },
    iconText: { fontSize: 20 },
    body: { flex: 1, gap: 6, minWidth: 0 },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    person: { color: colors.text, fontSize: 15, fontWeight: '800' },
    dates: { color: colors.text, fontSize: 14, fontWeight: '700' },
    days: { color: colors.muted, fontWeight: '400' },
    reason: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
    meta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
    change: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, gap: 6, padding: 10 },
    changeWaiting: { borderColor: 'rgba(245,158,11,0.5)' },
    changeTitle: { color: colors.text, fontSize: 13, fontWeight: '800' },
    changeSummary: { fontWeight: '600' },
    small: { alignSelf: 'flex-start', borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
    smallText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    action: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
    actionText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600' },
    off: { opacity: 0.5 },
  });
