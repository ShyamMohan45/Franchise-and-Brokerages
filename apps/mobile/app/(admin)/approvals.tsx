import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Alert,
  TextInput,
  ScrollView,
  Modal,
  Pressable,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../../src/components/Header';
import { RoleGuard } from '../../src/components/RoleGuard';
import { EmptyState } from '../../src/components/EmptyState';
import { LoadingOverlay } from '../../src/components/LoadingOverlay';
import { Card } from '../../src/components/Card';
import { Badge } from '../../src/components/Badge';
import { PendingApprovalCard } from '../../src/components/admin/PendingApprovalCard';
import { AdminService } from '../../src/services/adminService';
import { AdminBusinessItem, AdminFranchiseItem } from '../../src/types/admin';
import { colors, spacing, typography, borderRadius } from '../../src/theme';

const STATUS_FILTERS = [
  { id: 'All', label: 'All' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'SUBMITTED', label: 'Submitted' },
  { id: 'UNDER_REVIEW', label: 'Corrections' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'PUBLISHED', label: 'Published' },
  { id: 'REJECTED', label: 'Rejected' },
];

export default function AdminApprovalsScreen() {
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<'businesses' | 'franchises'>('franchises');
  const [businesses, setBusinesses] = useState<AdminBusinessItem[]>([]);
  const [franchises, setFranchises] = useState<AdminFranchiseItem[]>([]);
  const [pendingFranchisesCount, setPendingFranchisesCount] = useState(0);
  const [franchiseStatusFilter, setFranchiseStatusFilter] = useState('All');
  const [franchiseSearch, setFranchiseSearch] = useState('');
  const [franchiseSearchApplied, setFranchiseSearchApplied] = useState('');
  const [franchisePage, setFranchisePage] = useState(1);
  const [franchiseTotalPages, setFranchiseTotalPages] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [reasonModal, setReasonModal] = useState<{
    listing: AdminFranchiseItem;
    mode: 'REJECT' | 'REQUEST_CORRECTIONS';
  } | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const fetchQueue = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      try {
        const [bizData, franchiseRes] = await Promise.all([
          AdminService.getBusinesses(),
          AdminService.getFranchises({
            page: franchisePage,
            limit: 15,
            status: franchiseStatusFilter,
            search: franchiseSearchApplied,
          }),
        ]);
        setBusinesses(bizData);
        setFranchises(franchiseRes.listings);
        setPendingFranchisesCount(franchiseRes.meta.pendingCount);
        setFranchiseTotalPages(Math.max(1, franchiseRes.meta.totalPages));
      } catch (err: any) {
        Alert.alert('Error', err?.message || 'Failed to load approval queue');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [franchisePage, franchiseStatusFilter, franchiseSearchApplied]
  );

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const handleApproveBusiness = (item: AdminBusinessItem) => {
    Alert.alert(
      'Approve Verification',
      `Are you sure you want to approve "${item.companyName || item.brandName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve',
          style: 'default',
          onPress: async () => {
            try {
              const updated = await AdminService.updateBusinessStatus(
                item._id,
                'approved',
                'Verified and approved by platform administration'
              );
              setBusinesses((prev) => prev.map((b) => (b._id === item._id ? updated : b)));
              Alert.alert('Success', 'Business approved successfully');
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Could not approve business');
            }
          },
        },
      ]
    );
  };

  const handleRejectBusiness = (item: AdminBusinessItem) => {
    Alert.alert(
      'Reject Verification',
      `Are you sure you want to reject "${item.companyName || item.brandName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reject',
          style: 'destructive',
          onPress: async () => {
            try {
              const updated = await AdminService.updateBusinessStatus(
                item._id,
                'rejected',
                'Documents or verification details do not satisfy platform requirements'
              );
              setBusinesses((prev) => prev.map((b) => (b._id === item._id ? updated : b)));
              Alert.alert('Rejected', 'Business application marked as rejected');
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Could not reject business');
            }
          },
        },
      ]
    );
  };

  const confirmFranchiseApprove = (item: AdminFranchiseItem, publishImmediately: boolean) => {
    Alert.alert(
      publishImmediately ? 'Approve & Publish Listing' : 'Approve Listing Only',
      publishImmediately
        ? `Approve "${item.opportunityTitle || item.brandName}" and publish it immediately to the live marketplace?`
        : `Approve "${item.opportunityTitle || item.brandName}" without publishing yet?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: publishImmediately ? 'Approve & Publish' : 'Approve Only',
          onPress: async () => {
            try {
              await AdminService.reviewFranchiseOpportunity(item._id, {
                action: 'APPROVE',
                publishImmediately,
              });
              Alert.alert(
                'Success',
                publishImmediately
                  ? 'Franchise listing approved and published to marketplace.'
                  : 'Franchise listing approved.'
              );
              await fetchQueue(true);
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to approve franchise listing');
            }
          },
        },
      ]
    );
  };

  const confirmFranchisePublishNow = (item: AdminFranchiseItem) => {
    Alert.alert(
      'Publish Approved Listing',
      `Make "${item.opportunityTitle || item.brandName}" visible on the investor marketplace now?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Publish Now',
          onPress: async () => {
            try {
              await AdminService.publishFranchiseOpportunity(item._id);
              Alert.alert('Published', 'Franchise listing is now live on the marketplace.');
              await fetchQueue(true);
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to publish franchise listing');
            }
          },
        },
      ]
    );
  };

  const openReasonModal = (
    listing: AdminFranchiseItem,
    mode: 'REJECT' | 'REQUEST_CORRECTIONS'
  ) => {
    setReasonModal({ listing, mode });
    setReasonText('');
  };

  const submitReasonModal = async () => {
    if (!reasonModal) return;
    const trimmed = reasonText.trim();
    if (!trimmed) {
      Alert.alert(
        'Reason Required',
        reasonModal.mode === 'REJECT'
          ? 'Please enter a rejection reason.'
          : 'Please enter correction notes for the franchisor.'
      );
      return;
    }

    setActionBusy(true);
    try {
      await AdminService.reviewFranchiseOpportunity(reasonModal.listing._id, {
        action: reasonModal.mode,
        ...(reasonModal.mode === 'REJECT'
          ? { rejectionReason: trimmed }
          : { correctionNotes: trimmed }),
      });
      setReasonModal(null);
      setReasonText('');
      Alert.alert(
        'Updated',
        reasonModal.mode === 'REJECT'
          ? 'Franchise listing rejected.'
          : 'Correction request sent to franchisor.'
      );
      await fetchQueue(true);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to submit review feedback');
    } finally {
      setActionBusy(false);
    }
  };

  const toggleFeaturedListing = async (item: AdminFranchiseItem) => {
    try {
      await AdminService.updateFranchiseListingStatus(item._id, undefined, !item.isFeatured);
      await fetchQueue(true);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not update featured status');
    }
  };

  // Filter pending brand profiles
  const pendingBusinessItems = businesses.filter((b) =>
    ['under_review', 'action_required', 'submitted', 'UNDER_REVIEW', 'SUBMITTED'].includes(
      b.approvalStatus
    )
  );

  const getListingBadgeVariant = (status: string): 'success' | 'danger' | 'gold' | 'neutral' => {
    const s = String(status || '').toUpperCase();
    if (s === 'PUBLISHED' || s === 'APPROVED') return 'success';
    if (s === 'REJECTED') return 'danger';
    if (s === 'SUBMITTED' || s === 'UNDER_REVIEW' || s === 'PENDING_APPROVAL') return 'gold';
    return 'neutral';
  };

  const renderFranchiseCard = ({ item }: { item: AdminFranchiseItem }) => {
    const statusUpper = String(item.status || 'DRAFT').toUpperCase();
    const isPublished = statusUpper === 'PUBLISHED';
    const isApproved = statusUpper === 'APPROVED';
    const isRejected = statusUpper === 'REJECTED';
    const isDraft = statusUpper === 'DRAFT';
    const isArchived = statusUpper === 'ARCHIVED';
    const brandStatus = String(item.business?.approvalStatus || 'unknown');
    const isBrandApproved = ['approved', 'APPROVED'].includes(brandStatus);
    const canReview = !isDraft && !isArchived && !isPublished;

    return (
      <Card style={styles.card} padding="md">
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleCol}>
            <Text style={styles.brandLabel}>{item.brandName} • {item.category}</Text>
            <Text style={styles.listingTitle} numberOfLines={2}>
              {item.opportunityTitle || item.tagline || 'Franchise Opportunity'}
            </Text>
          </View>
          <Badge
            label={statusUpper.replace(/_/g, ' ')}
            variant={getListingBadgeVariant(item.status)}
            size="sm"
          />
        </View>

        <View style={styles.metaBlock}>
          <Text style={styles.metaText}>
            Brand: {item.business?.businessName || item.brandName} (KYC: {brandStatus.toUpperCase()})
          </Text>
          <Text style={styles.metaText}>
            Owner: {item.ownerUser?.fullName || 'Franchisor'} ({item.ownerUser?.email || 'N/A'})
          </Text>
          <Text style={styles.metaText}>
            Investment: ₹{((item.totalInvestmentMin || 0) / 100000).toFixed(1)}L – ₹
            {((item.totalInvestmentMax || 0) / 100000).toFixed(1)}L • Fee: ₹
            {((item.initialFranchiseFee || 0) / 100000).toFixed(1)}L • Royalty: {item.royaltyPercentage ?? 0}%
          </Text>
        </View>

        {!isBrandApproved && (
          <View style={styles.warningBanner}>
            <Ionicons name="warning-outline" size={15} color="#B45309" />
            <Text style={styles.warningBannerText}>
              Brand profile must be approved before approving or publishing this listing.
            </Text>
          </View>
        )}

        {item.rejectionReason ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>Rejection: {item.rejectionReason}</Text>
          </View>
        ) : null}

        {item.correctionNotes ? (
          <View style={styles.warningBanner}>
            <Text style={styles.warningBannerText}>Corrections: {item.correctionNotes}</Text>
          </View>
        ) : null}

        <View style={styles.actionsWrap}>
          {canReview && !isApproved && (
            <>
              <Pressable
                style={[styles.actionBtn, styles.approveOnlyBtn]}
                onPress={() => confirmFranchiseApprove(item, false)}
              >
                <Text style={styles.approveText}>Approve Only</Text>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, styles.approvePublishBtn]}
                onPress={() => confirmFranchiseApprove(item, true)}
              >
                <Text style={styles.approveText}>Approve & Publish</Text>
              </Pressable>
            </>
          )}

          {isApproved && (
            <Pressable
              style={[styles.actionBtn, styles.approvePublishBtn]}
              onPress={() => confirmFranchisePublishNow(item)}
            >
              <Text style={styles.approveText}>Publish Now</Text>
            </Pressable>
          )}

          {canReview && (
            <Pressable
              style={[styles.actionBtn, styles.correctionBtn]}
              onPress={() => openReasonModal(item, 'REQUEST_CORRECTIONS')}
            >
              <Text style={styles.correctionText}>Corrections</Text>
            </Pressable>
          )}

          {canReview && !isRejected && (
            <Pressable
              style={[styles.actionBtn, styles.rejectBtn]}
              onPress={() => openReasonModal(item, 'REJECT')}
            >
              <Text style={styles.rejectText}>Reject</Text>
            </Pressable>
          )}

          {isPublished && (
            <Pressable
              style={[styles.actionBtn, styles.correctionBtn]}
              onPress={() => toggleFeaturedListing(item)}
            >
              <Text style={styles.correctionText}>
                {item.isFeatured ? 'Unfeature' : 'Feature Listing'}
              </Text>
            </Pressable>
          )}
        </View>
      </Card>
    );
  };

  return (
    <RoleGuard allowedRoles={['admin', 'super_admin']}>
    <SafeAreaView style={styles.container}>
      <Header
        title="Approvals & Compliance"
        subtitle={`${pendingFranchisesCount} listings • ${pendingBusinessItems.length} brands pending`}
        showBack
        onBack={() => router.back()}
      />

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'franchises' && styles.tabActive]}
          onPress={() => setActiveTab('franchises')}
        >
          <Text style={[styles.tabText, activeTab === 'franchises' && styles.tabTextActive]}>
            Franchise Listings ({pendingFranchisesCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'businesses' && styles.tabActive]}
          onPress={() => setActiveTab('businesses')}
        >
          <Text style={[styles.tabText, activeTab === 'businesses' && styles.tabTextActive]}>
            Brand Profiles ({pendingBusinessItems.length})
          </Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'franchises' && (
        <View style={styles.filterSection}>
          <View style={styles.searchRow}>
            <TextInput
              style={styles.searchInput}
              placeholder="Search brand or opportunity title..."
              placeholderTextColor={colors.textSecondary}
              value={franchiseSearch}
              onChangeText={setFranchiseSearch}
              onSubmitEditing={() => {
                setFranchisePage(1);
                setFranchiseSearchApplied(franchiseSearch);
              }}
              returnKeyType="search"
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={() => {
                setFranchisePage(1);
                setFranchiseSearchApplied(franchiseSearch);
              }}
            >
              <Ionicons name="search" size={16} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {STATUS_FILTERS.map((f) => {
              const active = franchiseStatusFilter === f.id;
              return (
                <TouchableOpacity
                  key={f.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => {
                    setFranchiseStatusFilter(f.id);
                    setFranchisePage(1);
                  }}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {f.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Content */}
      {isLoading && !isRefreshing ? (
        <LoadingOverlay visible={true} message="Loading approval queue..." />
      ) : activeTab === 'franchises' ? (
        <FlatList
          data={franchises}
          keyExtractor={(item) => item._id}
          renderItem={renderFranchiseCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchQueue(true)}
              colors={[colors.primary.DEFAULT]}
              tintColor={colors.primary.DEFAULT}
            />
          }
          ListFooterComponent={
            franchiseTotalPages > 1 ? (
              <View style={styles.paginationRow}>
                <TouchableOpacity
                  disabled={franchisePage <= 1}
                  onPress={() => setFranchisePage((p) => Math.max(1, p - 1))}
                  style={[styles.pageBtn, franchisePage <= 1 && styles.pageBtnDisabled]}
                >
                  <Text style={styles.pageBtnText}>Previous</Text>
                </TouchableOpacity>
                <Text style={styles.pageInfo}>
                  Page {franchisePage} / {franchiseTotalPages}
                </Text>
                <TouchableOpacity
                  disabled={franchisePage >= franchiseTotalPages}
                  onPress={() => setFranchisePage((p) => Math.min(franchiseTotalPages, p + 1))}
                  style={[
                    styles.pageBtn,
                    franchisePage >= franchiseTotalPages && styles.pageBtnDisabled,
                  ]}
                >
                  <Text style={styles.pageBtnText}>Next</Text>
                </TouchableOpacity>
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              title="No Franchise Listings"
              description="No franchise opportunities match the selected review filter."
              actionLabel="Refresh"
              onAction={() => fetchQueue(true)}
            />
          }
        />
      ) : (
        <FlatList
          data={pendingBusinessItems.length > 0 ? pendingBusinessItems : businesses}
          keyExtractor={(item) => item._id}
          renderItem={({ item }) => (
            <PendingApprovalCard
              business={item}
              onApprove={() => handleApproveBusiness(item)}
              onReject={() => handleRejectBusiness(item)}
            />
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchQueue(true)}
              colors={[colors.primary.DEFAULT]}
              tintColor={colors.primary.DEFAULT}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="Queue Clear"
              description="No brand applications are currently pending administrative review."
              actionLabel="Refresh"
              onAction={() => fetchQueue(true)}
            />
          }
        />
      )}

      {/* Rejection / Correction Reason Modal */}
      <Modal
        visible={Boolean(reasonModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setReasonModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {reasonModal?.mode === 'REJECT'
                ? 'Reject Franchise Listing'
                : 'Request Listing Corrections'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {reasonModal?.listing.brandName} —{' '}
              {reasonModal?.listing.opportunityTitle || 'Franchise Opportunity'}
            </Text>
            <TextInput
              style={styles.modalInput}
              multiline
              numberOfLines={4}
              placeholder={
                reasonModal?.mode === 'REJECT'
                  ? 'Enter mandatory rejection reason...'
                  : 'Enter specific correction notes for the franchisor...'
              }
              placeholderTextColor={colors.textSecondary}
              value={reasonText}
              onChangeText={setReasonText}
              textAlignVertical="top"
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                disabled={actionBusy}
                onPress={() => setReasonModal(null)}
                style={styles.modalCancelBtn}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={actionBusy}
                onPress={submitReasonModal}
                style={[
                  styles.modalSubmitBtn,
                  reasonModal?.mode === 'REJECT' && styles.modalRejectSubmitBtn,
                ]}
              >
                <Text style={styles.modalSubmitText}>
                  {actionBusy
                    ? 'Submitting...'
                    : reasonModal?.mode === 'REJECT'
                    ? 'Confirm Reject'
                    : 'Send Corrections'}
                </Text>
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
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  tabContainer: {
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  tab: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: {
    borderBottomColor: colors.primary.DEFAULT,
  },
  tabText: {
    ...typography.body2,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: colors.primary.DEFAULT,
  },
  filterSection: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  searchRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    alignItems: 'center',
  },
  searchInput: {
    flex: 1,
    height: 38,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    fontSize: 13,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  searchBtn: {
    height: 38,
    width: 38,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primary.DEFAULT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  chipActive: {
    backgroundColor: colors.primary.DEFAULT,
    borderColor: colors.primary.DEFAULT,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    marginBottom: spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  cardTitleCol: {
    flex: 1,
  },
  brandLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary.DEFAULT,
    textTransform: 'uppercase',
  },
  listingTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    fontSize: 15,
    marginTop: 2,
  },
  metaBlock: {
    marginVertical: spacing.xs,
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  metaText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.xs,
    marginTop: spacing.xs,
  },
  warningBannerText: {
    flex: 1,
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },
  errorBanner: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.xs,
    marginTop: spacing.xs,
  },
  errorBannerText: {
    fontSize: 11,
    color: '#991B1B',
    fontWeight: '600',
  },
  actionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
  },
  approveOnlyBtn: {
    backgroundColor: '#0D9488',
  },
  approvePublishBtn: {
    backgroundColor: '#059669',
  },
  approveText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  correctionBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  correctionText: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '700',
  },
  rejectBtn: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  rejectText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
  },
  paginationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  pageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pageBtnDisabled: {
    opacity: 0.45,
  },
  pageBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  pageInfo: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  modalTitle: {
    ...typography.bodyBold,
    fontSize: 17,
    color: colors.textPrimary,
  },
  modalSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  modalInput: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    fontSize: 13,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: borderRadius.md,
    backgroundColor: colors.surfaceSubtle,
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modalSubmitBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: borderRadius.md,
    backgroundColor: '#D97706',
  },
  modalRejectSubmitBtn: {
    backgroundColor: '#DC2626',
  },
  modalSubmitText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
