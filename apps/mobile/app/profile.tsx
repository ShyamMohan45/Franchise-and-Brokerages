import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius, useTheme } from '../src/theme';
import { Card, Badge, Button, Input, Header, ThemeSelector } from '../src/components';
import { useAuth } from '../src/hooks/useAuth';
import { AuthService } from '../src/services/authService';
import { apiClient } from '../src/services/apiClient';

export default function ProfileScreen() {
  const router = useRouter();
  const { user, businessProfile, investorProfile, logout, refreshProfile } = useAuth();
  const { colors, isDark } = useTheme();

  // Change Password state
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<{
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
    general?: string;
  }>({});
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [invIndustries, setInvIndustries] = useState('');
  const [invCities, setInvCities] = useState('');
  const [invTimeline, setInvTimeline] = useState('');
  const [bizNameInput, setBizNameInput] = useState('');
  const [bizCityInput, setBizCityInput] = useState('');
  const [bizStateInput, setBizStateInput] = useState('');
  const [bizDescInput, setBizDescInput] = useState('');
  const [accountFullName, setAccountFullName] = useState(user?.fullName || '');
  const [accountPhone, setAccountPhone] = useState(user?.phone || '');
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [refreshingVerify, setRefreshingVerify] = useState(false);

  const handleResendVerification = async () => {
    try {
      setResendingVerify(true);
      const res = await AuthService.resendVerificationEmail();
      if (res.alreadyVerified) {
        await refreshProfile();
      }
      Alert.alert('Email Verification', res.message);
    } catch (err: any) {
      Alert.alert('Verification Error', err?.message || 'Unable to send verification email.');
    } finally {
      setResendingVerify(false);
    }
  };

  const handleRefreshVerification = async () => {
    try {
      setRefreshingVerify(true);
      await refreshProfile();
    } finally {
      setRefreshingVerify(false);
    }
  };

  const openAccountModal = () => {
    setAccountFullName(user?.fullName || '');
    setAccountPhone(user?.phone || '');
    setAccountModalOpen(true);
  };

  const handleSaveAccountDetails = async () => {
    if (!accountFullName.trim() || accountFullName.trim().length < 2) {
      Alert.alert('Validation', 'Full name must be at least 2 characters.');
      return;
    }
    try {
      setSavingAccount(true);
      await AuthService.updateAccountProfile({
        fullName: accountFullName.trim(),
        phone: accountPhone.trim(),
      });
      await refreshProfile();
      setAccountModalOpen(false);
      Alert.alert('Saved', 'Personal details updated.');
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Unable to update personal details.');
    } finally {
      setSavingAccount(false);
    }
  };

  const openEditProfile = () => {
    setInvIndustries((investorProfile?.preferredIndustries || []).join(', '));
    setInvCities((investorProfile?.targetLocations || []).join(', '));
    setInvTimeline(investorProfile?.investmentTimeline || '3-6 months');
    setBizNameInput(businessProfile?.businessName || '');
    const hq = typeof businessProfile?.headquarters === 'object' ? businessProfile.headquarters : null;
    setBizCityInput(hq?.city || '');
    setBizStateInput(hq?.state || '');
    setBizDescInput(businessProfile?.description || '');
    setEditProfileOpen(true);
  };

  const handleSaveRoleProfile = async () => {
    try {
      setSavingProfile(true);
      if (user?.role === 'investor') {
        await apiClient.patch('/investors/profile', {
          preferredIndustries: invIndustries
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          targetLocations: invCities
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          investmentTimeline: invTimeline.trim() || undefined,
        });
      } else if (user?.role === 'business_owner' || user?.role === 'brand_owner') {
        if (!bizNameInput.trim()) {
          Alert.alert('Validation Error', 'Business name is required.');
          return;
        }
        await apiClient.post('/businesses', {
          businessName: bizNameInput.trim(),
          description: bizDescInput.trim() || undefined,
          headquarters: {
            city: bizCityInput.trim() || undefined,
            state: bizStateInput.trim() || undefined,
          },
        });
      }
      await refreshProfile();
      setEditProfileOpen(false);
      Alert.alert('Profile Updated', 'Your profile details have been saved.');
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Unable to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    router.replace('/(auth)/login');
  };

  const handleChangePassword = async () => {
    const errors: typeof passwordErrors = {};

    if (!currentPassword) {
      errors.currentPassword = 'Current password is required';
    }
    if (!newPassword) {
      errors.newPassword = 'New password is required';
    } else if (newPassword.length < 16) {
      errors.newPassword = 'New password must be at least 16 characters';
    }
    if (newPassword !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    if (Object.keys(errors).length > 0) {
      setPasswordErrors(errors);
      return;
    }

    setIsChangingPassword(true);
    setPasswordErrors({});
    setPasswordSuccess(null);

    try {
      const msg = await AuthService.changePassword(currentPassword, newPassword);
      setPasswordSuccess(msg || 'Password updated successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
    } catch (err: any) {
      setPasswordErrors({ general: err.message || 'Failed to change password' });
    } finally {
      setIsChangingPassword(false);
    }
  };

  const getRoleBadgeVariant = (role?: string) => {
    switch (role) {
      case 'super_admin':
      case 'admin':
        return 'gold';
      case 'investor':
        return 'primary';
      case 'broker':
        return 'gold';
      case 'brand_owner':
      case 'business_owner':
        return 'success';
      default:
        return 'neutral';
    }
  };

  const initials = user?.fullName
    ? user.fullName
        .split(' ')
        .map((n) => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : 'FB';

  const dyn = {
    title: { color: colors.text.primary },
    desc: { color: colors.text.muted },
    fieldItem: { borderBottomColor: colors.border },
    fieldLabel: { color: colors.text.muted },
    fieldValue: { color: colors.text.primary },
    fieldValueMono: { color: colors.text.secondary },
    toggleBtn: { backgroundColor: colors.surfaceSubtle },
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header
        title="Account Profile"
        subtitle="Identity & Security"
        showBack
        onBack={() => router.back()}
      />

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* User Identity Card */}
          <Card style={[styles.identityCard, isDark && { backgroundColor: colors.card, borderColor: colors.border }]} padding="lg">
            <View style={styles.avatarRow}>
              <View style={styles.avatarContainer}>
                <Text style={styles.avatarText}>{initials}</Text>
              </View>
              <View style={styles.identityDetails}>
                <Text style={styles.fullName}>{user?.fullName || 'Authenticated User'}</Text>
                <Text style={styles.emailText}>{user?.email}</Text>
                <View style={styles.badgeWrap}>
                  <Badge
                    label={user?.role?.toUpperCase().replace('_', ' ') || 'USER'}
                    variant={getRoleBadgeVariant(user?.role)}
                    size="sm"
                  />
                  <Badge
                    label={user?.emailVerified ? 'VERIFIED' : 'PENDING VERIFICATION'}
                    variant={user?.emailVerified ? 'success' : 'warning'}
                    size="sm"
                  />
                </View>
              </View>
            </View>
          </Card>

          {/* Account Details (Actual Backend Fields) */}
          <Card style={styles.sectionCard} padding="lg">
            <Text style={[styles.sectionTitle, dyn.title]}>Account Details</Text>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>User ID</Text>
              <Text style={[styles.fieldValueMono, dyn.fieldValueMono]}>{user?.id || 'N/A'}</Text>
            </View>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Full Legal Name</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue]}>{user?.fullName || 'Not provided'}</Text>
            </View>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Registered Email</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue]}>{user?.email || 'Not provided'}</Text>
            </View>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Phone Number</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue]}>{user?.phone || 'Not provided'}</Text>
            </View>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Account Status</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue]}>
                {user?.status ? user.status.toUpperCase() : 'ACTIVE'}
              </Text>
            </View>

            <View style={[styles.fieldItem, dyn.fieldItem]}>
              <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Email Verification Status</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue]}>
                {user?.emailVerified ? 'Confirmed & Active' : 'Unverified (Action Required)'}
              </Text>
            </View>

            {user?.createdAt && (
              <View style={[styles.fieldItem, dyn.fieldItem, { borderBottomWidth: 0 }]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Registration Date</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>
                  {new Date(user.createdAt).toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                  })}
                </Text>
              </View>
            )}
          </Card>

          {/* Email Verification Recovery Banner (All Roles) */}
          {user && !user.emailVerified && (
            <Card style={styles.sectionCard} padding="lg">
              <Text style={[styles.sectionTitle, dyn.title]}>Verify Registered Email</Text>
              <Text style={[styles.fieldValue, dyn.fieldValue, { marginBottom: spacing.sm }]}>
                Your email ({user.email}) is unverified. Verify it to unlock Agreement OTP confirmation.
              </Text>
              <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                <Button
                  title={resendingVerify ? 'Sending...' : 'Resend Verification Email'}
                  size="sm"
                  onPress={handleResendVerification}
                  disabled={resendingVerify}
                />
                <Button
                  title={refreshingVerify ? 'Refreshing...' : 'Refresh Status'}
                  variant="secondary"
                  size="sm"
                  onPress={handleRefreshVerification}
                  disabled={refreshingVerify}
                />
              </View>
            </Card>
          )}

          {/* Account Settings Actions (All 5 Roles) */}
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.sm }}>
            <Button
              title="Edit Personal Details"
              variant="secondary"
              size="sm"
              onPress={openAccountModal}
            />
            {(user?.role === 'investor' || user?.role === 'business_owner' || user?.role === 'brand_owner') && (
              <Button
                title="Edit Role Profile"
                variant="secondary"
                size="sm"
                onPress={openEditProfile}
              />
            )}
          </View>
          {businessProfile && (
            <Card style={styles.sectionCard} padding="lg">
              <Text style={[styles.sectionTitle, dyn.title]}>Brand Enterprise Profile</Text>

              <View style={[styles.fieldItem, dyn.fieldItem]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Brand Name</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>{businessProfile.brandName || 'N/A'}</Text>
              </View>

              <View style={[styles.fieldItem, dyn.fieldItem]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Industry Category</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>{businessProfile.category || 'N/A'}</Text>
              </View>

              <View style={[styles.fieldItem, dyn.fieldItem]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Headquarters</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>
                  {typeof businessProfile.headquarters === 'string'
                    ? businessProfile.headquarters
                    : [businessProfile.headquarters?.city, businessProfile.headquarters?.state]
                        .filter(Boolean)
                        .join(', ') || 'N/A'}
                </Text>
              </View>

              <View style={[styles.fieldItem, dyn.fieldItem, { borderBottomWidth: 0 }]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Approval Status</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>
                  {businessProfile.approvalStatus?.toUpperCase() || 'PENDING'}
                </Text>
              </View>
            </Card>
          )}

          {investorProfile && (
            <Card style={styles.sectionCard} padding="lg">
              <Text style={[styles.sectionTitle, dyn.title]}>Investor Profile Specifications</Text>

              <View style={[styles.fieldItem, dyn.fieldItem]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Investor Classification</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>{investorProfile.investorType || 'Individual'}</Text>
              </View>

              <View style={[styles.fieldItem, dyn.fieldItem]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Investment Timeline</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>{investorProfile.investmentTimeline || 'Flexible'}</Text>
              </View>

              <View style={[styles.fieldItem, dyn.fieldItem, { borderBottomWidth: 0 }]}>
                <Text style={[styles.fieldLabel, dyn.fieldLabel]}>Target Industries</Text>
                <Text style={[styles.fieldValue, dyn.fieldValue]}>
                  {investorProfile.targetIndustries?.join(', ') || 'All sectors'}
                </Text>
              </View>
            </Card>
          )}

          {/* Change Password Card */}
          <Card style={styles.sectionCard} padding="lg">
            <View style={styles.cardHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, dyn.title]}>Account Security</Text>
                <Text style={[styles.sectionDesc, dyn.desc]}>Update your account login password</Text>
              </View>
              <Pressable
                onPress={() => setShowPasswordForm(!showPasswordForm)}
                style={[styles.toggleFormButton, dyn.toggleBtn]}
                hitSlop={6}
              >
                <Text style={styles.toggleFormText}>{showPasswordForm ? 'Cancel' : 'Change'}</Text>
              </Pressable>
            </View>

            {passwordSuccess && (
              <View style={styles.successBanner}>
                <Ionicons name="checkmark-circle" size={18} color={colors.accent.teal} />
                <Text style={styles.successBannerText}>{passwordSuccess}</Text>
              </View>
            )}

            {passwordErrors.general && (
              <View style={styles.errorBanner}>
                <Ionicons name="alert-circle" size={18} color={colors.error} />
                <Text style={styles.errorBannerText}>{passwordErrors.general}</Text>
              </View>
            )}

            {showPasswordForm && (
              <View style={styles.passwordForm}>
                <Input
                  label="Current Password"
                  placeholder="Enter current password"
                  value={currentPassword}
                  onChangeText={(val) => {
                    setCurrentPassword(val);
                    if (passwordErrors.currentPassword)
                      setPasswordErrors((p) => ({ ...p, currentPassword: undefined }));
                  }}
                  secureTextEntry
                  error={passwordErrors.currentPassword}
                />

                <Input
                  label="New Password"
                  placeholder="Minimum 8 characters"
                  value={newPassword}
                  onChangeText={(val) => {
                    setNewPassword(val);
                    if (passwordErrors.newPassword)
                      setPasswordErrors((p) => ({ ...p, newPassword: undefined }));
                  }}
                  secureTextEntry
                  error={passwordErrors.newPassword}
                  helperText="Backend requires at least 8 characters"
                />

                <Input
                  label="Confirm New Password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChangeText={(val) => {
                    setConfirmPassword(val);
                    if (passwordErrors.confirmPassword)
                      setPasswordErrors((p) => ({ ...p, confirmPassword: undefined }));
                  }}
                  secureTextEntry
                  error={passwordErrors.confirmPassword}
                />

                <Button
                  title="Update Password"
                  onPress={handleChangePassword}
                  loading={isChangingPassword}
                  fullWidth
                  size="md"
                  style={styles.passwordSubmitButton}
                />
              </View>
            )}
          </Card>

          {/* Appearance & Theme Settings */}
          <Card style={styles.sectionCard} padding="lg">
            <View style={styles.cardHeaderRow}>
              <View>
                <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>Appearance & Theme</Text>
                <Text style={[styles.sectionDesc, { color: colors.text.muted }]}>
                  Choose Light, Dark, or System mode to customize your interface
                </Text>
              </View>
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <ThemeSelector />
            </View>
          </Card>

          {/* Contact Us & Website Owner */}
          <Card style={styles.sectionCard} padding="lg">
            <View style={styles.cardHeaderRow}>
              <View style={{ flex: 1, marginRight: spacing.sm }}>
                <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>Contact Us &amp; Owner</Text>
                <Text style={[styles.sectionDesc, { color: colors.text.muted }]}>
                  FranchiseBridge Advisory • Mumbai • support@franchisebridge.in
                </Text>
              </View>
              <Button
                title="Contact Us"
                onPress={() => router.push('/contact')}
                variant="outline"
                size="sm"
              />
            </View>
          </Card>

          {/* Sign Out Card */}
          <View style={styles.logoutContainer}>
            <Button
              title="Sign Out of FranchiseBridge"
              onPress={handleLogout}
              variant="danger"
              fullWidth
              size="lg"
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={editProfileOpen} animationType="slide" transparent onRequestClose={() => setEditProfileOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: colors.surface, padding: spacing.lg, borderTopLeftRadius: borderRadius.xl, borderTopRightRadius: borderRadius.xl, gap: spacing.sm }}>
            <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>
              {user?.role === 'investor' ? 'Edit Investor Profile' : 'Edit Brand Profile'}
            </Text>
            {user?.role === 'investor' ? (
              <>
                <Input label="Preferred Industries (comma separated)" value={invIndustries} onChangeText={setInvIndustries} placeholder="Food & Beverage, Retail" />
                <Input label="Target Cities (comma separated)" value={invCities} onChangeText={setInvCities} placeholder="Mumbai, Pune" />
                <Input label="Investment Timeline" value={invTimeline} onChangeText={setInvTimeline} placeholder="3-6 months" />
              </>
            ) : (
              <>
                <Input label="Business Name" value={bizNameInput} onChangeText={setBizNameInput} placeholder="Brand Name" />
                <Input label="HQ City" value={bizCityInput} onChangeText={setBizCityInput} placeholder="Mumbai" />
                <Input label="HQ State" value={bizStateInput} onChangeText={setBizStateInput} placeholder="Maharashtra" />
                <Input label="Description" value={bizDescInput} onChangeText={setBizDescInput} placeholder="Brand summary" />
              </>
            )}
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
              <Button title="Cancel" variant="secondary" size="sm" onPress={() => setEditProfileOpen(false)} disabled={savingProfile} />
              <Button title={savingProfile ? 'Saving...' : 'Save Profile'} size="sm" loading={savingProfile} disabled={savingProfile} onPress={handleSaveRoleProfile} />
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={accountModalOpen} animationType="slide" transparent onRequestClose={() => setAccountModalOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: colors.surface, padding: spacing.lg, borderTopLeftRadius: borderRadius.xl, borderTopRightRadius: borderRadius.xl, gap: spacing.sm }}>
            <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>
              Edit Personal Details
            </Text>
            <Input label="Full Name" value={accountFullName} onChangeText={setAccountFullName} placeholder="Your Full Name" />
            <Input label="Phone Number" value={accountPhone} onChangeText={setAccountPhone} placeholder="+91 9876543210" keyboardType="phone-pad" />
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
              <Button title="Cancel" variant="secondary" size="sm" onPress={() => setAccountModalOpen(false)} disabled={savingAccount} />
              <Button title={savingAccount ? 'Saving...' : 'Save Details'} size="sm" loading={savingAccount} disabled={savingAccount} onPress={handleSaveAccountDetails} />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing['3xl'],
  },
  identityCard: {
    marginBottom: spacing.md,
    backgroundColor: colors.navy[900],
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.primary.DEFAULT,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  avatarText: {
    ...typography.h2,
    color: colors.white,
  },
  identityDetails: {
    flex: 1,
  },
  fullName: {
    ...typography.h2,
    color: colors.white,
  },
  emailText: {
    ...typography.caption,
    color: colors.slate[400],
    marginBottom: spacing.xs,
  },
  badgeWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  sectionCard: {
    marginBottom: spacing.md,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.navy[900],
    marginBottom: 2,
  },
  sectionDesc: {
    ...typography.caption,
    color: colors.slate[500],
  },
  toggleFormButton: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.slate[100],
    borderRadius: borderRadius.sm,
  },
  toggleFormText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.primary.DEFAULT,
  },
  fieldItem: {
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.slate[100],
  },
  fieldLabel: {
    ...typography.caption,
    color: colors.slate[400],
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  fieldValue: {
    ...typography.body,
    fontWeight: '600',
    color: colors.navy[900],
  },
  fieldValueMono: {
    ...typography.caption,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: colors.slate[600],
  },
  passwordForm: {
    marginTop: spacing.md,
  },
  passwordSubmitButton: {
    marginTop: spacing.sm,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.successLight,
    padding: spacing.sm,
    borderRadius: borderRadius.sm,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  successBannerText: {
    ...typography.caption,
    color: colors.success.text,
    fontWeight: '600',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.errorLight,
    padding: spacing.sm,
    borderRadius: borderRadius.sm,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.error,
    fontWeight: '600',
  },
  logoutContainer: {
    marginTop: spacing.md,
    marginBottom: spacing.xl,
  },
});
