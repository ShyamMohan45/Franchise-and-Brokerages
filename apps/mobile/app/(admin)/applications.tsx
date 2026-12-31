import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../src/theme';
import { Header, Card, Badge, EmptyState, RoleGuard } from '../../src/components';
import { EnquiryService } from '../../src/services/enquiryService';
import { IntroductionService } from '../../src/services/introductionService';
import { formatCurrencyINR } from '../../src/components/marketplace';
import { ActiveBrokerOption, FranchiseApplication } from '../../src/types/enquiry';

export default function AdminApplicationsScreen() {
  const router = useRouter();
  const [applications, setApplications] = useState<FranchiseApplication[]>([]);
  const [brokers, setBrokers] = useState<ActiveBrokerOption[]>([]);
  const [search, setSearch] = useState('');
  const [assignedFilter, setAssignedFilter] = useState<'all' | 'unassigned' | 'assigned'>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assignModalApp, setAssignModalApp] = useState<FranchiseApplication | null>(null);

  const loadData = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    else setIsLoading(true);
    try {
      const [appsRes, brokersList] = await Promise.all([
        EnquiryService.getAdminApplications({
          assigned: assignedFilter,
          search: search.trim() || undefined,
          limit: 30,
        }),
        EnquiryService.getActiveBrokers(),
      ]);
      setApplications(appsRes.data);
      setBrokers(brokersList);
    } catch (err: any) {
      Alert.alert('Load Error', err.message || 'Failed to load applications pipeline.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [assignedFilter, search]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const handleSelectBroker = async (broker: ActiveBrokerOption) => {
    if (!assignModalApp) return;
    try {
      setBusyId(assignModalApp._id);
      await EnquiryService.assignBroker(
        'application',
        assignModalApp._id,
        broker._id,
        `Assigned from Admin mobile desk`
      );
      setAssignModalApp(null);
      Alert.alert('Broker Assigned', `${broker.fullName} assigned across linked workflow records.`);
      await loadData(true);
    } catch (err: any) {
      Alert.alert('Assignment Error', err.message || 'Failed to assign broker.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenDealRoom = async (introId: string) => {
    try {
      setBusyId(introId);
      const res = await IntroductionService.createDealRoom(introId);
      const roomId = res.dealRoom?._id;
      await loadData(true);
      if (roomId) {
        router.push(`/(deal-room)/${roomId}` as any);
      }
    } catch (err: any) {
      Alert.alert('Deal Room Error', err.message || 'Unable to open Deal Room.');
    } finally {
      setBusyId(null);
    }
  };

  const renderItem = ({ item }: { item: FranchiseApplication }) => {
    const investorName =
      typeof item.investorUser === 'object'
        ? item.investorUser?.fullName || item.investorUser?.anonymizedId || 'Investor'
        : 'Investor';
    const intro = item.introductionSummary;
    const room = item.dealRoomSummary;
    const lead = item.leadSummary;
    const deal = item.dealSummary;

    return (
      <Card style={styles.card} padding="md">
        <View style={styles.cardHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandTitle}>
              {item.franchise?.brandName || item.brandName} • {item.proposedLocationCity}
            </Text>
            <Text style={styles.refNumber}>
              {item.referenceNumber} • {investorName}
            </Text>
          </View>
          <Badge
            label={(item.unifiedStatus || item.status).toUpperCase()}
            variant={item.status === 'rejected' ? 'danger' : room ? 'success' : 'primary'}
            size="sm"
          />
        </View>

        <View style={styles.detailsBox}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Budget:</Text>
            <Text style={styles.detailHighlight}>{formatCurrencyINR(item.investmentBudget)}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>CRM Lead:</Text>
            <Text style={styles.detailValue}>
              {lead
                ? `${lead.status}${lead.qualificationStatus ? ` (${lead.qualificationStatus})` : ''}`
                : 'Pending Link'}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Introduction:</Text>
            <Text style={styles.detailValue}>{intro ? `${intro.referenceNumber} (${intro.status})` : 'Not Requested'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Brokerage Deal:</Text>
            <Text style={styles.detailValue}>
              {deal
                ? `${deal.stage} (${
                    deal.dealValue === null || deal.dealValue === undefined
                      ? 'Not Recorded'
                      : formatCurrencyINR(deal.dealValue)
                  })`
                : 'Not Converted'}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Deal Room:</Text>
            <Text style={styles.detailValue}>{room?.stage ? room.stage.replace(/_/g, ' ') : 'Not Opened'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Assigned Broker:</Text>
            <Text style={styles.detailValue}>{item.assignedBroker?.fullName || 'Unassigned'}</Text>
          </View>
        </View>

        <View style={styles.actionsWrap}>
          {deal?.stage === 'CLOSED_WON' || deal?.stage === 'deal_closed' || room?.stage === 'deal_finalized' ? (
            <View style={[styles.actionBtn, { backgroundColor: '#F1F5F9', borderColor: '#CBD5E1', borderWidth: 1 }]}>
              <Text style={[styles.detailLabel, { fontWeight: '600' }]}>Broker Locked (Finalized)</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionPrimary]}
              onPress={() => setAssignModalApp(item)}
              disabled={busyId === item._id}
            >
              <Text style={styles.actionPrimaryText}>
                {item.assignedBroker ? 'Reassign Broker' : 'Assign Broker'}
              </Text>
            </TouchableOpacity>
          )}

          {item.dealRoomEligible && !room?._id && intro?._id ? (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionIndigo]}
              onPress={() => handleOpenDealRoom(intro._id)}
              disabled={busyId === intro._id}
            >
              <Text style={styles.actionIndigoText}>Initialize Deal Room</Text>
            </TouchableOpacity>
          ) : null}

          {room?._id ? (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionIndigo]}
              onPress={() => router.push(`/(deal-room)/${room._id}` as any)}
            >
              <Text style={styles.actionIndigoText}>Enter Deal Room</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </Card>
    );
  };

  return (
    <RoleGuard allowedRoles={['admin', 'super_admin']}>
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Applications & Brokers"
          subtitle="Pipeline & Assignment Control"
          showBack
          onBack={() => router.back()}
        />

        <View style={styles.filterBar}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search ref #, brand, or city..."
            style={styles.searchInput}
          />
          <View style={styles.chipsRow}>
            {(['all', 'unassigned', 'assigned'] as const).map((f) => (
              <TouchableOpacity
                key={f}
                style={[styles.chip, assignedFilter === f && styles.chipActive]}
                onPress={() => setAssignedFilter(f)}
              >
                <Text style={[styles.chipText, assignedFilter === f && styles.chipTextActive]}>
                  {f.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {isLoading && !isRefreshing ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
          </View>
        ) : (
          <FlatList
            data={applications}
            keyExtractor={(item) => item._id}
            renderItem={renderItem}
            refreshing={isRefreshing}
            onRefresh={() => loadData(true)}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <EmptyState
                title="No Applications Found"
                description="No franchise applications match the active filter."
                icon="document-text"
              />
            }
          />
        )}

        <Modal
          visible={Boolean(assignModalApp)}
          transparent
          animationType="slide"
          onRequestClose={() => setAssignModalApp(null)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Assign Active Broker</Text>
                <TouchableOpacity onPress={() => setAssignModalApp(null)}>
                  <Ionicons name="close" size={22} color={colors.slate[500]} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.detailLabel, { marginBottom: spacing.sm }]}>
                Enquiry: {assignModalApp?.referenceNumber}
              </Text>
              {brokers.length === 0 ? (
                <Text style={styles.detailValue}>No active licensed brokers found.</Text>
              ) : (
                brokers.map((b) => (
                  <TouchableOpacity
                    key={b._id}
                    style={styles.brokerOption}
                    onPress={() => handleSelectBroker(b)}
                  >
                    <Text style={styles.brandTitle}>{b.fullName}</Text>
                    <Text style={styles.refNumber}>{b.email}</Text>
                  </TouchableOpacity>
                ))
              )}
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  filterBar: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs },
  searchInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.slate[200],
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    fontSize: 13,
  },
  chipsRow: { flexDirection: 'row', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
    borderColor: colors.slate[200],
    backgroundColor: '#FFFFFF',
  },
  chipActive: { backgroundColor: colors.navy[900], borderColor: colors.navy[900] },
  chipText: { ...typography.caption, fontWeight: '700', color: colors.slate[600] },
  chipTextActive: { color: '#FFFFFF' },
  listContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing['3xl'] },
  card: { marginBottom: spacing.md },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
    paddingBottom: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.slate[100],
  },
  brandTitle: { ...typography.bodyBold, color: colors.navy[900] },
  refNumber: { ...typography.caption, color: colors.slate[500], marginTop: 1 },
  detailsBox: { gap: spacing.xs },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between' },
  detailLabel: { ...typography.caption, color: colors.slate[500] },
  detailValue: { ...typography.caption, fontWeight: '600', color: colors.navy[900] },
  detailHighlight: { ...typography.captionBold, color: colors.primary.DEFAULT },
  actionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  actionBtn: { paddingHorizontal: spacing.sm + 2, paddingVertical: 6, borderRadius: borderRadius.sm, borderWidth: 1 },
  actionPrimary: { backgroundColor: colors.navy[900], borderColor: colors.navy[900] },
  actionPrimaryText: { ...typography.caption, fontWeight: '700', color: '#FFFFFF' },
  actionIndigo: { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' },
  actionIndigoText: { ...typography.caption, fontWeight: '700', color: '#3730A3' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: spacing.lg },
  modalCard: { backgroundColor: '#FFFFFF', borderRadius: borderRadius.lg, padding: spacing.lg },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { ...typography.bodyBold, fontSize: 17, color: colors.navy[900] },
  brokerOption: {
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.slate[100],
  },
});
