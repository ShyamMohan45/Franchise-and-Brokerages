import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../../src/theme';
import { Header, Card, Badge, Button, Input, EmptyState, RoleGuard } from '../../../src/components';
import { useAuth } from '../../../src/hooks/useAuth';
import { DealRoomService } from '../../../src/services/dealRoomService';
import { DealRoomMeeting } from '../../../src/types/dealRoom';
import {
  MeetingFilterTab,
  filterMeetings,
  getMeetingTypeLabel,
  sanitizeMeetingHttpsUrl,
  formatMeetingIstDate,
  formatMeetingIstTimeRange,
  formatMeetingIstDateTime,
  formatMeetingDuration,
  toIstDateTimeInput,
  fromIstDateTimeInput,
  getMeetingActionPermissions,
  getActorName,
  buildMeetingHistoryTimeline,
} from '../../../src/utils/meetingLifecycle';

const FILTER_TABS: Array<{ key: MeetingFilterTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function DealRoomMeetingsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [meetings, setMeetings] = useState<DealRoomMeeting[]>([]);
  const [roomUserRole, setRoomUserRole] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<MeetingFilterTab>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Schedule modal
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedTitle, setSchedTitle] = useState('');
  const [schedType, setSchedType] = useState('negotiation');
  const [schedStart, setSchedStart] = useState('');
  const [schedEnd, setSchedEnd] = useState('');
  const [schedUrl, setSchedUrl] = useState('');
  const [schedAgenda, setSchedAgenda] = useState('');

  // Edit modal
  const [editTarget, setEditTarget] = useState<DealRoomMeeting | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAgenda, setEditAgenda] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editLocation, setEditLocation] = useState('');

  // Reschedule modal
  const [rescheduleTarget, setRescheduleTarget] = useState<DealRoomMeeting | null>(null);
  const [rescheduleStart, setRescheduleStart] = useState('');
  const [rescheduleEnd, setRescheduleEnd] = useState('');
  const [rescheduleUrl, setRescheduleUrl] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<DealRoomMeeting | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // History modal
  const [historyTarget, setHistoryTarget] = useState<DealRoomMeeting | null>(null);

  const fetchMeetings = useCallback(
    async (isRefresh = false) => {
      if (!id) return;
      try {
        if (isRefresh) setRefreshing(true);
        else setLoading(true);
        setError(null);
        const [roomData, list] = await Promise.all([
          DealRoomService.getDealRoomById(id),
          DealRoomService.getMeetings(id),
        ]);
        setRoomUserRole(roomData?.userRoleInRoom || user?.role || null);
        setMeetings(list);
      } catch (err: any) {
        setError(err?.message || 'Failed to load Deal Room meetings');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id, user?.role]
  );

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  const viewer = useMemo(
    () => ({
      userId: user?._id || (user as any)?.id || null,
      userRole: roomUserRole || user?.role || null,
    }),
    [user, roomUserRole]
  );

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (editTarget) {
      const latest = meetings.find((m) => m._id === editTarget._id);
      if (latest && latest.meetingVersion !== editTarget.meetingVersion) {
        setEditTarget(latest);
      }
    }
    if (rescheduleTarget) {
      const latest = meetings.find((m) => m._id === rescheduleTarget._id);
      if (latest && latest.meetingVersion !== rescheduleTarget.meetingVersion) {
        setRescheduleTarget(latest);
      }
    }
    if (cancelTarget) {
      const latest = meetings.find((m) => m._id === cancelTarget._id);
      if (latest && latest.meetingVersion !== cancelTarget.meetingVersion) {
        setCancelTarget(latest);
      }
    }
    if (historyTarget) {
      const latest = meetings.find((m) => m._id === historyTarget._id);
      if (latest && latest.meetingVersion !== historyTarget.meetingVersion) {
        setHistoryTarget(latest);
      }
    }
  }, [meetings, editTarget, rescheduleTarget, cancelTarget, historyTarget]);

  const nowDate = useMemo(() => new Date(nowTick), [nowTick]);
  const filteredMeetings = useMemo(
    () => filterMeetings(meetings, activeFilter, nowDate),
    [meetings, activeFilter, nowDate]
  );

  const handleJoinUrl = async (rawUrl?: string) => {
    const safe = sanitizeMeetingHttpsUrl(rawUrl);
    if (!safe) {
      Alert.alert('Invalid Link', 'Only verified https:// meeting links can be opened.');
      return;
    }
    try {
      await Linking.openURL(safe);
    } catch {
      Alert.alert('Unable to Open Link', 'Please open the meeting URL from a browser.');
    }
  };

  const handleScheduleSubmit = async () => {
    if (!id || submitting) return;
    const startIso = fromIstDateTimeInput(schedStart);
    const endIso = fromIstDateTimeInput(schedEnd);
    if (!schedTitle.trim() || !schedAgenda.trim() || !startIso || !endIso) {
      Alert.alert('Validation Error', 'Enter title, agenda, and valid IST times (YYYY-MM-DD HH:mm).');
      return;
    }
    if (schedUrl.trim() && !sanitizeMeetingHttpsUrl(schedUrl.trim())) {
      Alert.alert('Invalid URL', 'Meeting URL must start with https:// or be left empty.');
      return;
    }
    try {
      setSubmitting(true);
      await DealRoomService.scheduleMeeting(id, {
        title: schedTitle.trim(),
        meetingType: schedType,
        scheduledStartTime: startIso,
        scheduledEndTime: endIso,
        meetingUrl: schedUrl.trim() || undefined,
        agenda: schedAgenda.trim(),
      });
      setScheduleOpen(false);
      setSchedTitle('');
      setSchedStart('');
      setSchedEnd('');
      setSchedUrl('');
      setSchedAgenda('');
      await fetchMeetings(true);
      Alert.alert('Scheduled', 'Negotiation meeting scheduled and participants notified.');
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to schedule meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async () => {
    if (!id || !editTarget || submitting) return;
    if (editUrl.trim() && !sanitizeMeetingHttpsUrl(editUrl.trim())) {
      Alert.alert('Invalid URL', 'Meeting URL must start with https:// or be left empty.');
      return;
    }
    try {
      setSubmitting(true);
      await DealRoomService.updateMeeting(id, editTarget._id, {
        expectedVersion: editTarget.meetingVersion || 1,
        title: editTitle.trim(),
        agenda: editAgenda.trim(),
        meetingUrl: editUrl.trim(),
        locationDetails: editLocation.trim(),
      });
      setEditTarget(null);
      await fetchMeetings(true);
      Alert.alert('Updated', 'Meeting details updated.');
    } catch (err: any) {
      if (err?.status === 409) {
        await fetchMeetings(true);
        setEditTarget((prev) =>
          prev ? { ...prev, meetingVersion: (prev.meetingVersion || 1) + 1 } : null
        );
        Alert.alert(
          'Schedule Conflict',
          'Another participant updated this meeting. Latest details were refreshed—please review and submit again.'
        );
      } else {
        Alert.alert('Update Failed', err?.message || 'Unable to update meeting.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRescheduleSubmit = async () => {
    if (!id || !rescheduleTarget || submitting) return;
    const startIso = fromIstDateTimeInput(rescheduleStart);
    const endIso = fromIstDateTimeInput(rescheduleEnd);
    if (!startIso || !endIso || rescheduleReason.trim().length < 3) {
      Alert.alert(
        'Validation Error',
        'Provide valid IST times (YYYY-MM-DD HH:mm) and a reason (min 3 characters).'
      );
      return;
    }
    if (rescheduleUrl.trim() && !sanitizeMeetingHttpsUrl(rescheduleUrl.trim())) {
      Alert.alert('Invalid URL', 'Meeting URL must start with https:// or be left empty.');
      return;
    }
    try {
      setSubmitting(true);
      await DealRoomService.rescheduleMeeting(id, rescheduleTarget._id, {
        expectedVersion: rescheduleTarget.meetingVersion || 1,
        scheduledStartTime: startIso,
        scheduledEndTime: endIso,
        meetingUrl: rescheduleUrl.trim(),
        reason: rescheduleReason.trim(),
      });
      setRescheduleTarget(null);
      await fetchMeetings(true);
      Alert.alert('Rescheduled', 'Meeting rescheduled and participants notified.');
    } catch (err: any) {
      if (err?.status === 409) {
        await fetchMeetings(true);
        setRescheduleTarget((prev) =>
          prev ? { ...prev, meetingVersion: (prev.meetingVersion || 1) + 1 } : null
        );
        Alert.alert(
          'Schedule Conflict',
          'Another participant updated this meeting. Latest details were refreshed—please review before submitting again.'
        );
      } else {
        Alert.alert('Reschedule Failed', err?.message || 'Unable to reschedule meeting.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSubmit = async () => {
    if (!id || !cancelTarget || submitting) return;
    if (cancelReason.trim().length < 3) {
      Alert.alert('Validation Error', 'Cancellation reason must be at least 3 characters.');
      return;
    }
    try {
      setSubmitting(true);
      await DealRoomService.cancelMeeting(id, cancelTarget._id, {
        expectedVersion: cancelTarget.meetingVersion || 1,
        reason: cancelReason.trim(),
      });
      setCancelTarget(null);
      await fetchMeetings(true);
      Alert.alert('Cancelled', 'Meeting cancelled and participants notified.');
    } catch (err: any) {
      if (err?.status === 409) {
        await fetchMeetings(true);
      }
      Alert.alert('Cancellation Failed', err?.message || 'Unable to cancel meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusConfirm = (meet: DealRoomMeeting, status: 'completed' | 'no_show') => {
    if (!id || submitting) return;
    const label = status === 'completed' ? 'Completed' : 'No-Show';
    Alert.alert(`Mark ${label}`, `Confirm marking "${meet.title}" as ${label}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: `Confirm ${label}`,
        onPress: async () => {
          try {
            setSubmitting(true);
            await DealRoomService.updateMeetingStatus(id, meet._id, {
              expectedVersion: meet.meetingVersion || 1,
              status,
            });
            await fetchMeetings(true);
            Alert.alert('Updated', `Meeting marked as ${label}.`);
          } catch (err: any) {
            if (err?.status === 409) await fetchMeetings(true);
            Alert.alert('Update Failed', err?.message || 'Unable to update status.');
          } finally {
            setSubmitting(false);
          }
        },
      },
    ]);
  };

  const renderBadge = (status: string) => {
    switch ((status || '').toLowerCase()) {
      case 'completed':
        return <Badge label="COMPLETED" variant="success" size="sm" />;
      case 'cancelled':
        return <Badge label="CANCELLED" variant="danger" size="sm" />;
      case 'rescheduled':
        return <Badge label="RESCHEDULED" variant="warning" size="sm" />;
      case 'no_show':
        return <Badge label="NO-SHOW" variant="neutral" size="sm" />;
      default:
        return <Badge label="SCHEDULED" variant="primary" size="sm" />;
    }
  };

  return (
    <RoleGuard
      allowedRoles={[
        'investor',
        'business_owner',
        'brand_owner',
        'broker',
        'admin',
        'super_admin',
      ]}
    >
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Negotiation Meetings"
          subtitle="All timings displayed in IST"
          showBack
          onBack={() => router.back()}
          rightAction={
            <Pressable onPress={() => setScheduleOpen(true)} hitSlop={8}>
              <Ionicons name="add-circle" size={26} color={colors.accent.teal} />
            </Pressable>
          }
        />

        {/* Filter Chips */}
        <View style={styles.filterRow}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {FILTER_TABS.map((tab) => {
              const active = activeFilter === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setActiveFilter(tab.key)}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                >
                  <Text style={[styles.filterText, active && styles.filterTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {loading && !refreshing ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.accent.teal} />
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={styles.errorText}>{error}</Text>
            <Button title="Retry" onPress={() => fetchMeetings()} style={{ marginTop: spacing.md }} />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.listContent}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => fetchMeetings(true)} />}
          >
            {filteredMeetings.length === 0 ? (
              <EmptyState
                icon="calendar-outline"
                title="No meetings in this view"
                description="Schedule a negotiation or FDD walkthrough session with deal participants."
                actionLabel="Schedule Meeting"
                onAction={() => setScheduleOpen(true)}
              />
            ) : (
              filteredMeetings.map((meet) => {
                const perms = getMeetingActionPermissions(meet, viewer, nowDate);
                const safeJoin = !perms.isTerminal
                  ? sanitizeMeetingHttpsUrl(meet.meetingUrl)
                  : null;

                return (
                  <Card key={meet._id} style={styles.card} padding="md">
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1, marginRight: spacing.sm }}>
                        <Text style={styles.cardTitle}>{meet.title}</Text>
                        <Text style={styles.cardType}>{getMeetingTypeLabel(meet.meetingType)}</Text>
                      </View>
                      {renderBadge(meet.status)}
                    </View>

                    <Text style={styles.metaText}>
                      📅 {formatMeetingIstDate(meet.scheduledStartTime)}
                    </Text>
                    <Text style={styles.metaText}>
                      🕒 {formatMeetingIstTimeRange(meet.scheduledStartTime, meet.scheduledEndTime)} ({formatMeetingDuration(meet.scheduledStartTime, meet.scheduledEndTime)})
                    </Text>
                    <Text style={styles.metaText}>
                      Organizer: {getActorName(meet.organizer)}
                    </Text>

                    <Text style={styles.agendaText}>{meet.agenda}</Text>

                    {meet.status === 'cancelled' && meet.cancellationReason ? (
                      <Text style={styles.cancelReasonText}>
                        Cancellation Reason: {meet.cancellationReason}
                      </Text>
                    ) : null}

                    {perms.canViewInternalNotes && meet.notes ? (
                      <Text style={styles.notesText}>Staff Notes: {meet.notes}</Text>
                    ) : null}

                    <View style={styles.actionsWrap}>
                      {safeJoin && (
                        <Pressable
                          style={[styles.actionBtn, styles.joinBtn]}
                          onPress={() => handleJoinUrl(safeJoin)}
                        >
                          <Text style={styles.joinBtnText}>Join Meeting</Text>
                        </Pressable>
                      )}
                      {perms.canEditDetails && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => {
                            setEditTarget(meet);
                            setEditTitle(meet.title);
                            setEditAgenda(meet.agenda);
                            setEditUrl(meet.meetingUrl || '');
                            setEditLocation(meet.locationDetails || '');
                          }}
                        >
                          <Text style={styles.actionText}>Edit</Text>
                        </Pressable>
                      )}
                      {perms.canReschedule && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => {
                            setRescheduleTarget(meet);
                            setRescheduleStart(toIstDateTimeInput(meet.scheduledStartTime));
                            setRescheduleEnd(toIstDateTimeInput(meet.scheduledEndTime));
                            setRescheduleUrl(meet.meetingUrl || '');
                            setRescheduleReason('');
                          }}
                        >
                          <Text style={styles.actionText}>Reschedule</Text>
                        </Pressable>
                      )}
                      {perms.canCancel && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => {
                            setCancelTarget(meet);
                            setCancelReason('');
                          }}
                        >
                          <Text style={[styles.actionText, { color: colors.error }]}>Cancel</Text>
                        </Pressable>
                      )}
                      {perms.canMarkCompleted && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => handleStatusConfirm(meet, 'completed')}
                        >
                          <Text style={[styles.actionText, { color: colors.success.DEFAULT }]}>
                            Complete
                          </Text>
                        </Pressable>
                      )}
                      {perms.canMarkNoShow && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => handleStatusConfirm(meet, 'no_show')}
                        >
                          <Text style={styles.actionText}>No-Show</Text>
                        </Pressable>
                      )}
                      {(perms.hasHistory || meet.createdAt) && (
                        <Pressable
                          style={styles.actionBtn}
                          onPress={() => setHistoryTarget(meet)}
                        >
                          <Text style={styles.actionText}>History</Text>
                        </Pressable>
                      )}
                    </View>
                  </Card>
                );
              })
            )}
          </ScrollView>
        )}

        {/* Schedule Modal */}
        <Modal visible={scheduleOpen} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalBox}>
              <Text style={styles.modalTitle}>Schedule Meeting (IST)</Text>
              <Input label="Title" value={schedTitle} onChangeText={setSchedTitle} placeholder="FDD & Territory Review" />
              <Input label="Start (IST: YYYY-MM-DD HH:mm)" value={schedStart} onChangeText={setSchedStart} placeholder="2026-12-28 15:00" />
              <Input label="End (IST: YYYY-MM-DD HH:mm)" value={schedEnd} onChangeText={setSchedEnd} placeholder="2026-12-28 15:45" />
              <Input label="Meeting Link (https://, optional)" value={schedUrl} onChangeText={setSchedUrl} placeholder="https://meet.google.com/..." />
              <Input label="Agenda" value={schedAgenda} onChangeText={setSchedAgenda} multiline placeholder="Discussion topics..." />
              <View style={styles.modalFooter}>
                <Button title="Close" variant="outline" onPress={() => setScheduleOpen(false)} style={{ flex: 1 }} />
                <Button title={submitting ? 'Saving...' : 'Schedule'} onPress={handleScheduleSubmit} disabled={submitting} style={{ flex: 1 }} />
              </View>
            </View>
          </View>
        </Modal>

        {/* Edit Modal */}
        <Modal visible={Boolean(editTarget)} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalBox}>
              <Text style={styles.modalTitle}>Edit Meeting Details</Text>
              <Input label="Title" value={editTitle} onChangeText={setEditTitle} />
              <Input label="Meeting Link (https://, optional)" value={editUrl} onChangeText={setEditUrl} />
              <Input label="Location Details" value={editLocation} onChangeText={setEditLocation} />
              <Input label="Agenda" value={editAgenda} onChangeText={setEditAgenda} multiline />
              <View style={styles.modalFooter}>
                <Button title="Close" variant="outline" onPress={() => setEditTarget(null)} style={{ flex: 1 }} />
                <Button title={submitting ? 'Saving...' : 'Save'} onPress={handleEditSubmit} disabled={submitting} style={{ flex: 1 }} />
              </View>
            </View>
          </View>
        </Modal>

        {/* Reschedule Modal */}
        <Modal visible={Boolean(rescheduleTarget)} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalBox}>
              <Text style={styles.modalTitle}>Reschedule Meeting (IST)</Text>
              <Input label="New Start (IST: YYYY-MM-DD HH:mm)" value={rescheduleStart} onChangeText={setRescheduleStart} />
              <Input label="New End (IST: YYYY-MM-DD HH:mm)" value={rescheduleEnd} onChangeText={setRescheduleEnd} />
              <Input label="Meeting Link (https://, optional)" value={rescheduleUrl} onChangeText={setRescheduleUrl} />
              <Input label="Reason *" value={rescheduleReason} onChangeText={setRescheduleReason} placeholder="Reason for rescheduling" />
              <View style={styles.modalFooter}>
                <Button title="Close" variant="outline" onPress={() => setRescheduleTarget(null)} style={{ flex: 1 }} />
                <Button title={submitting ? 'Updating...' : 'Reschedule'} onPress={handleRescheduleSubmit} disabled={submitting} style={{ flex: 1 }} />
              </View>
            </View>
          </View>
        </Modal>

        {/* Cancel Modal */}
        <Modal visible={Boolean(cancelTarget)} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalBox}>
              <Text style={styles.modalTitle}>Cancel Meeting</Text>
              <Input label="Cancellation Reason *" value={cancelReason} onChangeText={setCancelReason} placeholder="Reason for cancelling..." multiline />
              <View style={styles.modalFooter}>
                <Button title="Keep" variant="outline" onPress={() => setCancelTarget(null)} style={{ flex: 1 }} />
                <Button title={submitting ? 'Cancelling...' : 'Confirm Cancel'} onPress={handleCancelSubmit} disabled={submitting} style={{ flex: 1 }} />
              </View>
            </View>
          </View>
        </Modal>

        {/* History Modal */}
        <Modal visible={Boolean(historyTarget)} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalBox}>
              <Text style={styles.modalTitle}>Meeting History</Text>
              <ScrollView style={{ maxHeight: 340 }}>
                {historyTarget &&
                  buildMeetingHistoryTimeline(
                    historyTarget,
                    getMeetingActionPermissions(historyTarget, viewer).isStaff
                  ).map((ev) => (
                    <View key={ev.id} style={styles.historyItem}>
                      <Text style={styles.historyTitle}>{ev.title}</Text>
                      <Text style={styles.historyTime}>{formatMeetingIstDateTime(ev.timestamp)}</Text>
                      <Text style={styles.historyDesc}>{ev.description}</Text>
                      {ev.newTimeRange && (
                        <Text style={styles.historyTime}>Updated: {ev.newTimeRange}</Text>
                      )}
                    </View>
                  ))}
              </ScrollView>
              <Button title="Close" onPress={() => setHistoryTarget(null)} />
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  filterRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: borderRadius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.xs,
  },
  filterChipActive: { backgroundColor: colors.primary.DEFAULT, borderColor: colors.primary.DEFAULT },
  filterText: { ...typography.captionBold, color: colors.text.secondary },
  filterTextActive: { color: colors.white },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  errorText: { ...typography.body, color: colors.error, textAlign: 'center' },
  listContent: { padding: spacing.md, gap: spacing.md },
  card: { marginBottom: spacing.sm },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 },
  cardTitle: { ...typography.bodyBold, color: colors.text.primary },
  cardType: { ...typography.caption, color: colors.text.muted, marginTop: 2 },
  metaText: { ...typography.caption, color: colors.text.secondary, marginBottom: 3 },
  agendaText: { ...typography.caption, color: colors.text.primary, marginTop: 6, backgroundColor: colors.slate[50], padding: spacing.sm, borderRadius: borderRadius.md },
  cancelReasonText: { ...typography.caption, color: colors.error, marginTop: 6 },
  notesText: { ...typography.caption, color: colors.accent.gold, marginTop: 6 },
  actionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  actionBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  actionText: { ...typography.captionBold, color: colors.text.primary },
  joinBtn: { backgroundColor: colors.primary.DEFAULT, borderColor: colors.primary.DEFAULT },
  joinBtnText: { ...typography.captionBold, color: colors.white },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: spacing.md },
  modalBox: { backgroundColor: colors.surface, borderRadius: borderRadius.xl, padding: spacing.lg, gap: spacing.sm },
  modalTitle: { ...typography.h3, color: colors.text.primary, marginBottom: spacing.xs },
  modalFooter: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  historyItem: { paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  historyTitle: { ...typography.captionBold, color: colors.text.primary },
  historyTime: { ...typography.caption, color: colors.text.muted },
  historyDesc: { ...typography.caption, color: colors.text.secondary, marginTop: 2 },
});
