import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Header } from '../../../src/components/Header';
import { Card } from '../../../src/components/Card';
import { Badge, BadgeVariant } from '../../../src/components/Badge';
import { Button } from '../../../src/components/Button';
import { LoadingOverlay } from '../../../src/components/LoadingOverlay';
import { EmptyState } from '../../../src/components/EmptyState';
import { RazorpayWebViewModal } from '../../../src/components';
import { CommissionPaymentCard } from '../../../src/components/commissions/CommissionPaymentCard';
import { RecordPaymentModal } from '../../../src/components/commissions/RecordPaymentModal';
import { CommissionService, RecordPaymentPayload } from '../../../src/services/commissionService';
import { PaymentService } from '../../../src/services/paymentService';
import { useCheckout } from '../../../src/hooks/useCheckout';
import { useAuth } from '../../../src/hooks/useAuth';
import {
  CommissionAgreement,
  CommissionPayment,
  CommissionStatement,
} from '../../../src/types/commission';
import { colors, spacing, typography, borderRadius } from '../../../src/theme';

export default function CommissionDetailsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const canManagePayments = user?.role === 'broker' || isAdmin;

  const [agreement, setAgreement] = useState<CommissionAgreement | null>(null);
  const [statement, setStatement] = useState<CommissionStatement | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [onlineModalVisible, setOnlineModalVisible] = useState(false);
  const [onlineAmount, setOnlineAmount] = useState('');
  const [invoiceModalVisible, setInvoiceModalVisible] = useState(false);
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [invoiceMilestone, setInvoiceMilestone] = useState('');
  const [issuingInvoice, setIssuingInvoice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const {
    isProcessing: isCheckoutProcessing,
    isVerifying: isCheckoutVerifying,
    webViewOptions,
    isWebViewVisible,
    startCheckout,
    cancelWebView,
    handleWebViewSuccess,
    handleWebViewError,
  } = useCheckout();

  const fetchDetails = useCallback(async (isRefresh = false) => {
    if (!id) return;
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }

    try {
      const [agData, stmtData] = await Promise.allSettled([
        CommissionService.getAgreementById(id),
        CommissionService.getStatement(id),
      ]);

      if (agData.status === 'fulfilled') {
        setAgreement(agData.value);
      }
      if (stmtData.status === 'fulfilled') {
        setStatement(stmtData.value);
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load commission details');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  const handleRecordPayment = async (payload: RecordPaymentPayload) => {
    setSubmitting(true);
    try {
      await CommissionService.recordPayment(payload);
      Alert.alert(
        'Submitted',
        'Payment reference submitted for financial verification by an administrator.'
      );
      setModalVisible(false);
      fetchDetails(true);
    } catch (err: any) {
      Alert.alert('Payment Error', err?.message || 'Could not submit payment');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusUpdate = async (
    nextStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'ACTIVE' | 'CANCELLED'
  ) => {
    if (!agreement) return;
    try {
      setSubmitting(true);
      await CommissionService.updateAgreementStatus(agreement._id, nextStatus);
      Alert.alert('Updated', `Agreement status updated to ${nextStatus}`);
      fetchDetails(true);
    } catch (err: any) {
      Alert.alert('Status Error', err?.message || 'Could not update agreement status');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPayment = async (paymentId: string, action: 'VERIFY' | 'REJECT') => {
    try {
      setSubmitting(true);
      await CommissionService.verifyPayment(paymentId, {
        action,
        rejectionReason: action === 'REJECT' ? 'Reconciliation mismatch' : undefined,
      });
      Alert.alert('Updated', `Payment ${action === 'VERIFY' ? 'verified' : 'rejected'}.`);
      fetchDetails(true);
    } catch (err: any) {
      Alert.alert('Verification Error', err?.message || 'Failed to update payment status');
    } finally {
      setSubmitting(false);
    }
  };

  const handleIssueInvoice = async () => {
    if (!agreement) return;
    const amt = Number(invoiceAmount);
    if (!amt || amt <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid principal amount greater than ₹0.');
      return;
    }
    try {
      setIssuingInvoice(true);
      const res: any = await PaymentService.issueAgreementInvoice(agreement._id, {
        amountINR: amt,
        milestoneTitle: invoiceMilestone.trim() || undefined,
      });
      Alert.alert(
        'Invoice Issued',
        `Invoice ${res?.invoiceNumber || ''} has been generated and sent to the payer.`
      );
      setInvoiceModalVisible(false);
      setInvoiceMilestone('');
      fetchDetails(true);
    } catch (err: any) {
      Alert.alert('Invoice Error', err?.message || 'Could not issue commission invoice');
    } finally {
      setIssuingInvoice(false);
    }
  };

  const handleRefundPayment = async (payment: CommissionPayment) => {
    Alert.alert(
      'Refund / Reverse Payment',
      `Process full remaining refund for ${payment.paymentReference}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Refund',
          style: 'destructive',
          onPress: async () => {
            try {
              setSubmitting(true);
              await CommissionService.refundPayment(payment._id, {
                type: 'refund',
                reason: 'Processed via mobile administrative console',
              });
              Alert.alert('Refunded', 'Payment refunded and ledger recalculated.');
              fetchDetails(true);
            } catch (err: any) {
              Alert.alert('Refund Error', err?.message || 'Failed to refund payment');
            } finally {
              setSubmitting(false);
            }
          },
        },
      ]
    );
  };

  const handlePayOnlineCommission = async () => {
    if (!agreement) return;
    const ps = (agreement as any).paymentSummary;
    const defaultGross = ps?.actualCheckoutINR ?? agreement.pendingCommission ?? 0;
    const amt = Number(onlineAmount || defaultGross || 0);
    if (!amt || amt <= 0) {
      Alert.alert('Invalid Amount', 'Enter a positive INR amount.');
      return;
    }
    setOnlineModalVisible(false);
    const res = await startCheckout(
      {
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreement._id,
        invoiceId: ps?.linkedInvoiceId,
        customAmountINR: amt,
      },
      {
        title: `Commission (${agreement.agreementNumber})`,
        description: `Brokerage settlement (${agreement.agreementNumber})`,
        billingDetails: {
          fullName: user?.fullName || 'FranchiseBridge Partner',
          email: user?.email || '',
          phone: user?.phone || '',
        },
      }
    );
    if (res.success) {
      Alert.alert('Payment Verified', `₹${amt.toLocaleString('en-IN')} recorded and receipt issued.`);
      fetchDetails(true);
    } else if (!res.cancelled && res.error) {
      Alert.alert('Checkout Failed', res.error);
    }
  };

  const handleIssueAgreementInvoice = async () => {
    if (!agreement) return;
    try {
      setSubmitting(true);
      const inv = await PaymentService.issueAgreementInvoice(agreement._id, {
        milestoneTitle: 'Brokerage Fee Milestone',
        amountINR: agreement.pendingCommission,
        status: 'issued',
      });
      Alert.alert('Invoice Issued', `Invoice ${inv.invoiceNumber} created cleanly.`);
      router.push('/payments');
    } catch (err: any) {
      Alert.alert('Invoice Error', err?.message || 'Unable to generate invoice');
    } finally {
      setSubmitting(false);
    }
  };

  const formatCurrency = (val: number) => {
    return `₹${Math.round(val || 0).toLocaleString('en-IN')}`;
  };

  const getStatusVariant = (status: string): BadgeVariant => {
    switch (status.toUpperCase()) {
      case 'COMPLETED':
        return 'success';
      case 'ACTIVE':
        return 'primary';
      case 'PENDING_APPROVAL':
        return 'warning';
      case 'TERMINATED':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  if (isLoading && !isRefreshing) {
    return (
      <SafeAreaView style={styles.container}>
        <Header title="Agreement Details" showBack onBack={() => router.back()} />
        <LoadingOverlay visible={true} message="Loading commission details..." />
      </SafeAreaView>
    );
  }

  if (!agreement) {
    return (
      <SafeAreaView style={styles.container}>
        <Header title="Agreement Details" showBack onBack={() => router.back()} />
        <EmptyState
          title="Agreement Not Found"
          description="The requested commission agreement could not be located."
          actionLabel="Go Back"
          onAction={() => router.back()}
        />
      </SafeAreaView>
    );
  }

  const brandName = agreement.brand?.fullName || agreement.franchiseListing?.brandName || 'Brand Partner';
  const investorName = agreement.investor?.fullName || 'Investor Client';

  // Normalize payments to CommissionPayment[]
  const payments: CommissionPayment[] =
    agreement.payments && agreement.payments.length > 0
      ? agreement.payments
      : (statement?.payments || []).map((p, idx) => ({
          _id: p._id || p.paymentReference || String(idx),
          paymentReference: p.paymentReference,
          agreement: agreement._id,
          amount: p.amount,
          amountPaise: Math.round(p.amount * 100),
          refundedAmount: p.refundedAmount || 0,
          currency: 'INR',
          paymentMethod: p.paymentMethod,
          paymentDate: p.paymentDate,
          payerName: p.payerName,
          payerRole: 'brand',
          status: (p.status as any) || 'SUBMITTED_FOR_VERIFICATION',
          createdAt: p.paymentDate,
          notes: p.notes,
        }));

  const milestones = agreement.milestones || [];
  const dealValue = agreement.deal?.dealValue || agreement.baseAmount || 0;
  const agreementTitle =
    agreement.deal?.dealTitle || agreement.franchiseListing?.brandName || 'Commission Agreement';

  return (
    <SafeAreaView style={styles.container}>
      <Header
        title={agreement.agreementNumber || 'Commission Statement'}
        showBack
        onBack={() => router.back()}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => fetchDetails(true)}
            colors={[colors.primary.DEFAULT]}
            tintColor={colors.primary.DEFAULT}
          />
        }
      >
        {/* Title & Status */}
        <Card style={styles.headerCard}>
          <View style={styles.headerTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.agreementTitle}>{agreementTitle}</Text>
              <Text style={styles.agreementNumber}>{agreement.agreementNumber}</Text>
            </View>
            <Badge
              label={agreement.status.replace('_', ' ').toUpperCase()}
              variant={getStatusVariant(agreement.status)}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.partiesRow}>
            <View style={styles.partyItem}>
              <Text style={styles.partyLabel}>Brand</Text>
              <Text style={styles.partyValue}>{brandName}</Text>
            </View>
            <View style={styles.partyItem}>
              <Text style={styles.partyLabel}>Investor</Text>
              <Text style={styles.partyValue}>{investorName}</Text>
            </View>
          </View>
        </Card>

        {/* Financial Ledger Breakdown */}
        <Card style={styles.ledgerCard}>
          <Text style={styles.sectionTitle}>Commission Breakdown</Text>
          <View style={styles.ledgerGrid}>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Deal Value</Text>
              <Text style={styles.ledgerValue}>{formatCurrency(dealValue)}</Text>
            </View>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Commission Rate</Text>
              <Text style={styles.ledgerValue}>
                {agreement.commissionRate ? `${agreement.commissionRate}%` : 'Fixed Fee'}
              </Text>
            </View>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Expected Total</Text>
              <Text style={[styles.ledgerValue, { color: colors.textPrimary }]}>
                {formatCurrency(agreement.expectedCommission)}
              </Text>
            </View>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Earned Eligible</Text>
              <Text style={[styles.ledgerValue, { color: colors.primary.DEFAULT }]}>
                {formatCurrency(agreement.earnedCommission || 0)}
              </Text>
            </View>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Net Received</Text>
              <Text style={[styles.ledgerValue, { color: colors.success.DEFAULT }]}>
                {formatCurrency(agreement.receivedRevenue)}
              </Text>
            </View>
            <View style={styles.ledgerItem}>
              <Text style={styles.ledgerLabel}>Refunded</Text>
              <Text style={[styles.ledgerValue, { color: colors.danger.DEFAULT }]}>
                {formatCurrency(agreement.refundedAmount || 0)}
              </Text>
            </View>
          </View>

          <View style={styles.pendingHighlight}>
            <Text style={styles.pendingLabel}>Outstanding Balance</Text>
            <Text style={styles.pendingValue}>
              {formatCurrency(agreement.pendingCommission)}
            </Text>
          </View>

          {/* Approval Lifecycle Actions */}
          {(agreement.status === 'DRAFT' ||
            agreement.status === 'PENDING_APPROVAL' ||
            agreement.status === 'APPROVED') && (
            <View style={{ flexDirection: 'row', gap: spacing.xs, marginTop: spacing.md }}>
              {agreement.status === 'DRAFT' && canManagePayments && (
                <Button
                  title="Submit for Approval"
                  variant="outline"
                  size="sm"
                  onPress={() => handleStatusUpdate('PENDING_APPROVAL')}
                  style={{ flex: 1 }}
                />
              )}
              {isAdmin &&
                (agreement.status === 'DRAFT' || agreement.status === 'PENDING_APPROVAL') && (
                  <Button
                    title="Approve Agreement"
                    variant="primary"
                    size="sm"
                    onPress={() => handleStatusUpdate('APPROVED')}
                    style={{ flex: 1 }}
                  />
                )}
              {isAdmin && agreement.status === 'APPROVED' && (
                <Button
                  title="Activate"
                  variant="primary"
                  size="sm"
                  onPress={() => handleStatusUpdate('ACTIVE')}
                  style={{ flex: 1 }}
                />
              )}
            </View>
          )}
          {canManagePayments &&
            (agreement.status === 'ACTIVE' || (agreement.status as string) === 'PARTIALLY_PAID') &&
            ((agreement as any).paymentSummary?.outstandingPrincipalINR ?? agreement.pendingCommission) > 0 && (
              <View style={{ marginTop: spacing.sm }}>
                <Button
                  title="Issue Tax Invoice"
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    const defaultPrincipal =
                      (agreement as any).paymentSummary?.outstandingPrincipalINR ?? agreement.pendingCommission;
                    setInvoiceAmount(String(defaultPrincipal));
                    setInvoiceMilestone('');
                    setInvoiceModalVisible(true);
                  }}
                />
              </View>
            )}
        </Card>

        {/* Milestones Schedule */}
        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Milestone Schedule</Text>
          {milestones.length === 0 ? (
            <Text style={styles.emptyNote}>No milestone schedule configured.</Text>
          ) : (
            milestones.map((m, idx) => (
              <View key={idx} style={styles.milestoneItem}>
                <View style={styles.milestoneHeader}>
                  <Text style={styles.milestoneName}>{m.title}</Text>
                  <Badge
                    label={m.status.toUpperCase()}
                    variant={m.status === 'PAID' ? 'success' : 'warning'}
                    size="sm"
                  />
                </View>
                <View style={styles.milestoneDetails}>
                  <Text style={styles.milestonePercent}>{m.percentage}% of commission</Text>
                  <Text style={styles.milestoneAmount}>{formatCurrency(m.amount)}</Text>
                </View>
                {m.triggerStage && (
                  <Text style={styles.milestoneTrigger}>Trigger: {m.triggerStage.replace('_', ' ')}</Text>
                )}
              </View>
            ))
          )}
        </Card>

        {/* Payments History */}
        <View style={styles.paymentsSection}>
          <View style={styles.paymentsSectionHeader}>
            <Text style={styles.sectionTitle}>Payment Submissions &amp; Ledger</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {canManagePayments &&
                ['APPROVED', 'ACTIVE'].includes(agreement.status) &&
                agreement.pendingCommission > 0 && (
                  <>
                    <Button
                      title="Invoice"
                      variant="outline"
                      size="sm"
                      onPress={handleIssueAgreementInvoice}
                    />
                    <Button
                      title="+ UTR"
                      variant="outline"
                      size="sm"
                      onPress={() => setModalVisible(true)}
                    />
                  </>
                )}
              {['APPROVED', 'ACTIVE'].includes(agreement.status) &&
                agreement.pendingCommission > 0 &&
                (isAdmin ||
                  agreement.brand?._id === user?._id ||
                  agreement.investor?._id === user?._id) && (
                  <Button
                    title="Pay Online"
                    variant="primary"
                    size="sm"
                    disabled={isCheckoutProcessing || isCheckoutVerifying}
                    onPress={() => {
                      const ps = (agreement as any).paymentSummary;
                      setOnlineAmount(String(Math.round(ps?.actualCheckoutINR ?? agreement.pendingCommission ?? 0)));
                      setOnlineModalVisible(true);
                    }}
                  />
                )}
            </View>
          </View>

          {payments.length === 0 ? (
            <Card style={styles.emptyCard}>
              <Text style={styles.emptyNote}>No payments submitted yet for this agreement.</Text>
            </Card>
          ) : (
            payments.map((p) => (
              <CommissionPaymentCard
                key={p._id}
                payment={p}
                canAdminVerify={isAdmin}
                canAdminRefund={isAdmin}
                onVerify={() => handleVerifyPayment(p._id, 'VERIFY')}
                onReject={() => handleVerifyPayment(p._id, 'REJECT')}
                onRefund={() => handleRefundPayment(p)}
                onDownloadReceipt={() =>
                  PaymentService.downloadPdfToDevice(
                    `/payments/commissions/payments/${p._id}/receipt/pdf`,
                    `${p.paymentReference || p._id}-receipt.pdf`
                  ).catch((err) => Alert.alert('Receipt Error', err?.message || 'Unable to download receipt PDF'))
                }
              />
            ))
          )}
        </View>
      </ScrollView>

      {/* Record Payment Modal */}
      <RecordPaymentModal
        visible={modalVisible}
        agreementId={agreement._id}
        milestones={agreement.milestones}
        expectedBalance={agreement.pendingCommission}
        onClose={() => setModalVisible(false)}
        onSubmit={handleRecordPayment}
        submitting={submitting}
      />

      <Modal visible={onlineModalVisible} transparent animationType="fade" onRequestClose={() => setOnlineModalVisible(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 }}>
          <Card padding="lg">
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 }}>
              Pay Commission Online (Razorpay)
            </Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 12 }}>
              {(() => {
                const ps = (agreement as any).paymentSummary;
                if (!ps) return `Outstanding principal: ${formatCurrency(agreement.pendingCommission)}`;
                return `Principal: ${formatCurrency(ps.outstandingPrincipalINR)} + GST (${ps.applicableGstRatePercent}%): ${formatCurrency(ps.gstAmountINR)} = Total Payable: ${formatCurrency(ps.outstandingGrossINR)}`;
              })()}
            </Text>
            <TextInput
              keyboardType="numeric"
              value={onlineAmount}
              onChangeText={setOnlineAmount}
              placeholder="Amount in INR"
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                marginBottom: 14,
              }}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setOnlineModalVisible(false)}
                style={{ flex: 1 }}
              />
              <Button
                title="Proceed"
                variant="primary"
                onPress={handlePayOnlineCommission}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>

      <Modal
        visible={invoiceModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setInvoiceModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 }}>
          <Card padding="lg">
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 }}>
              Issue Commission Tax Invoice
            </Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 12 }}>
              Agreement {agreement.agreementNumber} · Configured GST will be calculated server-side.
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 }}>
              Principal Amount (₹)
            </Text>
            <TextInput
              value={invoiceAmount}
              onChangeText={setInvoiceAmount}
              keyboardType="numeric"
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                marginBottom: 12,
              }}
              placeholder="Enter principal INR"
              placeholderTextColor={colors.textMuted}
            />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 }}>
              Milestone / Description (Optional)
            </Text>
            <TextInput
              value={invoiceMilestone}
              onChangeText={setInvoiceMilestone}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                marginBottom: 14,
              }}
              placeholder="e.g. Full Commission / Tranche 1"
              placeholderTextColor={colors.textMuted}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setInvoiceModalVisible(false)}
                disabled={issuingInvoice}
                style={{ flex: 1 }}
              />
              <Button
                title={issuingInvoice ? 'Issuing...' : 'Issue Invoice'}
                variant="primary"
                onPress={handleIssueInvoice}
                disabled={issuingInvoice}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>

      <RazorpayWebViewModal
        visible={isWebViewVisible}
        options={webViewOptions}
        onSuccess={handleWebViewSuccess}
        onError={handleWebViewError}
        onCancel={cancelWebView}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerCard: {
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  agreementTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  agreementNumber: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.md,
  },
  partiesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  partyItem: {
    flex: 1,
  },
  partyLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  partyValue: {
    ...typography.body2,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  ledgerCard: {
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    ...typography.h3,
    fontSize: 16,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  ledgerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  ledgerItem: {
    width: '45%',
  },
  ledgerLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  ledgerValue: {
    ...typography.body1,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  pendingHighlight: {
    backgroundColor: colors.primary.DEFAULT + '10',
    padding: spacing.md,
    borderRadius: borderRadius.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderLeftWidth: 4,
    borderLeftColor: colors.primary.DEFAULT,
  },
  pendingLabel: {
    ...typography.body2,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pendingValue: {
    ...typography.h3,
    color: colors.primary.DEFAULT,
    fontWeight: '700',
  },
  sectionCard: {
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  emptyNote: {
    ...typography.body2,
    color: colors.textSecondary,
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: spacing.sm,
  },
  milestoneItem: {
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  milestoneHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  milestoneName: {
    ...typography.body2,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  milestoneDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  milestonePercent: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  milestoneAmount: {
    ...typography.body2,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  milestoneTrigger: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 4,
  },
  paymentsSection: {
    marginTop: spacing.xs,
  },
  paymentsSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  emptyCard: {
    padding: spacing.lg,
    alignItems: 'center',
  },
});
