import { PaymentService } from '../../src/services/paymentService';
import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert, Modal, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Header } from '../../src/components/Header';
import { Card } from '../../src/components/Card';
import { Badge } from '../../src/components/Badge';
import { Button } from '../../src/components/Button';
import { LoadingOverlay } from '../../src/components/LoadingOverlay';
import { BrokerPayoutService } from '../../src/services/brokerPayoutService';
import { colors, spacing, typography } from '../../src/theme';

const formatCurrency = (val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

export default function BrokerEarningsScreen() {
  const router = useRouter();
  const [summary, setSummary] = useState<any>(null);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const requestKey = React.useRef('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filter, setFilter] = useState({ startDate: '', endDate: '', status: 'ALL' });
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [amountINR, setAmountINR] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [upiId, setUpiId] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const [sumData, payData, ledData] = await Promise.all([
          BrokerPayoutService.getEarningsSummary(),
          BrokerPayoutService.listPayouts(filter.status, page),
          BrokerPayoutService.getEarningsLedger({ ...filter, page }),
        ]);
        setPages(Math.max(payData?.pagination?.totalPages || 1, ledData?.pagination?.totalPages || 1));
        setSummary(sumData);
        setPayouts(payData?.payouts || []);
        setLedger(ledData?.entries || []);
      } catch (err: any) {
        Alert.alert('Error', err?.message || 'Failed to load broker earnings');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filter, page],
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRequestPayout = async () => {
    const amt = Number(amountINR);
    if (!amt || amt <= 0) {
      Alert.alert('Invalid Amount', 'Enter a valid payout amount greater than ₹0.');
      return;
    }
    if (!accountHolderName.trim()) {
      Alert.alert('Required', 'Account holder name is required.');
      return;
    }
    if (!accountNumber.trim() && !upiId.trim()) {
      Alert.alert('Required', 'Bank account number or UPI ID is required.');
      return;
    }
    setSubmitting(true);
    try {
      await BrokerPayoutService.requestPayout({
        amountINR: amt,
        idempotencyKey: requestKey.current,
        accountHolderName: accountHolderName.trim(),
        bankName: bankName.trim() || undefined,
        accountNumber: accountNumber.trim() || undefined,
        ifscCode: ifscCode.trim() || undefined,
        upiId: upiId.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      Alert.alert('Submitted', 'Payout request submitted for admin review.');
      setModalOpen(false);
      setNotes('');
      await loadAll(true);
    } catch (err: any) {
      Alert.alert('Payout Error', err?.message || 'Failed to submit payout request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = (payoutId: string, payoutNumber: string) => {
    Alert.alert('Cancel Payout', `Cancel payout request ${payoutNumber}?`, [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel',
        style: 'destructive',
        onPress: async () => {
          try {
            await BrokerPayoutService.cancelPayout(payoutId, 'Cancelled by broker');
            Alert.alert('Cancelled', 'Payout request cancelled and balance restored.');
            await loadAll(true);
          } catch (err: any) {
            Alert.alert('Error', err?.message || 'Failed to cancel payout');
          }
        },
      },
    ]);
  };

  const handleDownloadReceipt = async (payoutId: string, payoutNumber: string) => {
    try {
      const uri = await BrokerPayoutService.downloadReceiptPdf(payoutId, payoutNumber);
      Alert.alert('Saved', `Receipt PDF saved to ${uri}`);
    } catch (err: any) {
      Alert.alert('Download Error', err?.message || 'Failed to download payout receipt');
    }
  };

  if (loading && !summary) {
    return <LoadingOverlay visible message="Loading broker earnings..." />;
  }

  const wallet = summary?.wallet || {};
  const availableINR = Number(wallet.availableBalanceINR || 0);
  const minWithdrawalINR = Number(summary?.minWithdrawalINR ?? 500);
  const hasDeficit = Number(wallet.negativeCarryoverINR || 0) > 0;

  return (
    <SafeAreaView style={styles.container}>
      <Header title="My Earnings & Payouts" showBack onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadAll(true)}
            colors={[colors.primary.DEFAULT]}
          />
        }
      >
        {hasDeficit && (
          <Card style={styles.alertCard}>
            <Text style={styles.alertTitle}>
              Refund Clawback Deficit: {formatCurrency(wallet.negativeCarryoverINR)}
            </Text>
            <Text style={styles.alertBody}>
              A customer commission refund exceeded your available balance. Future earnings will automatically
              offset this deficit.
            </Text>
          </Card>
        )}

        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Wallet Overview (Excl. GST)</Text>
          <View style={styles.grid}>
            {[
              { label: 'Total Earned', val: wallet.totalEarnedINR || 0 },
              { label: 'Pending Eligibility', val: wallet.pendingEligibilityINR || 0 },
              { label: 'Available Balance', val: availableINR },
              { label: 'Pending Payout', val: wallet.pendingPayoutINR || 0 },
              { label: 'Approved Payout', val: wallet.approvedPayoutINR || 0 },
              { label: 'Total Settled', val: wallet.settledPayoutINR || 0 },
              { label: 'Refund Adjustments', val: wallet.refundAdjustmentINR || 0 },
            ].map((item) => (
              <View key={item.label} style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>{item.label}</Text>
                <Text style={styles.kpiValue}>{formatCurrency(item.val)}</Text>
              </View>
            ))}
          </View>
          <Button
            title={`Request Payout (Min ${formatCurrency(minWithdrawalINR)})`}
            variant="primary"
            disabled={availableINR <= 0 || availableINR < minWithdrawalINR || hasDeficit}
            onPress={() => {
              setAmountINR(String(Math.max(0, availableINR)));
              requestKey.current = 'request-' + Date.now() + '-' + Math.random().toString(36).slice(2);
              setModalOpen(true);
            }}
            style={{ marginTop: spacing.md }}
          />
        </Card>

        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Net earnings by deal</Text>
          {!summary?.dealBreakdown?.length && <Text>No earnings yet</Text>}
          {summary?.dealBreakdown?.map((d: any) => (
            <Text key={d.dealId}>
              {d.dealTitle} · {d.agreementNumber} · {formatCurrency(d.netINR)}
            </Text>
          ))}
          <Text style={styles.sectionTitle}>Monthly net earnings</Text>
          {summary?.monthlyAnalytics?.map((m: any) => (
            <Text key={m.month}>
              {m.month} · {formatCurrency(m.netINR)}
            </Text>
          ))}
          <Button
            title="Download statement CSV"
            onPress={() =>
              PaymentService.downloadPdfToDevice(
                '/commissions/broker/earnings/statement/csv',
                'earnings.csv',
              ).catch(() => Alert.alert('Download failed'))
            }
          />
        </Card>
        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Ledger dates and payout status</Text>
          <TextInput style={styles.input} placeholder="From YYYY-MM-DD" value={from} onChangeText={setFrom} />
          <TextInput style={styles.input} placeholder="To YYYY-MM-DD" value={to} onChangeText={setTo} />
          <ScrollView horizontal>
            {['ALL', 'REQUESTED', 'APPROVED', 'REJECTED', 'SETTLED', 'CANCELLED'].map((status) => (
              <Button
                key={status}
                variant={status === filter.status ? 'primary' : 'outline'}
                title={status}
                onPress={() => {
                  setPage(1);
                  setFilter({ startDate: from, endDate: to, status });
                }}
              />
            ))}
          </ScrollView>
          <Button
            title="Apply dates"
            onPress={() => {
              setPage(1);
              setFilter({ ...filter, startDate: from, endDate: to });
            }}
          />
          {pages > 1 && (
            <View style={styles.rowTop}>
              <Button title="Previous" disabled={page <= 1} onPress={() => setPage(page - 1)} />
              <Text>
                {page}/{pages}
              </Text>
              <Button title="Next" disabled={page >= pages} onPress={() => setPage(page + 1)} />
            </View>
          )}
        </Card>
        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Payout History</Text>
          {payouts.length === 0 ? (
            <Text style={styles.emptyText}>No payout requests submitted yet.</Text>
          ) : (
            payouts.map((p) => (
              <View key={p._id} style={styles.rowItem}>
                <View style={styles.rowTop}>
                  <Text style={styles.rowTitle}>{p.payoutNumber}</Text>
                  <Badge
                    label={p.status}
                    variant={
                      p.status === 'SETTLED' ? 'success' : p.status === 'REJECTED' ? 'danger' : 'warning'
                    }
                    size="sm"
                  />
                </View>
                <Text style={styles.rowAmount}>{formatCurrency(p.requestedAmountINR)}</Text>
                {p.settlementReference ? (
                  <Text style={styles.utrText}>UTR: {p.settlementReference}</Text>
                ) : null}
                {p.rejectionReason ? (
                  <Text style={styles.rejectText}>Reason: {p.rejectionReason}</Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  {p.status === 'REQUESTED' && (
                    <Button
                      title="Cancel Request"
                      variant="outline"
                      size="sm"
                      onPress={() => handleCancel(p._id, p.payoutNumber)}
                    />
                  )}
                  {p.status === 'SETTLED' && (
                    <Button
                      title="Receipt PDF"
                      variant="outline"
                      size="sm"
                      onPress={() => handleDownloadReceipt(p._id, p.payoutNumber)}
                    />
                  )}
                </View>
              </View>
            ))
          )}
        </Card>

        <Card style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Recent Earnings Ledger</Text>
          {ledger.length === 0 ? (
            <Text style={styles.emptyText}>No ledger entries recorded yet.</Text>
          ) : (
            ledger.slice(0, 20).map((e) => (
              <View key={e._id} style={styles.rowItem}>
                <View style={styles.rowTop}>
                  <Text style={styles.rowTitle}>{e.entryType}</Text>
                  <Text
                    style={[
                      styles.rowAmount,
                      { color: e.amountPaise < 0 ? colors.danger.DEFAULT : colors.success.DEFAULT },
                    ]}
                  >
                    {e.amountPaise < 0 ? '-' : '+'}
                    {formatCurrency(Math.abs(e.amountINR || 0))}
                  </Text>
                </View>
                <Text style={styles.metaText}>{e.description}</Text>
              </View>
            ))
          )}
        </Card>
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="fade" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Card padding="lg">
            <Text style={styles.modalTitle}>Request Broker Payout</Text>
            <Text style={styles.metaText}>Available: {formatCurrency(availableINR)}</Text>
            <TextInput
              value={amountINR}
              onChangeText={setAmountINR}
              keyboardType="numeric"
              placeholder="Amount (INR)"
              style={styles.input}
            />
            <TextInput
              value={accountHolderName}
              onChangeText={setAccountHolderName}
              placeholder="Account Holder Name *"
              style={styles.input}
            />
            <TextInput
              value={bankName}
              onChangeText={setBankName}
              placeholder="Bank Name"
              style={styles.input}
            />
            <TextInput
              value={accountNumber}
              onChangeText={setAccountNumber}
              placeholder="Account Number (stored masked)"
              style={styles.input}
            />
            <TextInput
              value={ifscCode}
              onChangeText={setIfscCode}
              placeholder="IFSC Code"
              autoCapitalize="characters"
              style={styles.input}
            />
            <TextInput
              value={upiId}
              onChangeText={setUpiId}
              placeholder="UPI ID (optional)"
              style={styles.input}
            />
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Notes (optional)"
              style={styles.input}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setModalOpen(false)}
                disabled={submitting}
                style={{ flex: 1 }}
              />
              <Button
                title={submitting ? 'Submitting...' : 'Submit'}
                variant="primary"
                onPress={handleRequestPayout}
                disabled={submitting}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: spacing.md, paddingBottom: spacing.xxl },
  sectionCard: { padding: spacing.md, marginBottom: spacing.md },
  sectionTitle: { ...typography.h3, color: colors.textPrimary, marginBottom: spacing.sm },
  alertCard: {
    padding: spacing.md,
    marginBottom: spacing.md,
    backgroundColor: '#fff1f2',
    borderColor: '#fecdd3',
    borderWidth: 1,
  },
  alertTitle: { ...typography.body2, fontWeight: '700', color: '#be123c' },
  alertBody: { ...typography.caption, color: '#9f1239', marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  kpiBox: {
    width: '48%',
    padding: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kpiLabel: { ...typography.caption, color: colors.textSecondary },
  kpiValue: { ...typography.body1, fontWeight: '700', color: colors.textPrimary, marginTop: 2 },
  rowItem: { paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowTitle: { ...typography.body2, fontWeight: '700', color: colors.textPrimary },
  rowAmount: { ...typography.body1, fontWeight: '700', color: colors.textPrimary, marginTop: 2 },
  utrText: { ...typography.caption, color: colors.success.DEFAULT, marginTop: 2 },
  rejectText: { ...typography.caption, color: colors.danger.DEFAULT, marginTop: 2 },
  metaText: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  emptyText: {
    ...typography.body2,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    marginBottom: 10,
  },
});
