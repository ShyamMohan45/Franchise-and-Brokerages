import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Modal,
  Alert,
  ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../../src/components/Header';
import { RoleGuard } from '../../src/components/RoleGuard';
import { Input } from '../../src/components/Input';
import { Button } from '../../src/components/Button';
import { Card } from '../../src/components/Card';
import { EmptyState } from '../../src/components/EmptyState';
import { LoadingOverlay } from '../../src/components/LoadingOverlay';
import { UserRowCard } from '../../src/components/admin/UserRowCard';
import { AdminService } from '../../src/services/adminService';
import { AdminUserItem } from '../../src/types/admin';
import { useAuth } from '../../src/hooks/useAuth';
import { colors, spacing, typography, borderRadius } from '../../src/theme';

const ROLE_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Investors', value: 'investor' },
  { label: 'Brands', value: 'brand_owner' },
  { label: 'Brokers', value: 'broker' },
  { label: 'Admins', value: 'admin' },
];

const AVAILABLE_ROLES = ['investor', 'brand_owner', 'broker', 'admin', 'super_admin'];
const AVAILABLE_STATUSES = ['active', 'pending_verification', 'suspended'];

export default function AdminUsersScreen() {
  const router = useRouter();
  const { user: currentUser } = useAuth();
  const insets = useSafeAreaInsets();

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [selectedRole, setSelectedRole] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Edit User Modal State
  const [selectedUser, setSelectedUser] = useState<AdminUserItem | null>(null);
  const [modalRole, setModalRole] = useState('');
  const [modalStatus, setModalStatus] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);

  // Provision Broker Modal State (Super Admin only)
  const [isBrokerModalOpen, setIsBrokerModalOpen] = useState(false);
  const [brokerName, setBrokerName] = useState('');
  const [brokerEmail, setBrokerEmail] = useState('');
  const [brokerPhone, setBrokerPhone] = useState('');
  const [brokerStatus, setBrokerStatus] = useState<'active' | 'pending_verification' | 'suspended'>('active');
  const [brokerSetupMode, setBrokerSetupMode] = useState<'invite' | 'password'>('invite');
  const [brokerPassword, setBrokerPassword] = useState('');
  const [isCreatingBroker, setIsCreatingBroker] = useState(false);

  const fetchUsers = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      try {
        const res = await AdminService.getUsers({
          role: selectedRole || undefined,
          search: searchQuery.trim() || undefined,
        });
        setUsers(res.users);
      } catch (err: any) {
        Alert.alert('Error', err?.message || 'Failed to load users');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [selectedRole, searchQuery]
  );

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const handleOpenEdit = (user: AdminUserItem) => {
    setSelectedUser(user);
    setModalRole(user.role);
    setModalStatus(user.status);
  };

  const handleSaveUser = async () => {
    if (!selectedUser) return;
    if (currentUser?.role !== 'super_admin') {
      Alert.alert(
        'Permission Denied',
        'Only Super Administrators have permission to modify user roles and statuses.'
      );
      return;
    }

    setIsUpdating(true);
    try {
      const updated = await AdminService.updateUserRoleAndStatus(selectedUser._id, {
        role: modalRole,
        status: modalStatus,
      });

      setUsers((prev) =>
        prev.map((u) => (u._id === selectedUser._id ? updated : u))
      );
      Alert.alert('Success', 'User profile updated successfully');
      setSelectedUser(null);
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Could not update user');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCreateBroker = async () => {
    if (currentUser?.role !== 'super_admin') {
      Alert.alert('Permission Denied', 'Only Super Administrators can provision broker accounts.');
      return;
    }
    if (brokerName.trim().length < 2 || !brokerEmail.trim() || !brokerPhone.trim()) {
      Alert.alert('Validation Error', 'Full name, email address, and phone number are required.');
      return;
    }
    if (brokerSetupMode === 'password' && brokerPassword.length < 8) {
      Alert.alert('Validation Error', 'Initial password must be at least 8 characters.');
      return;
    }

    setIsCreatingBroker(true);
    try {
      await AdminService.createBroker({
        fullName: brokerName.trim(),
        email: brokerEmail.trim().toLowerCase(),
        phone: brokerPhone.trim(),
        status: brokerStatus,
        setupMode: brokerSetupMode,
        ...(brokerSetupMode === 'password' ? { password: brokerPassword } : {}),
      });
      setIsBrokerModalOpen(false);
      setBrokerName('');
      setBrokerEmail('');
      setBrokerPhone('');
      setBrokerStatus('active');
      setBrokerSetupMode('invite');
      setBrokerPassword('');
      await fetchUsers(true);
      Alert.alert('Success', 'Broker account provisioned successfully.');
    } catch (err: any) {
      Alert.alert('Provisioning Failed', err?.message || 'Could not provision broker account.');
    } finally {
      setIsCreatingBroker(false);
    }
  };

  const handleToggleBrokerStatus = (target: AdminUserItem) => {
    if (currentUser?.role !== 'super_admin') {
      Alert.alert('Permission Denied', 'Only Super Administrators can activate or deactivate brokers.');
      return;
    }
    const nextStatus: 'active' | 'suspended' = target.status === 'active' ? 'suspended' : 'active';
    const actionWord = nextStatus === 'suspended' ? 'Deactivate' : 'Activate';
    Alert.alert(
      `${actionWord} Broker?`,
      nextStatus === 'suspended'
        ? `Deactivating ${target.fullName} will revoke protected access while preserving assignment history.`
        : `Activating ${target.fullName} will restore broker access and pipeline assignment eligibility.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: actionWord,
          style: nextStatus === 'suspended' ? 'destructive' : 'default',
          onPress: async () => {
            setIsUpdating(true);
            try {
              const updated = await AdminService.updateBrokerStatus(target._id, nextStatus);
              setUsers((prev) => prev.map((u) => (u._id === target._id ? updated : u)));
              setSelectedUser(null);
              Alert.alert('Updated', `Broker ${actionWord.toLowerCase()}d successfully.`);
            } catch (err: any) {
              Alert.alert('Failed', err?.message || 'Could not update broker status.');
            } finally {
              setIsUpdating(false);
            }
          },
        },
      ]
    );
  };

  return (
    <RoleGuard allowedRoles={['admin', 'super_admin']}>
    <SafeAreaView style={styles.container}>
      <Header
        title="User Management"
        subtitle={`${users.length} registered accounts`}
        showBack
        onBack={() => router.back()}
      />

      {currentUser?.role === 'super_admin' && (
        <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.xs }}>
          <Button
            title="+ Add Broker"
            onPress={() => setIsBrokerModalOpen(true)}
          />
        </View>
      )}

      {/* Search Input */}
      <View style={styles.searchContainer}>
        <Input
          placeholder="Search by name, email, or company..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          leftIcon="search-outline"
        />
      </View>

      {/* Role Filter Chips */}
      <View style={styles.filterRow}>
        {ROLE_FILTERS.map((f) => {
          const isSelected = selectedRole === f.value;
          return (
            <TouchableOpacity
              key={f.value}
              style={[styles.filterChip, isSelected && styles.filterChipActive]}
              onPress={() => setSelectedRole(f.value)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  isSelected && styles.filterChipTextActive,
                ]}
              >
                {f.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Users List */}
      {isLoading && !isRefreshing ? (
        <LoadingOverlay visible={true} message="Loading platform users..." />
      ) : (
        <FlatList
          data={users}
          keyExtractor={(item) => item._id}
          renderItem={({ item }) => (
            <UserRowCard user={item} onPress={() => handleOpenEdit(item)} />
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchUsers(true)}
              colors={[colors.primary.DEFAULT]}
              tintColor={colors.primary.DEFAULT}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="No Users Found"
              description="No user accounts match your search and filter criteria."
              actionLabel="Reset Filters"
              onAction={() => {
                setSelectedRole('');
                setSearchQuery('');
              }}
            />
          }
        />
      )}

      {/* Edit Role/Status Modal */}
      <Modal
        visible={!!selectedUser}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedUser(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom + spacing.md, spacing.xl), maxHeight: '85%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Manage User Account</Text>
                <Text style={styles.modalSubtitle}>{selectedUser?.email}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedUser(null)}
                style={styles.closeBtn}
                hitSlop={8}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
              {/* Role Selection */}
              <Text style={styles.fieldLabel}>ASSIGNED ROLE</Text>
              <View style={styles.optionsWrap}>
                {AVAILABLE_ROLES.map((r) => {
                  const isSelected = modalRole === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={[styles.optionChip, isSelected && styles.optionChipActive]}
                      onPress={() => setModalRole(r)}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          isSelected && styles.optionTextActive,
                        ]}
                      >
                        {r.replace('_', ' ').toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Status Selection */}
              <Text style={styles.fieldLabel}>ACCOUNT STATUS</Text>
              <View style={styles.optionsWrap}>
                {AVAILABLE_STATUSES.map((s) => {
                  const isSelected = modalStatus === s;
                  return (
                    <TouchableOpacity
                      key={s}
                      style={[styles.optionChip, isSelected && styles.optionChipActive]}
                      onPress={() => setModalStatus(s)}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          isSelected && styles.optionTextActive,
                        ]}
                      >
                        {s.toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {currentUser?.role !== 'super_admin' && (
                <Text style={styles.permissionWarning}>
                  Notice: Super Administrator privileges are required to modify user roles and statuses.
                </Text>
              )}

              {currentUser?.role === 'super_admin' && selectedUser?.role === 'broker' && (
                <View style={{ marginTop: spacing.md }}>
                  <Button
                    title={selectedUser.status === 'active' ? 'Deactivate Broker' : 'Activate Broker'}
                    variant="outline"
                    onPress={() => handleToggleBrokerStatus(selectedUser)}
                  />
                </View>
              )}
            </ScrollView>

            <View style={styles.modalFooter}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setSelectedUser(null)}
                style={{ flex: 1, marginRight: spacing.sm }}
              />
              <Button
                title={isUpdating ? 'Saving...' : 'Save Changes'}
                onPress={handleSaveUser}
                disabled={isUpdating}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Provision Broker Modal */}
      <Modal
        visible={isBrokerModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setIsBrokerModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom + spacing.md, spacing.xl), maxHeight: '88%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Provision New Broker</Text>
                <Text style={styles.modalSubtitle}>Super Admin dedicated broker creation</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsBrokerModalOpen(false)}
                style={styles.closeBtn}
                hitSlop={8}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
              <Input
                label="Full Name *"
                placeholder="e.g. Aarav Mehta"
                value={brokerName}
                onChangeText={setBrokerName}
              />
              <Input
                label="Email Address *"
                placeholder="broker@franchisebridge.cv"
                value={brokerEmail}
                onChangeText={setBrokerEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <Input
                label="Phone Number *"
                placeholder="+91 98765 43210"
                value={brokerPhone}
                onChangeText={setBrokerPhone}
                keyboardType="phone-pad"
              />

              <Text style={styles.fieldLabel}>INITIAL STATUS</Text>
              <View style={styles.optionsWrap}>
                {(['active', 'pending_verification', 'suspended'] as const).map((s) => (
                  <TouchableOpacity
                    key={s}
                    style={[styles.optionChip, brokerStatus === s && styles.optionChipActive]}
                    onPress={() => setBrokerStatus(s)}
                  >
                    <Text style={[styles.optionText, brokerStatus === s && styles.optionTextActive]}>
                      {s.replace('_', ' ').toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>CREDENTIAL SETUP</Text>
              <View style={styles.optionsWrap}>
                <TouchableOpacity
                  style={[styles.optionChip, brokerSetupMode === 'invite' && styles.optionChipActive]}
                  onPress={() => setBrokerSetupMode('invite')}
                >
                  <Text style={[styles.optionText, brokerSetupMode === 'invite' && styles.optionTextActive]}>
                    SEND SETUP INVITE
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.optionChip, brokerSetupMode === 'password' && styles.optionChipActive]}
                  onPress={() => setBrokerSetupMode('password')}
                >
                  <Text style={[styles.optionText, brokerSetupMode === 'password' && styles.optionTextActive]}>
                    SET INITIAL PASSWORD
                  </Text>
                </TouchableOpacity>
              </View>

              {brokerSetupMode === 'password' && (
                <Input
                  label="Initial Password (min 8 chars) *"
                  placeholder="Strong temporary password"
                  value={brokerPassword}
                  onChangeText={setBrokerPassword}
                  secureTextEntry
                />
              )}
            </ScrollView>

            <View style={styles.modalFooter}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setIsBrokerModalOpen(false)}
                style={{ flex: 1, marginRight: spacing.sm }}
              />
              <Button
                title={isCreatingBroker ? 'Provisioning...' : 'Create Broker'}
                onPress={handleCreateBroker}
                disabled={isCreatingBroker}
                style={{ flex: 1 }}
              />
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
  searchContainer: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  filterRow: {
    flexDirection: 'row',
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  modalTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  modalSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
  },
  modalBody: {
    paddingVertical: spacing.sm,
  },
  fieldLabel: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  optionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  optionChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: borderRadius.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionChipActive: {
    backgroundColor: colors.primary.DEFAULT,
    borderColor: colors.primary.DEFAULT,
  },
  optionText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  optionTextActive: {
    color: colors.surface,
  },
  permissionWarning: {
    ...typography.caption,
    color: colors.warning.text,
    marginTop: spacing.md,
    fontStyle: 'italic',
  },
  modalFooter: {
    flexDirection: 'row',
    marginTop: spacing.xl,
  },
});
