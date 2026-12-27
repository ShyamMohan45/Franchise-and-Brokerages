import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Pressable,
  TextInput,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../../src/theme';
import { Header, Card, Badge, Button, RoleGuard, AgreementSignCard, UploadDocumentModal } from '../../../src/components';
import { DealRoomService } from '../../../src/services/dealRoomService';
import { useAuth } from '../../../src/hooks/useAuth';
import { DealDocument, DealRoom } from '../../../src/types/dealRoom';

export default function DealRoomAgreementsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();

  const [room, setRoom] = useState<DealRoom | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpRequesting, setOtpRequesting] = useState(false);
  const [otpCooldownSec, setOtpCooldownSec] = useState(0);
  const [otpExpirySec, setOtpExpirySec] = useState(0);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpSuccess, setOtpSuccess] = useState<string | null>(null);
  const [executedDocs, setExecutedDocs] = useState<DealDocument[]>([]);
  const [selectedExecDocId, setSelectedExecDocId] = useState('');
  const [execNotes, setExecNotes] = useState('');
  const [execReviewNotes, setExecReviewNotes] = useState('');
  const [execBusy, setExecBusy] = useState(false);
  const [execUploadOpen, setExecUploadOpen] = useState(false);
  const [finModalMode, setFinModalMode] = useState<null | 'propose' | 'remediate'>(null);
  const [finDealValue, setFinDealValue] = useState('');
  const [finFranchiseFee, setFinFranchiseFee] = useState('');
  const [finBasis, setFinBasis] = useState<'deal_value' | 'franchise_fee' | 'fixed'>('deal_value');
  const [finNotes, setFinNotes] = useState('');
  const [finConfirm, setFinConfirm] = useState(false);
  const [finAckExisting, setFinAckExisting] = useState(false);
  const [finBusy, setFinBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchRoom = useCallback(
    async (isRefresh = false) => {
      if (!id) return;
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const [data, docs] = await Promise.all([
          DealRoomService.getDealRoomById(id),
          DealRoomService.getDealRoomDocuments(id).catch(() => [] as DealDocument[]),
        ]);
        setRoom(data);
        setExecutedDocs(docs.filter((d) => d.category === 'EXECUTED_AGREEMENT'));
      } catch (err: any) {
        setError(err?.message || 'Failed to load agreement details');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id]
  );

  useEffect(() => {
    fetchRoom();
  }, [fetchRoom]);

  useEffect(() => {
    const ch = room?.signatureRequest?.activeOtpChallenge;
    if (!ch) {
      setOtpCooldownSec(0);
      setOtpExpirySec(0);
      return;
    }
    const tick = () => {
      const now = Date.now();
      setOtpExpirySec(Math.max(0, Math.ceil((new Date(ch.expiresAt).getTime() - now) / 1000)));
      setOtpCooldownSec(Math.max(0, Math.ceil((new Date(ch.resendAvailableAt).getTime() - now) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room?.signatureRequest?.activeOtpChallenge?.challengeId, room?.signatureRequest?.activeOtpChallenge?.expiresAt, room?.signatureRequest?.activeOtpChallenge?.resendAvailableAt]);

  const handleRequestOtp = async () => {
    const sigReq = room?.signatureRequest;
    if (!id || !sigReq?.agreementDocumentId || !sigReq?.agreementDocumentHash || otpRequesting || otpCooldownSec > 0) {
      return;
    }
    try {
      setOtpRequesting(true);
      setOtpError(null);
      setOtpSuccess(null);
      const res = await DealRoomService.requestAgreementOtp(id, {
        agreementVersion: sigReq.agreementVersion || 1,
        agreementDocumentId: sigReq.agreementDocumentId,
        agreementDocumentVersion: sigReq.agreementDocumentVersion || 1,
        agreementDocumentHash: sigReq.agreementDocumentHash,
      });
      setOtpSuccess(`6-digit verification code sent to ${res.maskedEmail}.`);
      await fetchRoom(true);
    } catch (err: any) {
      setOtpError(err?.message || 'Unable to send verification code.');
    } finally {
      setOtpRequesting(false);
    }
  };

  const handleDeclineAgreement = () => {
    if (!id) return;
    Alert.alert(
      'Decline Agreement Draft',
      'Declining voids active OTPs and notifies counterparties so a revised draft can be uploaded.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Decline',
          style: 'destructive',
          onPress: async () => {
            try {
              setIsUpdatingStatus(true);
              const updated = await DealRoomService.declineAgreement(
                id,
                'Agreement terms declined by signatory; revision requested.'
              );
              setRoom(updated);
              setOtpCode('');
              Alert.alert('Agreement Declined', 'Your decline has been recorded.');
            } catch (err: any) {
              Alert.alert('Decline Failed', err?.message || 'Unable to decline agreement.');
            } finally {
              setIsUpdatingStatus(false);
            }
          },
        },
      ]
    );
  };

  const handleAdminCancelAgreement = () => {
    if (!id) return;
    Alert.alert(
      'Cancel Agreement Workflow',
      'Administrative cancellation voids pending confirmations and invalidates all active OTPs.',
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Cancel Workflow',
          style: 'destructive',
          onPress: async () => {
            try {
              setIsUpdatingStatus(true);
              const updated = await DealRoomService.cancelAgreement(
                id,
                'Agreement confirmation workflow cancelled by Administrator.'
              );
              setRoom(updated);
              setOtpCode('');
              Alert.alert('Cancelled', 'Agreement workflow has been cancelled.');
            } catch (err: any) {
              Alert.alert('Cancellation Failed', err?.message || 'Unable to cancel agreement workflow.');
            } finally {
              setIsUpdatingStatus(false);
            }
          },
        },
      ]
    );
  };

  const handleReviewAgreement = async () => {
    const docId = room?.signatureRequest?.agreementDocumentId;
    if (!id || !docId) return;
    try {
      setIsReviewing(true);
      await DealRoomService.downloadDocument(
        id,
        docId,
        `${room?.signatureRequest?.documentTitle || 'agreement-draft'}.pdf`
      );
      await fetchRoom(true);
    } catch (err: any) {
      Alert.alert(
        'Review Failed',
        err?.message || 'Unable to download the agreement document for review.'
      );
    } finally {
      setIsReviewing(false);
    }
  };

  const handleAdminStatusDecision = (nextStatus: 'APPROVED' | 'REJECTED') => {
    const docId = room?.signatureRequest?.agreementDocumentId;
    if (!id || !docId) return;
    Alert.alert(
      nextStatus === 'APPROVED' ? 'Approve Agreement Draft' : 'Reject Agreement Draft',
      nextStatus === 'APPROVED'
        ? 'Confirm that you have reviewed the current agreement draft PDF. Approval enables participant review and commercial confirmation only.'
        : 'Reject this agreement draft and request revisions from the franchisor or broker.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: nextStatus === 'APPROVED' ? 'Approve' : 'Reject',
          style: nextStatus === 'REJECTED' ? 'destructive' : 'default',
          onPress: async () => {
            try {
              setIsUpdatingStatus(true);
              await DealRoomService.updateDocumentStatus(
                id,
                docId,
                nextStatus,
                nextStatus === 'REJECTED'
                  ? 'Agreement draft rejected by administrator; please upload a corrected PDF.'
                  : undefined,
                room?.signatureRequest?.agreementDocumentVersion,
                room?.signatureRequest?.agreementDocumentHash,
                nextStatus === 'APPROVED' ? true : undefined
              );
              await fetchRoom(true);
              Alert.alert(
                'Status Updated',
                nextStatus === 'APPROVED'
                  ? 'Agreement draft approved for participant review.'
                  : 'Agreement draft rejected; revision requested.'
              );
            } catch (err: any) {
              Alert.alert('Update Failed', err?.message || 'Unable to update agreement status');
            } finally {
              setIsUpdatingStatus(false);
            }
          },
        },
      ]
    );
  };

  const handleConfirmSign = () => {
    if (!consentChecked) {
      Alert.alert(
        'Acknowledgment Required',
        'Please review the agreement PDF and check the explicit commercial acknowledgment box before confirming.'
      );
      return;
    }
    const cleanOtp = otpCode.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      Alert.alert(
        'Verification Code Required',
        'Please request and enter the 6-digit email verification code before confirming.'
      );
      return;
    }

    Alert.alert(
      'Commercial Agreement Acknowledgment',
      'By proceeding, you record an internal commercial acknowledgment for this agreement version. This does not replace certified statutory e-signature or stamping.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Verify OTP & Confirm',
          onPress: async () => {
            if (!id) return;
            try {
              setIsSigning(true);
              const updated = await DealRoomService.signAgreement(id, {
                agreementVersion: room?.signatureRequest?.agreementVersion,
                agreementDocumentId: room?.signatureRequest?.agreementDocumentId,
                agreementDocumentVersion: room?.signatureRequest?.agreementDocumentVersion,
                agreementDocumentHash: room?.signatureRequest?.agreementDocumentHash,
                consentAccepted: true,
                otpCode: cleanOtp,
              });
              setRoom(updated);
              setConsentChecked(false);
              setOtpCode('');
              setOtpSuccess(null);
              Alert.alert(
                'Confirmation Recorded',
                'Your internal commercial agreement confirmation has been logged.'
              );
            } catch (err: any) {
              const status = err?.status || err?.response?.status;
              if (status === 409) {
                setConsentChecked(false);
                setOtpCode('');
                await fetchRoom(true);
              }
              Alert.alert('Confirmation Failed', err?.message || 'Could not confirm agreement');
            } finally {
              setIsSigning(false);
            }
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header title="Agreements & Signing" showBack onBack={() => router.back()} />
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.accent.gold} />
          <Text style={styles.loadingText}>Loading agreement details...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !room) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header title="Agreements & Signing" showBack onBack={() => router.back()} />
        <View style={styles.centerContainer}>
          <Ionicons name="alert-circle-outline" size={48} color={colors.error} />
          <Text style={styles.errorTitle}>Record Not Found</Text>
          <Text style={styles.errorSubtitle}>{error || 'Agreement data is unavailable.'}</Text>
        </View>
      </SafeAreaView>
    );
  }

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
          title="Agreements & Signing"
          subtitle={room.roomName || 'Contract Execution'}
          showBack
          onBack={() => router.back()}
        />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchRoom(true)}
              tintColor={colors.accent.gold}
              colors={[colors.accent.gold]}
            />
          }
        >
          {/* Main Agreement Sign Card */}
          {room.signatureRequest ? (
            <AgreementSignCard
              signatureRequest={room.signatureRequest}
              roomStage={room.stage}
              finalExecutionStatus={room.finalExecution?.status}
              currentUserId={user?.id || user?._id || ''}
              userRole={user?.role}
              onSign={handleConfirmSign}
              onReviewAgreement={handleReviewAgreement}
              onAdminApprove={() => handleAdminStatusDecision('APPROVED')}
              onAdminReject={() => handleAdminStatusDecision('REJECTED')}
              consentChecked={consentChecked}
              onToggleConsent={setConsentChecked}
              otpCode={otpCode}
              onChangeOtpCode={setOtpCode}
              onRequestOtp={handleRequestOtp}
              onDecline={handleDeclineAgreement}
              onAdminCancel={handleAdminCancelAgreement}
              otpRequesting={otpRequesting}
              otpCooldownSec={otpCooldownSec}
              otpExpirySec={otpExpirySec}
              otpError={otpError}
              otpSuccess={otpSuccess}
              isSigning={isSigning}
              isReviewing={isReviewing}
              isUpdatingStatus={isUpdatingStatus}
            />
          ) : (
            <Card style={styles.emptyCard} padding="lg">
              <Ionicons name="document-text-outline" size={36} color={colors.text.muted} />
              <Text style={styles.emptyTitle}>Agreement Drafting in Progress</Text>
              <Text style={styles.emptyDesc}>
                The master agreement is currently being drafted by the brokerage legal counsel. Once
                finalized, it will be dispatched for e-signature.
              </Text>
            </Card>
          )}

          {/* Negotiated Financial Terms */}
          {(() => {
            const ft = room.financialTerms;
            const ftStatus = ft?.status || 'not_set';
            const roleLower = String(user?.role || '').toLowerCase();
            const isRoomFinalized = room.stage === 'deal_finalized';
            const canPropose =
              !isRoomFinalized &&
              ['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(roleLower);
            const canReview =
              !isRoomFinalized &&
              ftStatus === 'proposed' &&
              ['admin', 'super_admin'].includes(roleLower);
            const canRemediate = isRoomFinalized && roleLower === 'super_admin';
            const fmtInr = (val?: number | null) =>
              val === null || val === undefined
                ? 'Not Recorded'
                : new Intl.NumberFormat('en-IN', {
                    style: 'currency',
                    currency: 'INR',
                    maximumFractionDigits: 0,
                  }).format(val);
            const openModal = (mode: 'propose' | 'remediate') => {
              setFinDealValue(ft?.dealValue !== null && ft?.dealValue !== undefined ? String(ft.dealValue) : '');
              setFinFranchiseFee(
                ft?.franchiseFee !== null && ft?.franchiseFee !== undefined ? String(ft.franchiseFee) : ''
              );
              setFinBasis(
                ft?.calculationBasis === 'franchise_fee' || ft?.calculationBasis === 'fixed'
                  ? ft.calculationBasis
                  : 'deal_value'
              );
              setFinNotes('');
              setFinConfirm(false);
              setFinAckExisting(false);
              setFinModalMode(mode);
            };
            return (
              <Card style={styles.summaryCard} padding="lg">
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm }}>
                  <Text style={styles.summaryTitle}>
                    Negotiated Financial Terms{ft?.version ? ` (v${ft.version})` : ''}
                  </Text>
                  <Badge
                    label={ftStatus.replace('_', ' ').toUpperCase()}
                    variant={
                      ftStatus === 'approved'
                        ? 'success'
                        : ftStatus === 'rejected'
                          ? 'error'
                          : ftStatus === 'proposed'
                            ? 'warning'
                            : 'neutral'
                    }
                  />
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Negotiated Deal Value</Text>
                  <Text style={styles.summaryValue}>{fmtInr(ft?.dealValue)}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Franchise Fee</Text>
                  <Text style={styles.summaryValue}>{fmtInr(ft?.franchiseFee)}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Commission Basis</Text>
                  <Text style={styles.summaryValue}>
                    {ft?.calculationBasis ? ft.calculationBasis.replace('_', ' ') : 'Not Recorded'}
                  </Text>
                </View>
                {ft?.rejectionReason && ftStatus === 'rejected' ? (
                  <Text style={[styles.summaryLabel, { color: '#DC2626', marginTop: spacing.xs }]}>
                    Rejected: {ft.rejectionReason}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm }}>
                  {canPropose && (
                    <Button
                      title={ftStatus === 'not_set' ? 'Propose Financial Terms' : 'Update Proposal'}
                      variant="outline"
                      size="sm"
                      onPress={() => openModal('propose')}
                    />
                  )}
                  {canReview && (
                    <>
                      <Button
                        title={finBusy ? 'Saving...' : 'Approve Terms'}
                        size="sm"
                        disabled={finBusy}
                        onPress={async () => {
                          try {
                            setFinBusy(true);
                            const updated = await DealRoomService.reviewFinancialTerms(id, {
                              status: 'APPROVED',
                              expectedVersion: ft?.version ?? 0,
                            });
                            setRoom(updated);
                          } catch (err: any) {
                            Alert.alert('Review Failed', err?.message || 'Unable to approve financial terms');
                          } finally {
                            setFinBusy(false);
                          }
                        }}
                      />
                      <Button
                        title="Reject"
                        variant="outline"
                        size="sm"
                        disabled={finBusy}
                        onPress={() => {
                          Alert.prompt?.(
                            'Reject Financial Terms',
                            'Enter rejection reason (min 5 characters):',
                            async (reason) => {
                              if (!reason || reason.trim().length < 5) return;
                              try {
                                setFinBusy(true);
                                const updated = await DealRoomService.reviewFinancialTerms(id, {
                                  status: 'REJECTED',
                                  expectedVersion: ft?.version ?? 0,
                                  rejectionReason: reason.trim(),
                                });
                                setRoom(updated);
                              } catch (err: any) {
                                Alert.alert('Reject Failed', err?.message || 'Unable to reject');
                              } finally {
                                setFinBusy(false);
                              }
                            }
                          );
                        }}
                      />
                    </>
                  )}
                  {canRemediate && (
                    <Button
                      title="Review Financial Details"
                      variant="outline"
                      size="sm"
                      onPress={() => openModal('remediate')}
                    />
                  )}
                </View>
              </Card>
            );
          })()}

          {/* Final Legal Execution Status & Actions (when enabled) */}
          {room.finalExecution?.enabled && (
            <Card style={styles.summaryCard} padding="lg">
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm }}>
                <Text style={styles.summaryTitle}>Final Legal Execution</Text>
                <Badge
                  label={(room.finalExecution.status || 'not_submitted').toUpperCase()}
                  variant={
                    room.finalExecution.status === 'approved'
                      ? 'success'
                      : room.finalExecution.status === 'rejected'
                        ? 'error'
                        : 'warning'
                  }
                  size="sm"
                />
              </View>
              <Text style={styles.emptyDesc}>
                {room.finalExecution.status === 'approved'
                  ? `Final executed agreement (${room.finalExecution.documentTitle || 'Executed PDF'}) verified by administration.`
                  : room.finalExecution.status === 'pending_review'
                    ? 'Countersigned executed agreement submitted and awaiting administrative verification.'
                    : room.finalExecution.status === 'rejected'
                      ? `Rejected: ${room.finalExecution.reviewerNotes || room.finalExecution.rejectionReason || 'Please upload a corrected EXECUTED_AGREEMENT PDF and resubmit.'}`
                      : 'Upload an EXECUTED_AGREEMENT PDF below (after OTP commercial confirmation), preview it, then submit for administrative closure review.'}
              </Text>

              {room.stage === 'commercially_confirmed' &&
                !['pending_review', 'approved'].includes(room.finalExecution.status || '') &&
                ['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(
                  String(user?.role || '').toLowerCase()
                ) && (
                  <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                      <Text style={{ ...typography.caption, fontWeight: '700', color: colors.text.primary }}>
                        Select Executed Agreement PDF:
                      </Text>
                      <Button
                        title="Upload Executed PDF"
                        size="sm"
                        variant="secondary"
                        onPress={() => setExecUploadOpen(true)}
                      />
                    </View>
                    {executedDocs.length === 0 ? (
                      <Text style={{ ...typography.caption, color: colors.text.muted }}>
                        No EXECUTED_AGREEMENT PDFs uploaded in Document Vault yet.
                      </Text>
                    ) : (
                      executedDocs.map((ed) => {
                        const selected = selectedExecDocId === ed._id;
                        return (
                          <Pressable
                            key={ed._id}
                            onPress={() => setSelectedExecDocId(ed._id)}
                            style={{
                              padding: spacing.sm,
                              borderRadius: borderRadius.md,
                              borderWidth: 1,
                              borderColor: selected ? colors.primary.DEFAULT : colors.border,
                              backgroundColor: selected ? '#EFF6FF' : colors.background,
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <Text style={{ ...typography.caption, fontWeight: '600', color: colors.text.primary, flex: 1 }}>
                              {selected ? '✓ ' : ''}{ed.title} (v{ed.currentVersion})
                            </Text>
                            <Pressable
                              onPress={async () => {
                                try {
                                  if (!id) return;
                                  await DealRoomService.downloadDocument(id, ed._id, ed.fileName || `${ed.title}.pdf`);
                                } catch (e: any) {
                                  Alert.alert('Preview Error', e?.message || 'Unable to open PDF');
                                }
                              }}
                              style={{ paddingHorizontal: spacing.xs }}
                            >
                              <Text style={{ ...typography.caption, color: colors.primary.DEFAULT, fontWeight: '700' }}>
                                Preview / Download
                              </Text>
                            </Pressable>
                          </Pressable>
                        );
                      })
                    )}
                    <TextInput
                      value={execNotes}
                      onChangeText={setExecNotes}
                      placeholder="Execution notes (optional)"
                      style={{
                        borderWidth: 1,
                        borderColor: colors.border,
                        borderRadius: borderRadius.md,
                        padding: spacing.sm,
                        color: colors.text.primary,
                      }}
                    />
                    <Button
                      title={execBusy ? 'Submitting...' : 'Submit Executed Agreement'}
                      size="sm"
                      loading={execBusy}
                      disabled={execBusy || !selectedExecDocId}
                      onPress={() => {
                        if (!id || !selectedExecDocId) return;
                        Alert.alert(
                          'Submit Executed Agreement',
                          'Submit this countersigned agreement for final administrative verification?',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Submit',
                              onPress: async () => {
                                try {
                                  setExecBusy(true);
                                  const updated = await DealRoomService.submitFinalExecution(id, {
                                    documentId: selectedExecDocId,
                                    executionMethod: 'wet_ink_scanned',
                                    executionDate: new Date().toISOString(),
                                    notes: execNotes.trim() || undefined,
                                  });
                                  setRoom(updated);
                                  setExecNotes('');
                                  Alert.alert('Submitted', 'Executed agreement submitted for admin review.');
                                } catch (err: any) {
                                  Alert.alert('Submission Failed', err?.message || 'Unable to submit executed agreement.');
                                } finally {
                                  setExecBusy(false);
                                }
                              },
                            },
                          ]
                        );
                      }}
                    />
                  </View>
                )}

              {room.finalExecution.status === 'pending_review' &&
                ['admin', 'super_admin'].includes(String(user?.role || '').toLowerCase()) && (
                  <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                    <TextInput
                      value={execReviewNotes}
                      onChangeText={setExecReviewNotes}
                      placeholder="Admin review notes (required for rejection, min 5 chars)"
                      style={{
                        borderWidth: 1,
                        borderColor: colors.border,
                        borderRadius: borderRadius.md,
                        padding: spacing.sm,
                        color: colors.text.primary,
                      }}
                    />
                    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                      <Button
                        title="Approve & Finalize"
                        size="sm"
                        loading={execBusy}
                        disabled={execBusy}
                        onPress={() => {
                          if (!id) return;
                          Alert.alert(
                            'Approve Final Execution',
                            'Approve executed agreement and finalize this Deal Room?',
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Approve',
                                onPress: async () => {
                                  try {
                                    setExecBusy(true);
                                    const updated = await DealRoomService.reviewFinalExecution(id, {
                                      status: 'APPROVED',
                                      expectedDocumentVersion: room.finalExecution?.documentVersion || 1,
                                      expectedDocumentHash: room.finalExecution?.documentHash || '',
                                      adminReviewedConfirmed: true,
                                      reviewerNotes: execReviewNotes.trim() || undefined,
                                    });
                                    setRoom(updated);
                                    setExecReviewNotes('');
                                    Alert.alert('Finalized', 'Deal Room finalized and closed won.');
                                  } catch (err: any) {
                                    Alert.alert('Approval Failed', err?.message || 'Unable to approve final execution.');
                                  } finally {
                                    setExecBusy(false);
                                  }
                                },
                              },
                            ]
                          );
                        }}
                      />
                      <Button
                        title="Reject"
                        variant="secondary"
                        size="sm"
                        disabled={execBusy}
                        onPress={async () => {
                          if (!id) return;
                          if (execReviewNotes.trim().length < 5) {
                            Alert.alert('Reason Required', 'Enter at least 5 characters explaining the rejection.');
                            return;
                          }
                          try {
                            setExecBusy(true);
                            const updated = await DealRoomService.reviewFinalExecution(id, {
                              status: 'REJECTED',
                              expectedDocumentVersion: room.finalExecution?.documentVersion || 1,
                              expectedDocumentHash: room.finalExecution?.documentHash || '',
                              rejectionReason: execReviewNotes.trim(),
                            });
                            setRoom(updated);
                            setExecReviewNotes('');
                            Alert.alert('Rejected', 'Executed agreement returned for revision.');
                          } catch (err: any) {
                            Alert.alert('Rejection Failed', err?.message || 'Unable to reject.');
                          } finally {
                            setExecBusy(false);
                          }
                        }}
                      />
                    </View>
                  </View>
                )}
            </Card>
          )}

          {/* Legal Counsel Execution Summary */}
          <Card style={styles.summaryCard} padding="lg">
            <Text style={styles.summaryTitle}>Transaction Legal Architecture</Text>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Territory Exclusivity:</Text>
              <Text style={styles.summaryValue}>{room.targetTerritory || 'Prime Metro'}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Transaction Stage:</Text>
              <Text style={styles.summaryValue}>{room.stage.replace(/_/g, ' ')}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Mutual NDA:</Text>
              <Text style={[styles.summaryValue, { color: colors.success.DEFAULT }]}>
                {room.ndaSigned ? 'Executed & Logged' : 'Pending'}
              </Text>
            </View>
          </Card>

          {/* Disclaimers */}
          <View style={styles.disclaimerContainer}>
            <Ionicons name="shield-outline" size={20} color={colors.accent.goldDark} />
            <Text style={styles.disclaimerText}>
              Important Notice: FranchiseBridge agreement workflows capture cryptographic
              signatures, IP addresses, and participant timestamps. E-signatures serve as
              commercial intent confirmation. Full legal execution should follow standard statutory
              stamp duty and notarization guidelines where mandated by local jurisdictions.
            </Text>
          </View>
        </ScrollView>

        <UploadDocumentModal
          visible={execUploadOpen}
          onClose={() => setExecUploadOpen(false)}
          userRole={user?.role}
          initialCategory="EXECUTED_AGREEMENT"
          onUpload={async (params) => {
            if (!id) return;
            const uploaded = await DealRoomService.uploadDocument(id, params);
            await fetchRoom(true);
            if (uploaded?._id) {
              setSelectedExecDocId(uploaded._id);
            }
            return uploaded;
          }}
        />

        <Modal visible={Boolean(finModalMode)} transparent animationType="slide" onRequestClose={() => setFinModalMode(null)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: spacing.lg }}>
            <Card padding="lg">
              <Text style={styles.summaryTitle}>
                {finModalMode === 'remediate' ? 'Super Admin: Review Financial Details' : 'Propose Negotiated Financial Terms'}
              </Text>
              <TextInput
                value={finDealValue}
                onChangeText={setFinDealValue}
                placeholder="Negotiated Deal Value (INR)"
                keyboardType="numeric"
                style={{ borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, padding: spacing.sm, marginBottom: spacing.sm, color: colors.text.primary }}
              />
              <TextInput
                value={finFranchiseFee}
                onChangeText={setFinFranchiseFee}
                placeholder="Franchise Fee (INR, optional)"
                keyboardType="numeric"
                style={{ borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, padding: spacing.sm, marginBottom: spacing.sm, color: colors.text.primary }}
              />
              <View style={{ flexDirection: 'row', gap: spacing.xs, marginBottom: spacing.sm }}>
                {(['deal_value', 'franchise_fee', 'fixed'] as const).map((b) => (
                  <Pressable
                    key={b}
                    onPress={() => setFinBasis(b)}
                    style={{
                      flex: 1,
                      padding: spacing.xs,
                      borderRadius: borderRadius.sm,
                      borderWidth: 1,
                      borderColor: finBasis === b ? colors.accent.gold : colors.border,
                      backgroundColor: finBasis === b ? colors.accent.goldLight : '#FFFFFF',
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '600', color: colors.text.primary }}>
                      {b.replace('_', ' ')}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                value={finNotes}
                onChangeText={setFinNotes}
                placeholder={finModalMode === 'remediate' ? 'Audit justification (min 10 chars)' : 'Proposal notes (optional)'}
                multiline
                style={{ borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, padding: spacing.sm, minHeight: 60, marginBottom: spacing.sm, color: colors.text.primary }}
              />
              {finModalMode === 'remediate' && (
                <View style={{ gap: spacing.xs, marginBottom: spacing.sm }}>
                  <Pressable onPress={() => setFinConfirm(!finConfirm)} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    <Ionicons name={finConfirm ? 'checkbox' : 'square-outline'} size={18} color={colors.accent.gold} />
                    <Text style={styles.summaryLabel}>Confirm terms match executed agreement</Text>
                  </Pressable>
                  <Pressable onPress={() => setFinAckExisting(!finAckExisting)} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    <Ionicons name={finAckExisting ? 'checkbox' : 'square-outline'} size={18} color={colors.accent.gold} />
                    <Text style={styles.summaryLabel}>Acknowledge existing financial records</Text>
                  </Pressable>
                </View>
              )}
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm }}>
                <Button title="Cancel" variant="outline" size="sm" onPress={() => setFinModalMode(null)} />
                <Button
                  title={finBusy ? 'Saving...' : 'Save'}
                  size="sm"
                  disabled={finBusy}
                  onPress={async () => {
                    const dv = Number(finDealValue);
                    if (!Number.isFinite(dv) || dv < 0) {
                      Alert.alert('Invalid Amount', 'Enter a valid non-negative deal value in INR.');
                      return;
                    }
                    const ff = finFranchiseFee.trim() === '' ? undefined : Number(finFranchiseFee);
                    if (ff !== undefined && (!Number.isFinite(ff) || ff < 0)) {
                      Alert.alert('Invalid Fee', 'Enter a valid non-negative franchise fee in INR.');
                      return;
                    }
                    if (finModalMode === 'remediate' && (finNotes.trim().length < 10 || !finConfirm)) {
                      Alert.alert('Required', 'Provide >= 10 char justification and confirm verification.');
                      return;
                    }
                    try {
                      setFinBusy(true);
                      const updated =
                        finModalMode === 'propose'
                          ? await DealRoomService.proposeFinancialTerms(id, {
                              dealValue: dv,
                              ...(ff !== undefined ? { franchiseFee: ff } : {}),
                              calculationBasis: finBasis,
                              ...(finNotes.trim() ? { proposalNotes: finNotes.trim() } : {}),
                            })
                          : await DealRoomService.remediateFinancialTerms(id, {
                              dealValue: dv,
                              ...(ff !== undefined ? { franchiseFee: ff } : {}),
                              calculationBasis: finBasis,
                              expectedRoomVersion: room?.__v ?? 0,
                              justification: finNotes.trim(),
                              confirmRemediation: true,
                              acknowledgeExistingFinancialRecords: finAckExisting,
                            });
                      setRoom(updated);
                      setFinModalMode(null);
                    } catch (err: any) {
                      Alert.alert('Error', err?.message || 'Unable to save financial terms.');
                    } finally {
                      setFinBusy(false);
                    }
                  }}
                />
              </View>
            </Card>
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
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing['3xl'],
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  loadingText: {
    ...typography.caption,
    color: colors.text.muted,
    marginTop: spacing.sm,
  },
  errorTitle: {
    ...typography.h3,
    color: colors.text.primary,
    marginTop: spacing.md,
  },
  errorSubtitle: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    marginBottom: spacing.md,
  },
  emptyTitle: {
    ...typography.bodyBold,
    color: colors.text.primary,
    marginTop: spacing.sm,
  },
  emptyDesc: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  summaryCard: {
    marginBottom: spacing.md,
  },
  summaryTitle: {
    ...typography.bodyBold,
    color: colors.text.primary,
    marginBottom: spacing.md,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  summaryLabel: {
    ...typography.caption,
    color: colors.text.muted,
  },
  summaryValue: {
    ...typography.captionBold,
    color: colors.text.primary,
    textTransform: 'capitalize',
  },
  disclaimerContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.accent.goldLight,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.accent.gold,
    marginTop: spacing.sm,
  },
  disclaimerText: {
    ...typography.caption,
    color: colors.accent.goldDark,
    lineHeight: 18,
    flex: 1,
    fontSize: 11,
  },
});
