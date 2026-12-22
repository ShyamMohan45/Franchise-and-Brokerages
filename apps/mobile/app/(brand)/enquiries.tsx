import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Modal,
  TextInput,
  ScrollView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../src/theme';
import { Header, Card, Badge, EmptyState, RoleGuard } from '../../src/components';
import { useEnquiries } from '../../src/hooks/useEnquiries';
import { EnquiryService } from '../../src/services/enquiryService';
import { IntroductionService } from '../../src/services/introductionService';
import { formatCurrencyINR } from '../../src/components/marketplace';
import { FranchiseApplication } from '../../src/types/enquiry';

export default function BrandEnquiriesScreen() {
  const router = useRouter();
  const { enquiries, isLoading, isRefreshing, error, refresh } = useEnquiries('brand');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedApp, setSelectedApp] = useState<FranchiseApplication | null>(null);
  const [rejectModalApp, setRejectModalApp] = useState<FranchiseApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [meetingModalApp, setMeetingModalApp] = useState<FranchiseApplication | null>(null);
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState('');
  const [meetingLink, setMeetingLink] = useState('');

  const getStatusBadgeVariant = (status: string) => {
    switch (status.toUpperCase()) {
      case 'NEW':
      case 'SUBMITTED':
        return 'primary';
      case 'SHORTLISTED':
      case 'QUALIFIED':
      case 'APPROVED_FOR_DEAL':
      case 'CONVERTED':
        return 'success';
      case 'IN_PROGRESS':
      case 'IN_DISCUSSION':
      case 'UNDER_REVIEW':
        return 'warning';
      case 'REJECTED':
      case 'CLOSED':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  const handleShortlist = async (item: FranchiseApplication) => {
    try {
      setBusyId(item._id);
      await EnquiryService.shortlistEnquiry(item._id);
      Alert.alert('Shortlisted', `Enquiry ${item.referenceNumber} has been shortlisted.`);
      await refresh();
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to shortlist enquiry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptAndIntroduce = (item: FranchiseApplication) => {
    Alert.alert(
      'Accept & Request Introduction',
      `Dispatch an authorized introduction invitation for ${item.referenceNumber}? Investor identity remains masked until the investor explicitly consents.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            try {
              setBusyId(item._id);
              await EnquiryService.acceptAndIntroduce(item._id);
              Alert.alert('Introduction Requested', 'Consent recorded and invitation sent to candidate.');
              await refresh();
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to request introduction.');
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const handleConfirmReject = async () => {
    if (!rejectModalApp) return;
    if (rejectReason.trim().length < 5) {
      Alert.alert('Reason Required', 'Please provide a rejection reason (at least 5 characters).');
      return;
    }
    try {
      setBusyId(rejectModalApp._id);
      await EnquiryService.rejectEnquiry(rejectModalApp._id, rejectReason.trim());
      setRejectModalApp(null);
      setRejectReason('');
      await refresh();
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to decline enquiry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmMeeting = async () => {
    if (!meetingModalApp) return;
    try {
      setBusyId(meetingModalApp._id);
      const parsedDate = meetingDate.trim() ? new Date(meetingDate.trim()) : new Date(Date.now() + 86400000);
      if (isNaN(parsedDate.getTime())) {
        Alert.alert('Invalid Date', 'Enter date/time as YYYY-MM-DD HH:mm (or leave blank for tomorrow).');
        setBusyId(null);
        return;
      }
      await EnquiryService.scheduleEnquiryMeeting(meetingModalApp._id, {
        title: meetingTitle.trim() || `Intro Call - ${meetingModalApp.referenceNumber}`,
        scheduledStartTime: parsedDate.toISOString(),
        scheduledEndTime: new Date(parsedDate.getTime() + 60 * 60 * 1000).toISOString(),
        meetingUrl: meetingLink.trim() || undefined,
        agenda: `Introductory discovery session for ${meetingModalApp.referenceNumber}`,
      });
      setMeetingModalApp(null);
      setMeetingTitle('');
      setMeetingDate('');
      setMeetingLink('');
      Alert.alert('Scheduled', 'Introductory meeting scheduled.');
      await refresh();
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to schedule meeting.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenDealRoom = async (introId: string) => {
    try {
      setBusyId(introId);
      const res = await IntroductionService.createDealRoom(introId);
      const roomId = res.dealRoom?._id;
      await refresh();
      if (roomId) {
        router.push(`/(deal-room)/${roomId}` as any);
      }
    } catch (err: any) {
      Alert.alert('Deal Room Gate', err.message || 'Unable to open Deal Room.');
    } finally {
      setBusyId(null);
    }
  };

  const renderEnquiryCard = ({ item }: { item: FranchiseApplication }) => {
    const investorName =
      typeof item.investorUser === 'object'
        ? item.investorUser?.isMasked
          ? item.investorUser.anonymizedId || 'Confidential Candidate (Masked)'
          : item.investorUser?.fullName || 'Qualified Investor'
        : 'Qualified Investor';

    const intro = item.introductionSummary;
    const room = item.dealRoomSummary;
    const isBusy = busyId === item._id || (intro?._id ? busyId === intro._id : false);
    const isTerminal = item.status === 'rejected' || item.status === 'withdrawn';
    const canShortlist = !isTerminal && !['shortlisted', 'approved_for_deal'].includes(item.status);
    const canAcceptIntro = !isTerminal && (!intro || ['REJECTED', 'CANCELLED'].includes(intro.status));

    return (
      <Card style={styles.card} padding="md">
        <View style={styles.cardHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.investorName}>{investorName}</Text>
            <Text style={styles.brandTitle}>
              For: {item.brandName || (typeof item.franchise === 'object' ? item.franchise?.brandName : 'Franchise')}
            </Text>
            <Text style={styles.refNumber}>{item.referenceNumber}</Text>
          </View>
          <Badge
            label={(item.unifiedStatus || item.status.replace('_', ' ')).toUpperCase()}
            variant={getStatusBadgeVariant(item.status)}
            size="sm"
          />
        </View>

        <View style={styles.detailsBox}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Target City:</Text>
            <Text style={styles.detailValue}>
              {item.proposedLocationCity}
              {item.proposedLocationState ? `, ${item.proposedLocationState}` : ''}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Units Interested:</Text>
            <Text style={styles.detailValue}>{item.unitsInterested} unit(s)</Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Declared Budget:</Text>
            <Text style={styles.detailHighlight}>
              {formatCurrencyINR(item.investmentBudget)}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Assigned Broker:</Text>
            <Text style={styles.detailValue}>
              {item.assignedBroker?.fullName || 'Unassigned (Pending Admin)'}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Received Date:</Text>
            <Text style={styles.detailValue}>
              {new Date(item.createdAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </Text>
          </View>
        </View>

        {item.rejectionReason ? (
          <View style={[styles.messageBox, { backgroundColor: '#FEF2F2' }]}>
            <Text style={[styles.messageLabel, { color: '#991B1B' }]}>Rejection Reason:</Text>
            <Text style={[styles.messageText, { color: '#991B1B' }]}>{item.rejectionReason}</Text>
          </View>
        ) : null}

        {item.additionalMessage ? (
          <View style={styles.messageBox}>
            <Text style={styles.messageLabel}>Investor Note:</Text>
            <Text style={styles.messageText}>{item.additionalMessage}</Text>
          </View>
        ) : null}

        <View style={styles.actionsWrap}>
          <TouchableOpacity
            style={[styles.actionBtn, styles.actionNeutral]}
            onPress={() => setSelectedApp(item)}
            disabled={isBusy}
          >
            <Text style={styles.actionNeutralText}>View Details</Text>
          </TouchableOpacity>

          {canShortlist && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionAmber]}
              onPress={() => handleShortlist(item)}
              disabled={isBusy}
            >
              <Text style={styles.actionAmberText}>Shortlist</Text>
            </TouchableOpacity>
          )}

          {canAcceptIntro && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionPrimary]}
              onPress={() => handleAcceptAndIntroduce(item)}
              disabled={isBusy}
            >
              <Text style={styles.actionPrimaryText}>Accept & Intro</Text>
            </TouchableOpacity>
          )}

          {!isTerminal && !item.isMutuallyConsented && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionDanger]}
              onPress={() => {
                setRejectReason('');
                setRejectModalApp(item);
              }}
              disabled={isBusy}
            >
              <Text style={styles.actionDangerText}>Reject</Text>
            </TouchableOpacity>
          )}

          {!isTerminal && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionIndigo]}
              onPress={() => {
                setMeetingTitle(`Intro Call - ${item.referenceNumber}`);
                setMeetingDate('');
                setMeetingLink('');
                setMeetingModalApp(item);
              }}
              disabled={isBusy}
            >
              <Text style={styles.actionIndigoText}>Meeting</Text>
            </TouchableOpacity>
          )}

          {item.dealRoomEligible && !room?._id && intro?._id && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionPrimary]}
              onPress={() => handleOpenDealRoom(intro._id)}
              disabled={isBusy}
            >
              <Text style={styles.actionPrimaryText}>Open Deal Room</Text>
            </TouchableOpacity>
          )}

          {room?._id && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionIndigo]}
              onPress={() => router.push(`/(deal-room)/${room._id}` as any)}
            >
              <Text style={styles.actionIndigoText}>Enter Deal Room</Text>
            </TouchableOpacity>
          )}
        </View>
      </Card>
    );
  };

  return (
    <RoleGuard allowedRoles={['business_owner', 'brand_owner', 'admin', 'super_admin']}>
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Received Inquiries"
          subtitle="Investor Pipeline"
          showBack
          onBack={() => router.back()}
        />

        {isLoading && !isRefreshing ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
            <Text style={styles.loadingText}>Loading received inquiries...</Text>
          </View>
        ) : (
          <FlatList
            data={enquiries}
            keyExtractor={(item) => item._id}
            renderItem={renderEnquiryCard}
            ListEmptyComponent={
              <EmptyState
                title="No Inquiries Yet"
                description={
                  error ||
                  'Your brand has not received any investor inquiries yet. Ensure your franchise opportunities are published to the marketplace.'
                }
                actionLabel="View Franchise Listings"
                onAction={() => router.replace('/(brand)/listings')}
                icon="mail-unread"
              />
            }
            contentContainerStyle={styles.listContent}
            refreshing={isRefreshing}
            onRefresh={refresh}
            showsVerticalScrollIndicator={false}
          />
        )}

        {/* View Enquiry Details Modal */}
        <Modal visible={Boolean(selectedApp)} transparent animationType="slide" onRequestClose={() => setSelectedApp(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Enquiry {selectedApp?.referenceNumber}</Text>
                <TouchableOpacity onPress={() => setSelectedApp(null)}>
                  <Ionicons name="close" size={22} color={colors.slate[500]} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 380 }}>
                <Text style={styles.detailLabel}>Unified Stage</Text>
                <Text style={[styles.detailValue, { marginBottom: spacing.sm }]}>
                  {selectedApp?.unifiedStatus || selectedApp?.status}
                </Text>
                <Text style={styles.detailLabel}>Assigned Broker</Text>
                <Text style={[styles.detailValue, { marginBottom: spacing.sm }]}>
                  {selectedApp?.assignedBroker?.fullName || 'Unassigned (Pending Admin)'}
                </Text>
                {selectedApp?.businessBackgroundSummary ? (
                  <>
                    <Text style={styles.detailLabel}>Operating Background</Text>
                    <Text style={[styles.detailValue, { marginBottom: spacing.sm }]}>
                      {selectedApp.businessBackgroundSummary}
                    </Text>
                  </>
                ) : null}
                <Text style={styles.detailLabel}>Progress History</Text>
                {(selectedApp?.statusHistory || []).map((h, i) => (
                  <Text key={i} style={[styles.messageText, { marginTop: 4 }]}>
                    • {h.status}: {h.note || 'Updated'}
                  </Text>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* Reject Reason Modal */}
        <Modal visible={Boolean(rejectModalApp)} transparent animationType="fade" onRequestClose={() => setRejectModalApp(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Decline Enquiry {rejectModalApp?.referenceNumber}</Text>
              <Text style={[styles.detailLabel, { marginTop: 4, marginBottom: spacing.sm }]}>
                Provide a mandatory reason for declining this enquiry (min 5 chars):
              </Text>
              <TextInput
                value={rejectReason}
                onChangeText={setRejectReason}
                placeholder="Reason for rejection..."
                multiline
                style={styles.textInput}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity style={[styles.actionBtn, styles.actionNeutral]} onPress={() => setRejectModalApp(null)}>
                  <Text style={styles.actionNeutralText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.actionBtn, styles.actionDanger]} onPress={handleConfirmReject}>
                  <Text style={styles.actionDangerText}>Confirm Reject</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Schedule Meeting Modal */}
        <Modal visible={Boolean(meetingModalApp)} transparent animationType="fade" onRequestClose={() => setMeetingModalApp(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Schedule Meeting</Text>
              <TextInput
                value={meetingTitle}
                onChangeText={setMeetingTitle}
                placeholder="Meeting Title"
                style={[styles.textInput, { marginTop: spacing.sm }]}
              />
              <TextInput
                value={meetingDate}
                onChangeText={setMeetingDate}
                placeholder="Date/Time (YYYY-MM-DD HH:mm) or leave blank for +24h"
                style={[styles.textInput, { marginTop: spacing.xs }]}
              />
              <TextInput
                value={meetingLink}
                onChangeText={setMeetingLink}
                placeholder="Video Link (optional)"
                style={[styles.textInput, { marginTop: spacing.xs }]}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity style={[styles.actionBtn, styles.actionNeutral]} onPress={() => setMeetingModalApp(null)}>
                  <Text style={styles.actionNeutralText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.actionBtn, styles.actionPrimary]} onPress={handleConfirmMeeting}>
                  <Text style={styles.actionPrimaryText}>Schedule</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  loadingText: {
    ...typography.body,
    color: colors.slate[500],
    marginTop: spacing.md,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing['3xl'],
  },
  card: {
    marginBottom: spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
    paddingBottom: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.slate[100],
  },
  investorName: {
    ...typography.bodyBold,
    color: colors.navy[900],
  },
  brandTitle: {
    ...typography.caption,
    color: colors.primary.DEFAULT,
    fontWeight: '600',
    marginTop: 1,
  },
  refNumber: {
    ...typography.caption,
    fontSize: 11,
    color: colors.slate[400],
    marginTop: 1,
  },
  detailsBox: {
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  detailLabel: {
    ...typography.caption,
    color: colors.slate[500],
  },
  detailValue: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.navy[900],
  },
  detailHighlight: {
    ...typography.captionBold,
    color: colors.primary.DEFAULT,
  },
  messageBox: {
    marginTop: spacing.xs,
    padding: spacing.xs + 2,
    backgroundColor: colors.slate[50],
    borderRadius: borderRadius.sm,
  },
  messageLabel: {
    ...typography.caption,
    fontSize: 10,
    fontWeight: '700',
    color: colors.slate[500],
    textTransform: 'uppercase',
  },
  messageText: {
    ...typography.caption,
    color: colors.slate[700],
    marginTop: 2,
  },
  actionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.slate[100],
  },
  actionBtn: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
  },
  actionNeutral: {
    backgroundColor: colors.slate[100],
    borderColor: colors.slate[200],
  },
  actionNeutralText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.slate[700],
  },
  actionAmber: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  actionAmberText: {
    ...typography.caption,
    fontWeight: '700',
    color: '#92400E',
  },
  actionPrimary: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  actionPrimaryText: {
    ...typography.caption,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  actionDanger: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  actionDangerText: {
    ...typography.caption,
    fontWeight: '700',
    color: '#B91C1C',
  },
  actionIndigo: {
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
  },
  actionIndigoText: {
    ...typography.caption,
    fontWeight: '700',
    color: '#3730A3',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  modalTitle: {
    ...typography.bodyBold,
    fontSize: 17,
    color: colors.navy[900],
  },
  textInput: {
    borderWidth: 1,
    borderColor: colors.slate[200],
    borderRadius: borderRadius.sm,
    padding: spacing.sm,
    fontSize: 13,
    color: colors.navy[900],
    minHeight: 42,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
});
