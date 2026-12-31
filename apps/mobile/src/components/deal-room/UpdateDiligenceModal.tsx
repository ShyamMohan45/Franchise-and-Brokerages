import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  Pressable,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing, borderRadius } from '../../theme';
import { Button } from '../Button';
import { Input } from '../Input';
import { DealDocument, DueDiligenceCategoryItem, DueDiligenceItemStatus } from '../../types/dealRoom';
import { UpdateDiligenceItemParams } from '../../services/dealRoomService';

const PILLAR_ALLOWED_CATEGORIES: Record<string, string[]> = {
  'dd-brand-legal': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-trademark': ['IDENTITY_BUSINESS', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-franchise-agreement': ['AGREEMENT_DRAFT', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-fees-royalties': ['FINANCIAL', 'FRANCHISE_DISCLOSURE', 'AGREEMENT_DRAFT', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-financials': ['FINANCIAL', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-outlet-performance': ['FINANCIAL', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-location-feasibility': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-property-lease': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-licenses-approvals': ['IDENTITY_BUSINESS', 'PROPERTY_LOCATION', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-training-operations': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-investor-readiness': ['FINANCIAL', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
};

function checkMobileDocEligibility(doc: DealDocument, itemId: string): { eligible: boolean; reason?: string } {
  if (doc.isInternalOnly) {
    return { eligible: false, reason: 'Internal broker document' };
  }
  const allowed = PILLAR_ALLOWED_CATEGORIES[itemId];
  if (allowed && !allowed.includes(doc.category)) {
    return { eligible: false, reason: `Incompatible category (${doc.category})` };
  }
  const primary = String(doc.relatedDiligenceItem || '').trim();
  const ver = Number(doc.currentVersion || 1);
  const additional = Array.isArray(doc.additionalAuthorizedPillars)
    ? doc.additionalAuthorizedPillars
        .filter((ap) => ap?.itemId && (ap.documentVersion === undefined || Number(ap.documentVersion) === ver))
        .map((ap) => String(ap.itemId).trim())
    : [];
  if (!primary && additional.length === 0) {
    return { eligible: false, reason: 'Unassigned generic document' };
  }
  if (primary !== itemId && !additional.includes(itemId)) {
    return { eligible: false, reason: `Assigned to ${primary || 'another pillar'}` };
  }
  return { eligible: true };
}

interface UpdateDiligenceModalProps {
  visible: boolean;
  item: DueDiligenceCategoryItem | null;
  documents?: DealDocument[];
  onClose: () => void;
  onUpdate: (itemId: string, params: UpdateDiligenceItemParams) => Promise<any>;
  isInternalPrivileged?: boolean;
}

const STATUS_OPTIONS: { label: string; value: DueDiligenceItemStatus; color: string }[] = [
  { label: 'Pending Review', value: 'PENDING', color: colors.slate[500] },
  { label: 'Under Review', value: 'UNDER_REVIEW', color: colors.accent.gold },
  { label: 'Approved & Verified', value: 'APPROVED', color: colors.success.DEFAULT },
  { label: 'Clarification Required', value: 'NEEDS_CLARIFICATION', color: colors.warning.DEFAULT },
  { label: 'Rejected / Flagged', value: 'REJECTED', color: colors.error },
];

export const UpdateDiligenceModal: React.FC<UpdateDiligenceModalProps> = ({
  visible,
  item,
  documents = [],
  onClose,
  onUpdate,
  isInternalPrivileged = false,
}) => {
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<DueDiligenceItemStatus>(item?.status || 'PENDING');
  const [notes, setNotes] = useState(item?.notes || '');
  const [reviewerNotes, setReviewerNotes] = useState(item?.reviewerNotes || '');
  const [clarificationRequest, setClarificationRequest] = useState(
    item?.clarificationRequest || ''
  );
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [isUpdating, setIsUpdating] = useState(false);

  useEffect(() => {
    if (item) {
      setStatus(item.status || 'PENDING');
      setNotes(item.notes || '');
      setReviewerNotes(item.reviewerNotes || '');
      setClarificationRequest(item.clarificationRequest || '');
      setSelectedEvidenceIds(
        Array.isArray(item.evidenceDocuments)
          ? item.evidenceDocuments.map((d: any) => String(d?._id || d)).filter(Boolean)
          : []
      );
    }
  }, [item, visible]);

  if (!item) return null;

  const handleSave = async () => {
    try {
      setIsUpdating(true);
      await onUpdate(item.itemId, {
        status,
        notes: notes.trim() || undefined,
        reviewerNotes: reviewerNotes.trim() || undefined,
        clarificationRequest: clarificationRequest.trim() || undefined,
        evidenceDocumentIds: selectedEvidenceIds,
      });
      onClose();
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Could not update diligence item');
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={[styles.modalContent, { paddingBottom: Math.max(insets.bottom + spacing.md, spacing.lg) }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.categoryLabel}>{item.category.toUpperCase()}</Text>
              <Text style={styles.title} numberOfLines={1}>
                {item.title}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={24} color={colors.text.muted} />
            </Pressable>
          </View>

          <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* Status Selection */}
            <Text style={styles.fieldLabel}>Checklist Status *</Text>
            <View style={styles.statusList}>
              {STATUS_OPTIONS.map((opt) => {
                const isSelected = status.toUpperCase() === opt.value.toUpperCase();
                // Non-privileged users (investors/brand) cannot set review/approval statuses
                const isDisabled =
                  !isInternalPrivileged &&
                  ['APPROVED', 'REJECTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION'].includes(opt.value);

                return (
                  <Pressable
                    key={opt.value}
                    style={[
                      styles.statusOption,
                      isSelected && styles.statusOptionActive,
                      isDisabled && styles.statusOptionDisabled,
                    ]}
                    disabled={isDisabled}
                    onPress={() => setStatus(opt.value)}
                  >
                    <View style={[styles.statusDot, { backgroundColor: opt.color }]} />
                    <Text
                      style={[
                        styles.statusOptionText,
                        isSelected && styles.statusOptionTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                    {isSelected && (
                      <Ionicons name="checkmark-circle" size={18} color={colors.primary.DEFAULT} />
                    )}
                  </Pressable>
                );
              })}
            </View>

            {/* Clarification Request */}
            <Input
              label="Action / Clarification Required"
              placeholder="Specify requirements or missing documentation..."
              value={clarificationRequest}
              onChangeText={setClarificationRequest}
              multiline
              numberOfLines={2}
            />

            {/* Notes */}
            <Input
              label="Audit Notes"
              placeholder="Add audit observations or compliance findings..."
              value={notes}
              onChangeText={setNotes}
              multiline
              numberOfLines={3}
            />

            {/* Supporting Evidence Documents */}
            <Text style={styles.fieldLabel}>Supporting Evidence Documents</Text>
            <View style={{ marginBottom: spacing.md, gap: spacing.xs }}>
              {documents.filter((d) => !d.isInternalOnly).length === 0 ? (
                <Text style={{ ...typography.caption, color: colors.text.muted }}>
                  No non-internal Vault documents available.
                </Text>
              ) : (
                documents
                  .filter((d) => !d.isInternalOnly)
                  .map((d) => {
                    const checked = selectedEvidenceIds.includes(d._id);
                    const eligibility = checkMobileDocEligibility(d, item.itemId);
                    if (!eligibility.eligible && !checked) {
                      return (
                        <View
                          key={d._id}
                          style={{
                            padding: spacing.xs,
                            borderRadius: borderRadius.sm,
                            backgroundColor: colors.background,
                            borderWidth: 1,
                            borderColor: colors.border,
                            opacity: 0.6,
                          }}
                        >
                          <Text style={{ ...typography.caption, color: colors.text.muted }}>
                            {d.title} (v{d.currentVersion} • {d.status}) — {eligibility.reason}
                          </Text>
                        </View>
                      );
                    }
                    return (
                      <Pressable
                        key={d._id}
                        onPress={() =>
                          setSelectedEvidenceIds((prev) =>
                            checked ? prev.filter((x) => x !== d._id) : [...prev, d._id]
                          )
                        }
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: spacing.xs,
                          padding: spacing.xs,
                          borderRadius: borderRadius.sm,
                          borderWidth: 1,
                          borderColor: !eligibility.eligible ? colors.error : colors.border,
                          backgroundColor: !eligibility.eligible ? '#FEE2E2' : colors.surface,
                        }}
                      >
                        <Ionicons
                          name={checked ? 'checkbox' : 'square-outline'}
                          size={18}
                          color={!eligibility.eligible ? colors.error : colors.primary.DEFAULT}
                        />
                        <Text style={{ ...typography.caption, color: colors.text.primary, flex: 1 }}>
                          {d.title} (v{d.currentVersion} • {d.status})
                          {!eligibility.eligible ? ` — Incompatible (${eligibility.reason}) — tap to remove` : ''}
                        </Text>
                      </Pressable>
                    );
                  })
              )}
            </View>

            {/* Reviewer Notes (for brokers / admins) */}
            {isInternalPrivileged && (
              <Input
                label="Internal Broker Audit Log"
                placeholder="Private broker notes..."
                value={reviewerNotes}
                onChangeText={setReviewerNotes}
                multiline
                numberOfLines={2}
              />
            )}
          </ScrollView>

          {/* Footer Actions */}
          <View style={styles.actionsRow}>
            <Button
              title="Cancel"
              variant="outline"
              onPress={onClose}
              style={{ flex: 1, marginRight: spacing.sm }}
            />
            <Button
              title="Save Status"
              variant="primary"
              loading={isUpdating}
              onPress={handleSave}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.lg,
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  categoryLabel: {
    ...typography.captionBold,
    color: colors.accent.teal,
    fontSize: 11,
    letterSpacing: 0.5,
  },
  title: {
    ...typography.h3,
    color: colors.text.primary,
    marginTop: 2,
  },
  scrollArea: {
    marginBottom: spacing.md,
  },
  fieldLabel: {
    ...typography.captionBold,
    color: colors.text.secondary,
    marginBottom: spacing.xs,
  },
  statusList: {
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  statusOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    backgroundColor: colors.slate[50],
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusOptionActive: {
    borderColor: colors.primary.DEFAULT,
    backgroundColor: 'rgba(49, 94, 251, 0.05)',
  },
  statusOptionDisabled: {
    opacity: 0.4,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: spacing.sm,
  },
  statusOptionText: {
    ...typography.body,
    fontSize: 13,
    color: colors.text.primary,
    flex: 1,
  },
  statusOptionTextActive: {
    fontWeight: '700',
    color: colors.primary.DEFAULT,
  },
  actionsRow: {
    flexDirection: 'row',
  },
});
