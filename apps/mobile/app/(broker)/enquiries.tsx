import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { colors, typography, spacing, borderRadius } from '../../src/theme';
import { Header, Card, Badge, EmptyState, RoleGuard } from '../../src/components';
import { useEnquiries } from '../../src/hooks/useEnquiries';
import { EnquiryService } from '../../src/services/enquiryService';
import { IntroductionService } from '../../src/services/introductionService';
import { formatCurrencyINR } from '../../src/components/marketplace';
import { FranchiseApplication } from '../../src/types/enquiry';

export default function BrokerEnquiriesScreen() {
  const router = useRouter();
  const { enquiries, isLoading, isRefreshing, error, refresh } = useEnquiries('broker');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleMarkVetted = async (item: FranchiseApplication) => {
    try {
      setBusyId(item._id);
      await EnquiryService.updateApplicationStatus(
        item._id,
        'vetted_by_broker',
        'Vetted by assigned broker on mobile desk'
      );
      Alert.alert('Updated', `Enquiry ${item.referenceNumber} marked as vetted.`);
      await refresh();
    } catch (err: any) {
      Alert.alert('Update Error', err.message || 'Failed to update enquiry.');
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

  const renderItem = ({ item }: { item: FranchiseApplication }) => {
    const investorName =
      typeof item.investorUser === 'object'
        ? item.investorUser?.isMasked
          ? item.investorUser?.anonymizedId || 'Masked Candidate'
          : item.investorUser?.fullName || 'Investor'
        : 'Investor';
    const intro = item.introductionSummary;
    const room = item.dealRoomSummary;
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
            <Text style={styles.detailLabel}>Introduction:</Text>
            <Text style={styles.detailValue}>{intro ? `${intro.referenceNumber} (${intro.status})` : 'Not Requested'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Brokerage Deal:</Text>
            <Text style={styles.detailValue}>{deal ? deal.stage : 'Pending Deal Room'}</Text>
          </View>
        </View>

        <View style={styles.actionsWrap}>
          {item.status !== 'vetted_by_broker' && item.status !== 'rejected' && item.status !== 'approved_for_deal' ? (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionNeutral]}
              onPress={() => handleMarkVetted(item)}
              disabled={busyId === item._id}
            >
              <Text style={styles.actionNeutralText}>Mark Vetted</Text>
            </TouchableOpacity>
          ) : null}

          {item.dealRoomEligible && !room?._id && intro?._id ? (
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionPrimary]}
              onPress={() => handleOpenDealRoom(intro._id)}
              disabled={busyId === intro._id}
            >
              <Text style={styles.actionPrimaryText}>Open Deal Room</Text>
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
    <RoleGuard allowedRoles={['broker', 'admin', 'super_admin']}>
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Assigned Enquiries"
          subtitle="Brokerage Pipeline Queue"
          showBack
          onBack={() => router.back()}
        />
        {isLoading && !isRefreshing ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
          </View>
        ) : (
          <FlatList
            data={enquiries}
            keyExtractor={(item) => item._id}
            renderItem={renderItem}
            refreshing={isRefreshing}
            onRefresh={refresh}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <EmptyState
                title="No Assigned Enquiries"
                description={error || 'Enquiries assigned to you by Administration appear here.'}
                icon="briefcase"
              />
            }
          />
        )}
      </SafeAreaView>
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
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
  actionNeutral: { backgroundColor: colors.slate[100], borderColor: colors.slate[200] },
  actionNeutralText: { ...typography.caption, fontWeight: '700', color: colors.slate[700] },
  actionPrimary: { backgroundColor: '#059669', borderColor: '#059669' },
  actionPrimaryText: { ...typography.caption, fontWeight: '700', color: '#FFFFFF' },
  actionIndigo: { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' },
  actionIndigoText: { ...typography.caption, fontWeight: '700', color: '#3730A3' },
});
