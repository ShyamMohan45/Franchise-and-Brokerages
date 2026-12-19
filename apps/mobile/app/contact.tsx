import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Linking,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { typography, spacing, borderRadius, useTheme } from '../src/theme';
import { Header, Card, Input, Button, Badge } from '../src/components';
import { apiClient } from '../src/services/apiClient';
import { useAuth } from '../src/hooks/useAuth';

export default function ContactUsScreen() {
  const { colors } = useTheme();
  const { user } = useAuth();

  const [fullName, setFullName] = useState(user?.fullName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const handleEmailOwner = () => {
    Linking.openURL('mailto:dealbranzo@gmail.com?subject=FranchiseBridge%20Inquiry').catch(() =>
      Alert.alert('Mail Unavailable', 'Please email dealbranzo@gmail.com directly.')
    );
  };

  const handleSubmit = async () => {
    if (!fullName.trim() || !email.trim() || !subject.trim() || !message.trim()) {
      Alert.alert('Required Fields', 'Please complete full name, email, subject, and message before submitting your inquiry.');
      return;
    }

    const derivedInterestType =
      user?.role === 'investor'
        ? 'invest_in_franchise'
        : user?.role === 'business_owner' || user?.role === 'brand_owner'
          ? 'expand_business'
          : user?.role === 'broker'
            ? 'brokerage_partnership'
            : 'general';

    setSubmitting(true);
    try {
      const res = await apiClient.post('/public/contact', {
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || 'Not provided',
        subject: subject.trim(),
        message: message.trim(),
        interestType: derivedInterestType,
        senderRole: user?.role || 'visitor',
      });
      if (res.success) {
        setSent(true);
        setSubject('');
        setMessage('');
      } else {
        Alert.alert('Error', res.message || 'Unable to send message right now.');
      }
    } catch (err: any) {
      Alert.alert('Submission Failed', err?.message || 'Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <Header title="Contact Us" subtitle="FranchiseBridge Owner & Support" showBack />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Website Owner & Direct Contact Card */}
          <Card style={[styles.ownerCard, { backgroundColor: colors.navy[900] }]} padding="lg">
            <Badge label="WEBSITE & APP OWNER" variant="info" size="sm" />
            <Text style={styles.ownerName}>Rockstar</Text>
            <Text style={styles.ownerBio}>
              Reach out directly to the FranchiseBridge owner for brand onboarding, investor advisory, or technical support.
            </Text>

            <View style={styles.contactList}>
              <View style={styles.contactRow}>
                <Ionicons name="location-outline" size={18} color="#60A5FA" />
                <Text style={styles.contactText}>Mumbai, Maharashtra, India</Text>
              </View>

              <Pressable onPress={handleEmailOwner} style={styles.contactRow} hitSlop={6}>
                <Ionicons name="mail-outline" size={18} color="#60A5FA" />
                <Text style={[styles.contactText, { color: '#93C5FD', fontWeight: '600' }]}>
                  dealbranzo@gmail.com
                </Text>
              </Pressable>
            </View>
          </Card>

          {/* Direct Message Form */}
          <Card style={styles.formCard} padding="lg">
            <Text style={[styles.formTitle, { color: colors.text.primary }]}>Send a Message</Text>
            <Text style={[styles.formSubtitle, { color: colors.text.muted }]}>
              Submit your inquiry and the FranchiseBridge team will respond shortly.
            </Text>

            {sent ? (
              <View style={styles.successBox}>
                <Ionicons name="checkmark-circle" size={44} color={colors.success.DEFAULT} />
                <Text style={[styles.successTitle, { color: colors.text.primary }]}>
                  Enquiry Sent Successfully
                </Text>
                <Text style={[styles.successText, { color: colors.text.muted }]}>
                  Thank you for contacting FranchiseBridge. Your query has been sent to the FranchiseBridge admin team for review.
                </Text>
                <Button
                  title="Send Another Message"
                  onPress={() => setSent(false)}
                  variant="outline"
                  size="md"
                  fullWidth
                />
              </View>
            ) : (
              <View style={{ gap: spacing.xs }}>
                <Input
                  label="Full Name"
                  placeholder="Your full name"
                  value={fullName}
                  onChangeText={setFullName}
                />
                <Input
                  label="Email Address"
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  value={email}
                  onChangeText={setEmail}
                />
                <Input
                  label="Phone Number (Optional)"
                  placeholder="+91 98765 43210"
                  keyboardType="phone-pad"
                  value={phone}
                  onChangeText={setPhone}
                />
                <Input
                  label="Subject"
                  placeholder="How can we help?"
                  value={subject}
                  onChangeText={setSubject}
                />
                <Input
                  label="Message"
                  placeholder="Share details about your brand, investment interest, or question..."
                  multiline
                  numberOfLines={4}
                  value={message}
                  onChangeText={setMessage}
                />
                <Button
                  title="Send Inquiry"
                  onPress={handleSubmit}
                  loading={submitting}
                  fullWidth
                  size="lg"
                  style={{ marginTop: spacing.sm }}
                />
              </View>
            )}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing['3xl'],
  },
  ownerCard: {
    marginBottom: spacing.md,
  },
  ownerName: {
    ...typography.h2,
    color: '#FFFFFF',
    marginTop: spacing.sm,
  },
  ownerBio: {
    ...typography.caption,
    color: '#CBD5E1',
    marginTop: spacing.xs,
    lineHeight: 19,
  },
  contactList: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
    gap: spacing.sm,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  contactText: {
    ...typography.body,
    color: '#E2E8F0',
    flexShrink: 1,
  },
  formCard: {
    marginBottom: spacing.lg,
  },
  formTitle: {
    ...typography.h3,
  },
  formSubtitle: {
    ...typography.caption,
    marginTop: 2,
    marginBottom: spacing.md,
  },
  successBox: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  successTitle: {
    ...typography.h3,
  },
  successText: {
    ...typography.body,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
});
