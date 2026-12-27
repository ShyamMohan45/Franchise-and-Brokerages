import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  TextInput,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, typography, spacing, borderRadius } from '../../src/theme';
import {
  Header,
  Card,
  Badge,
  Button,
  EmptyState,
  RazorpayWebViewModal,
} from '../../src/components';
import { PaymentService } from '../../src/services/paymentService';
import { useCheckout } from '../../src/hooks/useCheckout';
import { useAuth } from '../../src/hooks/useAuth';
import { InvoiceItem, PaymentTransactionItem } from '../../src/types/payment';

export default function MobileBillingCenterScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors, isDark } = useTheme();
  const {
    isProcessing,
    isVerifying,
    webViewOptions,
    isWebViewVisible,
    startCheckout,
    retryCheckout,
    cancelWebView,
    handleWebViewSuccess,
    handleWebViewError,
  } = useCheckout();

  const [activeTab, setActiveTab] = useState<'payables' | 'invoices' | 'history'>('payables');
  const [payables, setPayables] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [history, setHistory] = useState<PaymentTransactionItem[]>([]);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [payData, invData, histData] = await Promise.all([
        PaymentService.getCommissionPayables().catch(() => ({
          agreements: [],
          invoices: [],
          transactions: [],
        })),
        PaymentService.getInvoices().catch(() => []),
        PaymentService.getPaymentHistory().catch(() => []),
      ]);
      setPayables(payData.agreements || []);
      setInvoices(invData || []);
      setHistory(histData || []);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  const formatINR = (val?: number) => `₹${Math.round(val || 0).toLocaleString('en-IN')}`;

  const handlePayCommission = async (agreement: any, invoice?: InvoiceItem) => {
    const ps = agreement.paymentSummary;
    const raw = customAmounts[agreement._id];
    const maxPayable = invoice
      ? Number(invoice.outstandingBalance || invoice.totalAmount || 0)
      : Number(ps?.outstandingGrossINR ?? agreement.pendingCommission ?? 0);
    const defaultCheckout = invoice
      ? maxPayable
      : Number(ps?.actualCheckoutINR ?? maxPayable);
    const targetAmount = invoice
      ? maxPayable
      : raw && Number(raw) > 0
      ? Number(raw)
      : defaultCheckout;

    if (!targetAmount || targetAmount <= 0) {
      Alert.alert('Invalid Amount', 'Enter a positive INR amount to pay.');
      return;
    }
    if (targetAmount > maxPayable) {
      Alert.alert(
        'Amount Exceeds Balance',
        `Entered amount exceeds remaining GST-inclusive balance of ${formatINR(maxPayable)}.`
      );
      return;
    }

    const res = await startCheckout(
      {
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreement._id,
        invoiceId: invoice?._id || ps?.linkedInvoiceId,
        customAmountINR: targetAmount,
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
      Alert.alert('Payment Verified', `${formatINR(targetAmount)} settled cleanly.`);
      setCustomAmounts((prev) => ({ ...prev, [agreement._id]: '' }));
      loadAll(true);
    } else if (res.cancelled) {
      Alert.alert('Cancelled', 'Payment checkout was cancelled.');
      loadAll(true);
    } else if (res.error) {
      Alert.alert('Payment Failed', res.error);
      loadAll(true);
    }
  };

  const handleRetryTx = async (tx: PaymentTransactionItem) => {
    const res = await retryCheckout(tx.transactionReference, {
      title: 'Retry FranchiseBridge Payment',
      description: `Retry ${tx.transactionReference}`,
      billingDetails: {
        fullName: user?.fullName || 'FranchiseBridge Partner',
        email: user?.email || '',
        phone: user?.phone || '',
      },
    });
    if (res.success) {
      Alert.alert('Retry Succeeded', `Captured ${formatINR(tx.amount)}.`);
      loadAll(true);
    } else if (!res.cancelled && res.error) {
      Alert.alert('Retry Failed', res.error);
      loadAll(true);
    }
  };

  const handleDownloadPdf = async (path: string, filename: string, id: string) => {
    try {
      setBusyId(id);
      await PaymentService.downloadPdfToDevice(path, filename);
    } catch (err: any) {
      Alert.alert('Download Error', err?.message || 'Unable to download PDF.');
    } finally {
      setBusyId(null);
    }
  };

  const getBadgeVariant = (status?: string) => {
    switch (status) {
      case 'captured':
      case 'paid':
        return 'success' as const;
      case 'failed':
      case 'cancelled':
      case 'overdue':
        return 'danger' as const;
      case 'refunded':
      case 'partially_refunded':
      case 'credit_note':
        return 'warning' as const;
      default:
        return 'info' as const;
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <Header title="Payments, Invoices & Receipts" showBack onBack={() => router.back()} />

      <View
        style={[
          styles.tabBar,
          { backgroundColor: colors.surface, borderBottomColor: colors.border },
        ]}
      >
        {[
          { key: 'payables', label: `Payables (${payables.length})` },
          { key: 'invoices', label: `Invoices (${invoices.length})` },
          { key: 'history', label: `History (${history.length})` },
        ].map((tab) => (
          <Pressable
            key={tab.key}
            style={[
              styles.tabBtn,
              activeTab === tab.key && { borderBottomColor: colors.primary.DEFAULT, borderBottomWidth: 2 },
            ]}
            onPress={() => setActiveTab(tab.key as any)}
          >
            <Text
              style={[
                styles.tabText,
                { color: activeTab === tab.key ? colors.primary.DEFAULT : colors.textSecondary },
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => loadAll(true)} />
        }
      >
        {loading ? (
          <ActivityIndicator size="large" color={colors.primary.DEFAULT} style={{ marginTop: 40 }} />
        ) : activeTab === 'payables' ? (
          payables.length === 0 ? (
            <EmptyState
              icon="wallet-outline"
              title="No Commission Payables"
              description="Approved brokerage commission balances assigned to your account will appear here."
            />
          ) : (
            payables.map((ag) => {
              const ps = ag.paymentSummary;
              const remainingGross = Number(ps?.outstandingGrossINR ?? ag.pendingCommission ?? 0);
              const defaultCheckout = Number(ps?.actualCheckoutINR ?? remainingGross);
              return (
                <Card key={ag._id} style={styles.card} padding="md">
                  <View style={styles.rowBetween}>
                    <Text style={[styles.monoRef, { color: colors.primary.DEFAULT }]}>
                      {ag.agreementNumber}
                    </Text>
                    <Badge
                      label={remainingGross > 0 ? 'BALANCE DUE' : 'SETTLED'}
                      variant={remainingGross > 0 ? 'warning' : 'success'}
                      size="sm"
                    />
                  </View>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                    {ag.deal?.dealTitle || 'Franchise Brokerage Deal'}
                  </Text>
                  <Text style={[styles.subText, { color: colors.textSecondary }]}>
                    Principal: {formatINR(ps?.principalTotalINR ?? ag.expectedCommission)} • GST ({ps?.applicableGstRatePercent ?? 0}%): {formatINR(ps?.gstAmountINR ?? 0)} • Paid: {formatINR(ps?.previouslyPaidINR ?? ag.receivedRevenue)} • Outstanding (Incl. GST): {formatINR(remainingGross)}
                  </Text>
                  {remainingGross > 0 && (
                    <View style={styles.payControls}>
                      <TextInput
                        keyboardType="numeric"
                        placeholder={`Gross INR (default ${defaultCheckout})`}
                        placeholderTextColor={colors.textSecondary}
                        value={customAmounts[ag._id] ?? ''}
                        onChangeText={(txt) =>
                          setCustomAmounts((prev) => ({ ...prev, [ag._id]: txt }))
                        }
                        style={[
                          styles.input,
                          {
                            color: colors.textPrimary,
                            borderColor: colors.border,
                            backgroundColor: isDark ? '#141414' : '#FFFFFF',
                          },
                        ]}
                      />
                      <Button
                        title={isProcessing || isVerifying ? 'Processing...' : `Pay ${formatINR(Number(customAmounts[ag._id] || defaultCheckout))}`}
                        size="sm"
                        disabled={isProcessing || isVerifying}
                        onPress={() => handlePayCommission(ag)}
                      />
                    </View>
                  )}
                </Card>
              );
            })
          )
        ) : activeTab === 'invoices' ? (
          invoices.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title="No Invoices Issued"
              description="Commercial PDF invoices and credit notes will appear here."
            />
          ) : (
            invoices.map((inv) => {
              const agId =
                typeof inv.commissionAgreement === 'string'
                  ? inv.commissionAgreement
                  : inv.commissionAgreement?._id;
              const matchedAg = payables.find((a) => a._id === agId);
              const canPayInv =
                Boolean(matchedAg) &&
                ['issued', 'partially_paid', 'overdue'].includes(inv.status) &&
                Number(inv.outstandingBalance || 0) > 0;
              return (
                <Card key={inv._id} style={styles.card} padding="md">
                  <View style={styles.rowBetween}>
                    <Text style={[styles.monoRef, { color: colors.textPrimary }]}>
                      {inv.invoiceNumber}
                    </Text>
                    <Badge
                      label={inv.status.toUpperCase()}
                      variant={getBadgeVariant(inv.status)}
                      size="sm"
                    />
                  </View>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                    {inv.billingMilestoneTitle || 'Platform Commercial Invoice'}
                  </Text>
                  <Text style={[styles.subText, { color: colors.textSecondary }]}>
                    Total: {formatINR(inv.totalAmount)} • Due: {formatINR(inv.outstandingBalance ?? 0)}
                  </Text>
                  <View style={styles.actionRow}>
                    {canPayInv && (
                      <Button
                        title="Pay Invoice"
                        size="sm"
                        disabled={isProcessing || isVerifying}
                        onPress={() => handlePayCommission(matchedAg, inv)}
                        style={{ flex: 1 }}
                      />
                    )}
                    <Button
                      title={busyId === inv._id ? 'Saving...' : 'Download PDF'}
                      variant="outline"
                      size="sm"
                      disabled={busyId === inv._id}
                      onPress={() =>
                        handleDownloadPdf(
                          `/payments/invoices/${inv._id}/pdf`,
                          `${inv.invoiceNumber}.pdf`,
                          inv._id
                        )
                      }
                      style={{ flex: 1 }}
                    />
                  </View>
                </Card>
              );
            })
          )
        ) : history.length === 0 ? (
          <EmptyState
            icon="receipt-outline"
            title="No Payment History"
            description="Your Razorpay checkout attempts, receipts, and refunds will appear here."
          />
        ) : (
          history.map((tx) => {
            const isSuccess = ['captured', 'partially_refunded', 'refunded'].includes(tx.status);
            const canRetry = ['failed', 'cancelled', 'created'].includes(tx.status);
            return (
              <Card key={tx._id} style={styles.card} padding="md">
                <View style={styles.rowBetween}>
                  <Text style={[styles.monoRef, { color: colors.textPrimary }]}>
                    {tx.transactionReference}
                  </Text>
                  <Badge
                    label={tx.status.toUpperCase()}
                    variant={getBadgeVariant(tx.status)}
                    size="sm"
                  />
                </View>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  {formatINR(tx.amount)} • {String(tx.purpose || '').replace(/_/g, ' ').toUpperCase()}
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  {new Date(tx.createdAt).toLocaleString()} • {PaymentService.formatRazorpayModeLabel(tx)}
                  {tx.refundedAmount ? ` • Refunded: ${formatINR(tx.refundedAmount)}` : ''}
                </Text>
                {tx.failureReason ? (
                  <Text style={{ color: '#E11D48', fontSize: 11, marginTop: 4 }}>
                    {tx.failureReason}
                  </Text>
                ) : null}
                {(isSuccess || canRetry) && (
                  <View style={styles.actionRow}>
                    {isSuccess && (
                      <Button
                        title={busyId === tx._id ? 'Saving...' : 'Receipt PDF'}
                        variant="outline"
                        size="sm"
                        disabled={busyId === tx._id}
                        onPress={() =>
                          handleDownloadPdf(
                            `/payments/transactions/${tx._id}/receipt/pdf`,
                            `${tx.receiptNumber || tx.transactionReference}-receipt.pdf`,
                            tx._id
                          )
                        }
                        style={{ flex: 1 }}
                      />
                    )}
                    {canRetry && (
                      <Button
                        title="Retry Payment"
                        size="sm"
                        disabled={isProcessing || isVerifying}
                        onPress={() => handleRetryTx(tx)}
                        style={{ flex: 1 }}
                      />
                    )}
                  </View>
                )}
              </Card>
            );
          })
        )}
      </ScrollView>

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
  container: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: spacing.sm,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
  tabText: {
    ...typography.captionBold,
    fontSize: 12,
  },
  scrollContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    marginBottom: spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  monoRef: {
    ...typography.captionBold,
    fontSize: 12,
  },
  cardTitle: {
    ...typography.bodyBold,
    fontSize: 15,
    marginBottom: 4,
  },
  subText: {
    ...typography.caption,
    fontSize: 12,
  },
  payControls: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    alignItems: 'center',
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
});
