import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ScrollView,
  Modal,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Header } from '../../src/components/Header';
import { EmptyState } from '../../src/components/EmptyState';
import { LoadingOverlay } from '../../src/components/LoadingOverlay';
import { Button } from '../../src/components/Button';
import { Input } from '../../src/components/Input';
import { CommissionAgreementCard } from '../../src/components/commissions/CommissionAgreementCard';
import { useCommissions } from '../../src/hooks/useCommissions';
import { useAuth } from '../../src/hooks/useAuth';
import { CrmService } from '../../src/services/crmService';
import { BrokerageDeal } from '../../src/types/crm';
import { colors, spacing, typography, borderRadius } from '../../src/theme';

const STATUS_FILTERS = [
  { label: 'All', value: 'ALL' },
  { label: 'Active', value: 'ACTIVE' },
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Pending Approval', value: 'PENDING_APPROVAL' },
  { label: 'Completed', value: 'COMPLETED' },
  { label: 'Draft', value: 'DRAFT' },
  { label: 'Cancelled', value: 'CANCELLED' },
];

export default function BrokerCommissionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const {
    agreements,
    config,
    selectedStatus,
    setSelectedStatus,
    totalExpected,
    totalEarned,
    totalReceived,
    totalPending,
    isLoading,
    isRefreshing,
    refresh,
    createAgreement,
  } = useCommissions();

  const [createVisible, setCreateVisible] = useState(false);
  const [deals, setDeals] = useState<BrokerageDeal[]>([]);
  const [selectedDealId, setSelectedDealId] = useState('');
  const [payer, setPayer] = useState<'brand' | 'investor' | 'split'>('brand');
  const [commissionType, setCommissionType] = useState<'percentage' | 'fixed'>('percentage');
  const [rateText, setRateText] = useState('5');
  const [fixedText, setFixedText] = useState('100000');
  const [submitForApproval, setSubmitForApproval] = useState(true);
  const [creating, setCreating] = useState(false);

  const canCreate = user?.role === 'broker' || user?.role === 'admin' || user?.role === 'super_admin';

  const formatCurrency = (val: number) => {
    return `₹${Math.round(val || 0).toLocaleString('en-IN')}`;
  };

  const openCreateModal = async () => {
    try {
      setRateText(String(config?.defaultCommissionRatePercent || 5));
      const pipeline = await CrmService.getPipelineDeals();
      const activeIds = new Set(
        agreements
          .filter((a) => !['CANCELLED', 'TERMINATED'].includes(a.status))
          .map((a) => a.deal?._id)
      );
      const list = (pipeline.deals || []).filter(
        (d) => !['CLOSED_LOST', 'lost_cancelled'].includes(d.stage)
      );
      setDeals(list);
      const firstOpen = list.find((d) => !activeIds.has(d._id));
      setSelectedDealId(firstOpen?._id || list[0]?._id || '');
      setCreateVisible(true);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Unable to load brokerage deals');
    }
  };

  const handleCreateAgreement = async () => {
    if (!selectedDealId) {
      Alert.alert('Validation Error', 'Please select a brokerage deal');
      return;
    }
    try {
      setCreating(true);
      await createAgreement({
        dealId: selectedDealId,
        payer,
        commissionType,
        calculationBasis: commissionType === 'fixed' ? 'fixed' : 'deal_value',
        commissionRate: commissionType === 'percentage' ? Number(rateText) : undefined,
        fixedAmount: commissionType === 'fixed' ? Number(fixedText) : undefined,
        submitForApproval,
      });
      Alert.alert('Success', 'Commission agreement created');
      setCreateVisible(false);
    } catch (err: any) {
      Alert.alert('Agreement Error', err?.message || 'Failed to create commission agreement');
    } finally {
      setCreating(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <Header
        title="Commission Ledger"
        showBack
        onBack={() => router.back()}
        rightAction={
          canCreate ? (
            <TouchableOpacity style={styles.newBtn} onPress={openCreateModal}>
              <Text style={styles.newBtnText}>+ New</Text>
            </TouchableOpacity>
          ) : undefined
        }
      />

      {/* My Earnings & Payouts Entry */}
      <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm }}>
        <TouchableOpacity
          style={{
            backgroundColor: colors.primary.DEFAULT + '12',
            borderWidth: 1,
            borderColor: colors.primary.DEFAULT + '30',
            borderRadius: 12,
            paddingVertical: 10,
            paddingHorizontal: 14,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
          onPress={() => router.push('/(broker)/earnings')}
        >
          <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary.DEFAULT }}>
            My Earnings &amp; Payout Requests
          </Text>
          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary.DEFAULT }}>View →</Text>
        </TouchableOpacity>
      </View>

      {/* Segregated Overview Ledger Banner */}
      <View style={styles.metricsContainer}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Expected</Text>
          <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
            {formatCurrency(totalExpected)}
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Earned</Text>
          <Text style={[styles.metricValue, { color: colors.primary.DEFAULT }]}>
            {formatCurrency(totalEarned)}
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Received</Text>
          <Text style={[styles.metricValue, { color: colors.success.DEFAULT }]}>
            {formatCurrency(totalReceived)}
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Pending</Text>
          <Text style={[styles.metricValue, { color: colors.warning.DEFAULT }]}>
            {formatCurrency(totalPending)}
          </Text>
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.filterScrollWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScroll}
        >
          {STATUS_FILTERS.map((f) => {
            const isSelected = selectedStatus === f.value;
            return (
              <TouchableOpacity
                key={f.value}
                style={[styles.filterChip, isSelected && styles.filterChipActive]}
                onPress={() => setSelectedStatus(f.value)}
              >
                <Text style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Agreements List */}
      {isLoading && !isRefreshing ? (
        <LoadingOverlay visible={true} message="Loading commission agreements..." />
      ) : (
        <FlatList
          data={agreements}
          keyExtractor={(item) => item._id}
          renderItem={({ item }) => (
            <CommissionAgreementCard
              agreement={item}
              onPress={() =>
                router.push({
                  pathname: '/(broker)/commission-details/[id]',
                  params: { id: item._id },
                })
              }
            />
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={refresh}
              colors={[colors.primary.DEFAULT]}
              tintColor={colors.primary.DEFAULT}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="No Commission Agreements"
              description="No commission records matching the selected status filter."
              actionLabel={canCreate ? 'Create Agreement' : 'Refresh'}
              onAction={canCreate ? openCreateModal : refresh}
            />
          }
        />
      )}

      {/* Create Commission Agreement Modal */}
      <Modal
        visible={createVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setCreateVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Text style={styles.modalTitle}>Create Commission Agreement</Text>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.fieldLabel}>Select Deal</Text>
              {deals.length === 0 ? (
                <Text style={styles.emptyDealNote}>No active deals available.</Text>
              ) : (
                deals.map((d) => {
                  const selected = selectedDealId === d._id;
                  return (
                    <TouchableOpacity
                      key={d._id}
                      style={[styles.dealOption, selected && styles.dealOptionActive]}
                      onPress={() => setSelectedDealId(d._id)}
                    >
                      <Text style={styles.dealOptionTitle}>{d.dealTitle}</Text>
                      <Text style={styles.dealOptionSub}>
                        {formatCurrency(d.dealValue)} • {d.stage}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}

              <Text style={styles.fieldLabel}>Paying Party</Text>
              <View style={styles.chipRow}>
                {(['brand', 'investor', 'split'] as const).map((p) => (
                  <TouchableOpacity
                    key={p}
                    style={[styles.filterChip, payer === p && styles.filterChipActive]}
                    onPress={() => setPayer(p)}
                  >
                    <Text style={[styles.filterChipText, payer === p && styles.filterChipTextActive]}>
                      {p.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Commission Structure</Text>
              <View style={styles.chipRow}>
                {(['percentage', 'fixed'] as const).map((t) => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.filterChip, commissionType === t && styles.filterChipActive]}
                    onPress={() => setCommissionType(t)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        commissionType === t && styles.filterChipTextActive,
                      ]}
                    >
                      {t === 'percentage' ? 'Percentage (%)' : 'Fixed INR'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {commissionType === 'percentage' ? (
                <Input
                  label="Commission Rate (%)"
                  keyboardType="decimal-pad"
                  value={rateText}
                  onChangeText={setRateText}
                />
              ) : (
                <Input
                  label="Fixed Fee Amount (INR)"
                  keyboardType="numeric"
                  value={fixedText}
                  onChangeText={setFixedText}
                />
              )}

              <TouchableOpacity
                style={styles.toggleRow}
                onPress={() => setSubmitForApproval(!submitForApproval)}
              >
                <Text style={styles.fieldLabel}>
                  {submitForApproval
                    ? '☑ Submit directly for Admin Approval'
                    : '☐ Save as Draft'}
                </Text>
              </TouchableOpacity>
            </ScrollView>

            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setCreateVisible(false)}
                style={{ flex: 1, marginRight: spacing.sm }}
              />
              <Button
                title={creating ? 'Saving...' : 'Create'}
                variant="primary"
                loading={creating}
                onPress={handleCreateAgreement}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  newBtn: {
    backgroundColor: colors.primary.DEFAULT,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: borderRadius.md,
  },
  newBtnText: {
    ...typography.captionBold,
    color: '#FFFFFF',
  },
  metricsContainer: {
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  metricCard: {
    flex: 1,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  metricLabel: {
    ...typography.caption,
    fontSize: 10,
    color: colors.textSecondary,
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  metricValue: {
    ...typography.body2,
    fontWeight: '700',
  },
  filterScrollWrapper: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  filterScroll: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: borderRadius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.xs,
  },
  filterChipActive: {
    backgroundColor: colors.primary.DEFAULT,
    borderColor: colors.primary.DEFAULT,
  },
  filterChipText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: colors.surface,
  },
  listContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.lg,
  },
  modalTitle: {
    ...typography.h3,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  fieldLabel: {
    ...typography.captionBold,
    color: colors.textPrimary,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  dealOption: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.xs,
  },
  dealOptionActive: {
    borderColor: colors.primary.DEFAULT,
    backgroundColor: colors.primary.DEFAULT + '12',
  },
  dealOptionTitle: {
    ...typography.body2,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  dealOptionSub: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  emptyDealNote: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingVertical: spacing.sm,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: spacing.xs,
  },
  toggleRow: {
    marginVertical: spacing.sm,
  },
  modalActions: {
    flexDirection: 'row',
    marginTop: spacing.md,
  },
});
