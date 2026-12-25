import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../theme';
import { Card } from '../Card';
import { Badge } from '../Badge';
import { Button } from '../Button';
import { SignatureRequest, SignatureParticipant } from '../../types/dealRoom';

interface AgreementSignCardProps {
  signatureRequest: SignatureRequest;
  currentUserId: string;
  userRole?: string;
  onSign: () => void;
  onReviewAgreement?: () => void;
  onAdminApprove?: () => void;
  onAdminReject?: () => void;
  consentChecked: boolean;
  onToggleConsent: (checked: boolean) => void;
  isSigning?: boolean;
  isReviewing?: boolean;
  isUpdatingStatus?: boolean;
}

function formatRoleLabel(role?: string): string {
  switch (String(role || '').toLowerCase()) {
    case 'brand_owner':
    case 'business_owner':
      return 'Franchisor';
    case 'investor':
      return 'Investor';
    case 'broker':
      return 'Assigned Broker';
    case 'admin':
      return 'Administrator';
    case 'super_admin':
      return 'Super Administrator';
    default:
      return role || 'Participant';
  }
}

export const AgreementSignCard: React.FC<AgreementSignCardProps> = ({
  signatureRequest,
  currentUserId,
  userRole,
  onSign,
  onReviewAgreement,
  onAdminApprove,
  onAdminReject,
  consentChecked,
  onToggleConsent,
  isSigning = false,
  isReviewing = false,
  isUpdatingStatus = false,
}) => {
  const status = signatureRequest.status || 'out_for_signature';
  const docStatus = String(signatureRequest.documentStatus || 'MISSING').toUpperCase();
  const isCommerciallyConfirmed = status === 'commercially_confirmed';
  const isCompleted = status === 'completed';
  const isFinalOrConfirmed = isCommerciallyConfirmed || isCompleted || status === 'cancelled';
  const currentVersion = signatureRequest.agreementVersion || 1;
  const participants = signatureRequest.participants || [];
  const missingPrereqs = signatureRequest.missingPrerequisites || [];
  const hasReviewed = Boolean(signatureRequest.currentUserHasReviewed);

  const normalizedRole = String(userRole || '').toLowerCase();
  const isAdminViewer = normalizedRole === 'admin' || normalizedRole === 'super_admin';

  const currentUserParticipant = participants.find(
    (p) => p.userId?.toString() === currentUserId
  );
  const isRequiredSignatory =
    !isAdminViewer &&
    (typeof signatureRequest.currentUserIsRequiredSignatory === 'boolean'
      ? signatureRequest.currentUserIsRequiredSignatory
      : normalizedRole === 'broker'
      ? Boolean(signatureRequest.requireBrokerApproval)
      : normalizedRole === 'investor' ||
        normalizedRole === 'business_owner' ||
        normalizedRole === 'brand_owner');

  const hasUserSigned =
    Boolean(signatureRequest.currentUserHasConfirmed) ||
    (currentUserParticipant?.status === 'signed' &&
      (currentUserParticipant.signedVersion || 1) === currentVersion);

  const statusLabel = (() => {
    if (isCompleted) return 'FINALIZED';
    if (status === 'cancelled') return 'CANCELLED';
    if (isCommerciallyConfirmed) return 'COMMERCIALLY CONFIRMED — AWAITING FINAL EXECUTION';
    if (!signatureRequest.agreementDocumentId || docStatus === 'MISSING') return 'AWAITING AGREEMENT UPLOAD';
    if (docStatus === 'REJECTED') return 'REVISION REQUIRED';
    if (docStatus === 'SUBMITTED' || docStatus === 'UNDER_REVIEW' || docStatus === 'PENDING') {
      return 'AWAITING ADMIN REVIEW';
    }
    if (docStatus === 'APPROVED') {
      if (participants.some((p) => p.status === 'signed')) return 'PARTIALLY CONFIRMED';
      const nonReviewPrereqs = missingPrereqs.filter(
        (m) => !m.toLowerCase().includes('preview or download')
      );
      return nonReviewPrereqs.length > 0
        ? 'APPROVED — PREREQUISITES PENDING'
        : 'AWAITING PARTICIPANT CONFIRMATION';
    }
    return 'AWAITING ADMIN REVIEW';
  })();

  const canConfirm =
    isRequiredSignatory &&
    !isFinalOrConfirmed &&
    !hasUserSigned &&
    Boolean(signatureRequest.documentAvailable) &&
    docStatus === 'APPROVED' &&
    hasReviewed &&
    missingPrereqs.length === 0 &&
    consentChecked &&
    !isSigning;

  const formatIst = (iso?: string) => {
    if (!iso) return '—';
    try {
      return (
        new Intl.DateTimeFormat('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'Asia/Kolkata',
        }).format(new Date(iso)) + ' IST'
      );
    } catch {
      return iso;
    }
  };

  return (
    <Card style={styles.card} padding="lg">
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Ionicons name="document-text" size={24} color={colors.accent.gold} />
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>
              {signatureRequest.documentTitle || 'Franchise Master Agreement'}
            </Text>
            <Text style={styles.subtitle}>
              Commercial Acknowledgment (v{currentVersion}) • Internal Platform Trail
            </Text>
          </View>
        </View>
        <Badge
          label={statusLabel}
          variant={isCommerciallyConfirmed || isCompleted ? 'success' : docStatus === 'REJECTED' || status === 'cancelled' ? 'error' : 'gold'}
          size="sm"
        />
      </View>

      {/* Bound Document Metadata & Review Control */}
      <View style={styles.docMetaBox}>
        <Text style={styles.docMetaLine}>
          Document Status:{' '}
          <Text style={styles.docMetaStrong}>
            {signatureRequest.documentStatus ||
              (signatureRequest.agreementDocumentId ? 'PENDING' : 'NOT UPLOADED')}
          </Text>
          {signatureRequest.agreementDocumentVersion
            ? ` • Draft v${signatureRequest.agreementDocumentVersion}`
            : ''}
        </Text>
        {signatureRequest.documentUpdatedAt && (
          <Text style={styles.docMetaLine}>
            Updated: {formatIst(signatureRequest.documentUpdatedAt)}
          </Text>
        )}
        {signatureRequest.agreementDocumentHash && (
          <Text style={styles.docHashText} numberOfLines={2}>
            SHA-256: {signatureRequest.agreementDocumentHash}
          </Text>
        )}
        {signatureRequest.agreementDocumentId && signatureRequest.documentAvailable ? (
          <View style={styles.reviewRow}>
            <Button
              title={isReviewing ? 'Opening PDF...' : 'Review Agreement PDF'}
              variant="secondary"
              size="sm"
              loading={isReviewing}
              onPress={onReviewAgreement ?? (() => {})}
              disabled={!onReviewAgreement || isReviewing}
              icon={<Ionicons name="eye-outline" size={14} color={colors.text.primary} />}
            />
            <Text style={[styles.reviewStatus, hasReviewed ? styles.reviewedOk : styles.reviewNeeded]}>
              {hasReviewed ? '✓ Reviewed' : 'Review Required'}
            </Text>
          </View>
        ) : (
          <Text style={styles.warningText}>
            An approved AGREEMENT_DRAFT PDF must be uploaded and approved before confirmation.
          </Text>
        )}
      </View>

      {isCommerciallyConfirmed && (
        <View style={styles.signedBadge}>
          <Ionicons name="checkmark-circle" size={20} color={colors.success.DEFAULT} />
          <Text style={styles.signedBadgeText}>
            Awaiting Final Execution — all business parties confirmed v{currentVersion}
            {signatureRequest.commerciallyConfirmedAt
              ? ` (${formatIst(signatureRequest.commerciallyConfirmedAt)})`
              : ''}
            .
          </Text>
        </View>
      )}

      {/* Participants Sign Status */}
      <Text style={styles.sectionHeading}>Confirmation Parties ({participants.length}):</Text>

      <View style={styles.participantsList}>
        {participants.length === 0 ? (
          <Text style={styles.emptyText}>Parties will be assigned upon document drafting.</Text>
        ) : (
          participants.map((p: SignatureParticipant, idx: number) => {
            const isSigned = p.status === 'signed';
            return (
              <View key={idx} style={styles.participantRow}>
                <View
                  style={[
                    styles.statusIcon,
                    isSigned ? styles.statusIconSigned : styles.statusIconPending,
                  ]}
                >
                  <Ionicons
                    name={isSigned ? 'checkmark' : 'time-outline'}
                    size={14}
                    color="#FFFFFF"
                  />
                </View>

                <View style={styles.participantInfo}>
                  <Text style={styles.participantName}>{p.name}</Text>
                  <Text style={styles.participantRole}>
                    {formatRoleLabel(p.role)}
                    {p.email ? ` • ${p.email}` : ''}
                  </Text>
                  {isSigned && p.signedAt && (
                    <Text style={styles.signedDate}>
                      Confirmed on {formatIst(p.signedAt)}
                    </Text>
                  )}
                </View>

                <Badge
                  label={isSigned ? 'CONFIRMED' : 'PENDING'}
                  variant={isSigned ? 'success' : 'neutral'}
                  size="sm"
                />
              </View>
            );
          })
        )}
      </View>

      {/* Missing Prerequisites */}
      {missingPrereqs.length > 0 && !isFinalOrConfirmed && (
        <View style={styles.prereqBox}>
          <Text style={styles.prereqHeading}>Pending Prerequisites:</Text>
          {missingPrereqs.map((item, idx) => (
            <Text key={idx} style={styles.prereqItem}>
              • {item}
            </Text>
          ))}
        </View>
      )}

      {/* Admin Review Controls (Admin / Super Admin only) */}
      {isAdminViewer &&
        signatureRequest.agreementDocumentId &&
        !isFinalOrConfirmed &&
        docStatus !== 'APPROVED' && (
          <View style={styles.reviewRow}>
            <Button
              title="Approve Agreement"
              variant="primary"
              size="sm"
              loading={isUpdatingStatus}
              onPress={onAdminApprove ?? (() => {})}
              disabled={!onAdminApprove || isUpdatingStatus}
            />
            <Button
              title="Reject Agreement"
              variant="secondary"
              size="sm"
              loading={isUpdatingStatus}
              onPress={onAdminReject ?? (() => {})}
              disabled={!onAdminReject || isUpdatingStatus}
            />
          </View>
        )}

      {/* Explicit Consent Toggle + Action Button (Signatories only; hidden for Admin/Super Admin) */}
      {isRequiredSignatory && !hasUserSigned && !isFinalOrConfirmed ? (
        <>
          <TouchableOpacity
            style={styles.consentRow}
            onPress={() => onToggleConsent(!consentChecked)}
            activeOpacity={0.75}
          >
            <Ionicons
              name={consentChecked ? 'checkbox' : 'square-outline'}
              size={20}
              color={consentChecked ? colors.primary.DEFAULT : colors.text.muted}
            />
            <Text style={styles.consentText}>
              I have reviewed the bound agreement draft PDF (v{currentVersion}) and record my explicit
              commercial acknowledgment. Final statutory execution requires separate formal completion.
            </Text>
          </TouchableOpacity>
          <Button
            title="Confirm Commercial Agreement"
            variant="primary"
            loading={isSigning}
            disabled={!canConfirm}
            onPress={onSign}
            icon={<Ionicons name="checkmark-done" size={16} color="#FFFFFF" />}
            style={styles.signButton}
          />
        </>
      ) : isRequiredSignatory && hasUserSigned && !isCommerciallyConfirmed ? (
        <View style={styles.signedBadge}>
          <Ionicons name="checkmark-circle" size={20} color={colors.success.DEFAULT} />
          <Text style={styles.signedBadgeText}>
            Your commercial confirmation has been logged for this version.
          </Text>
        </View>
      ) : !isRequiredSignatory && !isFinalOrConfirmed ? (
        <Text style={styles.warningText}>
          {isAdminViewer
            ? 'Administrator view: Review and approve/reject drafts above. Only required signatories record commercial confirmation.'
            : 'Your role is not configured as a required signatory for this agreement version.'}
        </Text>
      ) : null}

      {/* Legal disclaimer */}
      <View style={styles.disclaimerBox}>
        <Ionicons name="information-circle-outline" size={16} color={colors.text.muted} />
        <Text style={styles.disclaimerText}>
          Internal commercial acknowledgment records participant identity, timestamp, agreement version,
          and SHA-256 document hash. It does not replace certified statutory e-signature or stamping.
        </Text>
      </View>
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing.md,
    borderLeftWidth: 4,
    borderLeftColor: colors.accent.gold,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  title: {
    ...typography.h3,
    color: colors.text.primary,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  sectionHeading: {
    ...typography.captionBold,
    color: colors.text.secondary,
    marginBottom: spacing.sm,
    textTransform: 'uppercase',
  },
  participantsList: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.slate[50],
    padding: spacing.sm,
    borderRadius: borderRadius.md,
  },
  statusIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  statusIconSigned: {
    backgroundColor: colors.success.DEFAULT,
  },
  statusIconPending: {
    backgroundColor: colors.slate[400],
  },
  participantInfo: {
    flex: 1,
  },
  participantName: {
    ...typography.bodyBold,
    color: colors.text.primary,
    fontSize: 13,
  },
  participantRole: {
    ...typography.caption,
    color: colors.text.muted,
    fontSize: 11,
  },
  signedDate: {
    ...typography.caption,
    color: colors.success.text,
    fontSize: 10,
    marginTop: 1,
  },
  emptyText: {
    ...typography.caption,
    color: colors.text.muted,
    fontStyle: 'italic',
  },
  signButton: {
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  signedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.success.soft,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    marginVertical: spacing.xs,
  },
  signedBadgeText: {
    ...typography.captionBold,
    color: colors.success.text,
  },
  disclaimerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  disclaimerText: {
    ...typography.caption,
    color: colors.text.muted,
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
  docMetaBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.md,
    gap: 4,
  },
  docMetaLine: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  docMetaStrong: {
    ...typography.captionBold,
    color: colors.text.primary,
  },
  docHashText: {
    fontSize: 10,
    color: colors.text.muted,
    fontFamily: 'monospace',
  },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
  reviewStatus: {
    ...typography.captionBold,
    fontSize: 11,
  },
  reviewedOk: {
    color: colors.success.text,
  },
  reviewNeeded: {
    color: colors.accent.gold,
  },
  warningText: {
    ...typography.caption,
    color: colors.accent.gold,
    marginTop: spacing.xs,
  },
  prereqBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  prereqHeading: {
    ...typography.captionBold,
    color: colors.text.primary,
    marginBottom: 4,
  },
  prereqItem: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    padding: spacing.sm,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    marginBottom: spacing.sm,
  },
  consentText: {
    ...typography.caption,
    color: colors.text.primary,
    flex: 1,
    lineHeight: 16,
  },
});
