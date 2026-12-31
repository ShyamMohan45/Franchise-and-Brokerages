import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  ScrollView,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { colors, typography, spacing, borderRadius } from '../../theme';
import { DealDocument, DealDocumentStatus } from '../../types/dealRoom';
import { DealRoomService } from '../../services/dealRoomService';
import { Button } from '../Button';

const DILIGENCE_PILLAR_OPTIONS = [
  { id: 'dd-brand-legal', label: 'Brand Legal & Incorporation' },
  { id: 'dd-trademark', label: 'Trademark & IP' },
  { id: 'dd-franchise-agreement', label: 'Franchise Agreement & Terms' },
  { id: 'dd-fees-royalties', label: 'Fees & Royalties' },
  { id: 'dd-financials', label: 'Financial Statements' },
  { id: 'dd-outlet-performance', label: 'Outlet Performance' },
  { id: 'dd-location-feasibility', label: 'Location Feasibility' },
  { id: 'dd-property-lease', label: 'Property & Lease' },
  { id: 'dd-licenses-approvals', label: 'Licenses & Approvals' },
  { id: 'dd-training-operations', label: 'Training & Operations' },
  { id: 'dd-investor-readiness', label: 'Investor Readiness' },
];

interface DocumentReviewModalProps {
  visible: boolean;
  roomId?: string;
  doc: DealDocument | null;
  currentUserId?: string;
  currentUserRole?: string;
  downloading?: boolean;
  onClose: () => void;
  onDownload: (docId: string, fileName: string) => Promise<any>;
  onUpdateStatus: (
    docId: string,
    status: DealDocumentStatus,
    reviewerNotes?: string,
    options?: {
      expectedDocumentVersion?: number;
      expectedDocumentHash?: string;
      adminReviewedConfirmed?: boolean;
      rejectionReason?: string;
    }
  ) => Promise<any>;
  onRefresh: () => Promise<void>;
}

function formatIst(iso?: string): string {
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
}

export const DocumentReviewModal: React.FC<DocumentReviewModalProps> = ({
  visible,
  roomId,
  doc,
  currentUserId,
  currentUserRole,
  downloading = false,
  onClose,
  onDownload,
  onUpdateStatus,
  onRefresh,
}) => {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [reviewedConfirmed, setReviewedConfirmed] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [versionNote, setVersionNote] = useState('');
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const [selectedPillars, setSelectedPillars] = useState<string[]>([]);
  const [pillarJustification, setPillarJustification] = useState('');
  const [savingPillars, setSavingPillars] = useState(false);

  useEffect(() => {
    setMode(null);
    setReviewedConfirmed(false);
    setRejectionReason('');
    setReviewerNotes('');
    setErrorMessage('');
    setVersionNote('');
    const currentVer = Number(doc?.currentVersion || 1);
    const activeAdditional = Array.isArray(doc?.additionalAuthorizedPillars)
      ? doc!.additionalAuthorizedPillars
          .filter((ap) => ap?.itemId && (ap.documentVersion === undefined || Number(ap.documentVersion) === currentVer))
          .map((ap) => String(ap.itemId))
      : [];
    setSelectedPillars(activeAdditional);
    setPillarJustification('');
  }, [doc?._id, doc?.currentVersion, visible]);

  if (!doc) return null;

  const roleLower = String(currentUserRole || '').toLowerCase();
  const isAgreementDoc = doc.category === 'AGREEMENT_DRAFT';
  const isBrokerSelfUploaded =
    roleLower === 'broker' &&
    Boolean(doc.uploadedBy?._id && currentUserId && String(doc.uploadedBy._id) === String(currentUserId));
  const canApprove =
    !isBrokerSelfUploaded &&
    (!isAgreementDoc || roleLower === 'admin' || roleLower === 'super_admin') &&
    doc.status !== 'APPROVED' &&
    doc.status !== 'SUPERSEDED';
  const canReject =
    (!isAgreementDoc || roleLower === 'admin' || roleLower === 'super_admin') &&
    doc.status !== 'REJECTED' &&
    doc.status !== 'SUPERSEDED';
  const canMarkUnderReview = doc.status === 'SUBMITTED' || doc.status === 'REJECTED';

  const isAdminActor = roleLower === 'admin' || roleLower === 'super_admin';
  const canUploadNewVersion =
    Boolean(roomId) &&
    doc.status !== 'SUPERSEDED' &&
    (isAdminActor ||
      roleLower === 'broker' ||
      roleLower === 'business_owner' ||
      roleLower === 'brand_owner' ||
      Boolean(doc.uploadedBy?._id && currentUserId && String(doc.uploadedBy._id) === String(currentUserId)));

  const handleUploadNewVersion = async () => {
    if (!roomId || uploadingVersion) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf'],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      setUploadingVersion(true);
      setErrorMessage('');
      await DealRoomService.uploadDocumentVersion(
        roomId,
        doc._id,
        {
          uri: asset.uri,
          name: asset.name || 'document-update.pdf',
          mimeType: asset.mimeType || 'application/pdf',
        },
        versionNote.trim() || undefined
      );
      setVersionNote('');
      await onRefresh();
      Alert.alert('Version Uploaded', 'New document version uploaded and queued for review.');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to upload document version.');
    } finally {
      setUploadingVersion(false);
    }
  };

  const handleSavePillarSharing = async () => {
    if (!roomId || savingPillars) return;
    if (pillarJustification.trim().length < 5) {
      setErrorMessage('Enter a sharing/revocation justification (min 5 characters).');
      return;
    }
    Alert.alert(
      'Update Pillar Sharing',
      `Apply ${selectedPillars.length} additional authorized pillar(s) for v${doc.currentVersion}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save Sharing',
          onPress: async () => {
            try {
              setSavingPillars(true);
              setErrorMessage('');
              await DealRoomService.updateDocumentPillarAssignments(roomId, doc._id, {
                additionalPillars: selectedPillars,
                justification: pillarJustification.trim(),
              });
              setPillarJustification('');
              await onRefresh();
              Alert.alert('Sharing Updated', 'Authorized diligence pillars updated for this version.');
            } catch (err: any) {
              setErrorMessage(err?.message || 'Failed to update pillar sharing.');
            } finally {
              setSavingPillars(false);
            }
          },
        },
      ]
    );
  };

  const handleMarkUnderReview = async () => {
    setSubmitting(true);
    setErrorMessage('');
    try {
      await onUpdateStatus(doc._id, 'UNDER_REVIEW', undefined, {
        expectedDocumentVersion: doc.currentVersion,
        expectedDocumentHash: doc.contentHash,
      });
      onClose();
    } catch (err: any) {
      if (err?.status === 409) {
        await onRefresh();
        setErrorMessage('Document version changed concurrently and has been refreshed.');
      } else {
        setErrorMessage(err?.message || 'Unable to mark document under review.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (!mode) return;
    if (mode === 'approve' && !reviewedConfirmed) {
      setErrorMessage('Please confirm that you have reviewed the current document version.');
      return;
    }
    if (mode === 'reject' && rejectionReason.trim().length < 5) {
      setErrorMessage('Please enter a rejection reason of at least 5 characters.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    try {
      await onUpdateStatus(
        doc._id,
        mode === 'approve' ? 'APPROVED' : 'REJECTED',
        reviewerNotes.trim() || undefined,
        {
          expectedDocumentVersion: doc.currentVersion,
          expectedDocumentHash: doc.contentHash,
          adminReviewedConfirmed: mode === 'approve' ? true : undefined,
          rejectionReason: mode === 'reject' ? rejectionReason.trim() : undefined,
        }
      );
      onClose();
    } catch (err: any) {
      if (err?.status === 409) {
        await onRefresh();
        setErrorMessage('Document changed concurrently and has been refreshed. Please review again.');
      } else {
        setErrorMessage(err?.message || 'Failed to update document status.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Review Vault Document</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.text.primary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            <View style={styles.metaCard}>
              <Text style={styles.docTitle}>{doc.title}</Text>
              <Text style={styles.metaText}>
                Category: {doc.category.replace(/_/g, ' ')} • v{doc.currentVersion} • {doc.status}
              </Text>
              <Text style={styles.metaText}>File: {doc.fileName}</Text>
              <Text style={styles.metaText}>
                Uploaded by {doc.uploadedBy?.fullName || 'Participant'} on {formatIst(doc.uploadedAt)}
              </Text>
              {doc.contentHash && (
                <Text style={styles.hashText}>SHA-256: {doc.contentHash}</Text>
              )}
            </View>

            <View style={styles.downloadRow}>
              <Button
                title={downloading ? 'Downloading...' : 'Download / Preview Current Version'}
                variant="secondary"
                size="sm"
                loading={downloading}
                onPress={() => onDownload(doc._id, doc.fileName)}
              />
            </View>

            {isBrokerSelfUploaded && doc.status !== 'APPROVED' && (
              <View style={styles.warningBox}>
                <Ionicons name="shield-outline" size={16} color="#B45309" />
                <Text style={styles.warningText}>
                  Uploaded by you — an Admin or Super Admin must review and approve this document.
                </Text>
              </View>
            )}

            {!mode && (
              <View style={styles.actionRow}>
                {canMarkUnderReview && (
                  <Button
                    title="Mark Under Review"
                    variant="secondary"
                    size="sm"
                    loading={submitting}
                    onPress={handleMarkUnderReview}
                  />
                )}
                {canApprove && (
                  <Button
                    title="Approve"
                    variant="primary"
                    size="sm"
                    onPress={() => {
                      setErrorMessage('');
                      setMode('approve');
                    }}
                  />
                )}
                {canReject && (
                  <Button
                    title="Reject"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      setErrorMessage('');
                      setMode('reject');
                    }}
                  />
                )}
              </View>
            )}

            {mode === 'approve' && (
              <View style={styles.formSection}>
                <Pressable
                  style={styles.checkboxRow}
                  onPress={() => setReviewedConfirmed((prev) => !prev)}
                >
                  <Ionicons
                    name={reviewedConfirmed ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={colors.primary.DEFAULT}
                  />
                  <Text style={styles.checkboxLabel}>
                    I confirm I have reviewed v{doc.currentVersion} of this document and approve it as Deal Room evidence.
                  </Text>
                </Pressable>
                <Text style={styles.inputLabel}>Internal Reviewer Notes (optional)</Text>
                <TextInput
                  style={styles.textArea}
                  value={reviewerNotes}
                  onChangeText={setReviewerNotes}
                  placeholder="Optional internal audit note..."
                  multiline
                />
              </View>
            )}

            {mode === 'reject' && (
              <View style={styles.formSection}>
                <Text style={styles.inputLabel}>Rejection Reason (required, min 5 chars)</Text>
                <TextInput
                  style={styles.textArea}
                  value={rejectionReason}
                  onChangeText={setRejectionReason}
                  placeholder="Explain why this document is rejected..."
                  multiline
                />
                <Text style={styles.inputLabel}>Internal Reviewer Notes (optional)</Text>
                <TextInput
                  style={styles.textArea}
                  value={reviewerNotes}
                  onChangeText={setReviewerNotes}
                  placeholder="Optional internal audit note..."
                  multiline
                />
              </View>
            )}

            {Boolean(errorMessage) && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            {/* Version History & New Version Upload */}
            {Array.isArray(doc.versions) && doc.versions.length > 0 && (
              <View style={styles.formSection}>
                <Text style={styles.inputLabel}>Version History ({doc.versions.length})</Text>
                {doc.versions.map((ver, idx) => (
                  <Text key={idx} style={styles.metaText}>
                    • v{ver.versionNumber}: {ver.changeNote || 'Uploaded'} ({formatIst(ver.uploadedAt)})
                  </Text>
                ))}
              </View>
            )}

            {canUploadNewVersion && (
              <View style={styles.formSection}>
                <Text style={styles.inputLabel}>Upload New Version (PDF)</Text>
                <TextInput
                  style={styles.textArea}
                  value={versionNote}
                  onChangeText={setVersionNote}
                  placeholder="Optional version change note..."
                />
                <Button
                  title={uploadingVersion ? 'Uploading Version...' : 'Select PDF & Upload New Version'}
                  variant="secondary"
                  size="sm"
                  loading={uploadingVersion}
                  disabled={uploadingVersion}
                  onPress={handleUploadNewVersion}
                />
              </View>
            )}

            {/* Admin-Only Multi-Pillar Evidence Sharing */}
            {isAdminActor && !isAgreementDoc && Boolean(roomId) && doc.status !== 'SUPERSEDED' && (
              <View style={styles.formSection}>
                <Text style={styles.inputLabel}>
                  Manage Additional Authorized Pillars (v{doc.currentVersion})
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {DILIGENCE_PILLAR_OPTIONS.filter((p) => p.id !== doc.relatedDiligenceItem).map((p) => {
                    const active = selectedPillars.includes(p.id);
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() =>
                          setSelectedPillars((prev) =>
                            prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                          )
                        }
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 5,
                          borderRadius: borderRadius.sm,
                          borderWidth: 1,
                          borderColor: active ? colors.primary.DEFAULT : colors.border,
                          backgroundColor: active ? '#EFF6FF' : colors.background,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '600',
                            color: active ? colors.primary.DEFAULT : colors.text.secondary,
                          }}
                        >
                          {active ? '✓ ' : ''}{p.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  style={styles.textArea}
                  value={pillarJustification}
                  onChangeText={setPillarJustification}
                  placeholder="Justification for sharing or revoking pillars (min 5 chars)..."
                  multiline
                />
                <Button
                  title={savingPillars ? 'Saving Sharing...' : 'Save Pillar Sharing'}
                  variant="secondary"
                  size="sm"
                  loading={savingPillars}
                  disabled={savingPillars}
                  onPress={handleSavePillarSharing}
                />
              </View>
            )}
          </ScrollView>

          {mode && (
            <View style={styles.footer}>
              <Button
                title="Back"
                variant="secondary"
                size="sm"
                onPress={() => setMode(null)}
                disabled={submitting}
              />
              <Button
                title={submitting ? 'Saving...' : mode === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={submitting || (mode === 'approve' && !reviewedConfirmed)}
                onPress={handleSubmit}
              />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    maxHeight: '85%',
    padding: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    ...typography.bodyBold,
    fontSize: typography.fontSizes.lg,
    color: colors.text.primary,
  },
  body: {
    marginTop: spacing.md,
  },
  metaCard: {
    backgroundColor: colors.background,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  docTitle: {
    ...typography.bodyBold,
    color: colors.text.primary,
  },
  metaText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  hashText: {
    fontSize: 10,
    color: colors.text.muted,
    marginTop: 4,
  },
  downloadRow: {
    marginTop: spacing.md,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
    borderWidth: 1,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    marginTop: spacing.md,
  },
  warningText: {
    ...typography.caption,
    color: '#92400E',
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  formSection: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    backgroundColor: '#ECFDF5',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  checkboxLabel: {
    ...typography.caption,
    color: colors.text.primary,
    flex: 1,
  },
  inputLabel: {
    ...typography.captionBold,
    color: colors.text.secondary,
  },
  textArea: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    minHeight: 72,
    textAlignVertical: 'top',
    color: colors.text.primary,
  },
  errorBox: {
    marginTop: spacing.md,
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
    borderWidth: 1,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
  },
  errorText: {
    ...typography.caption,
    color: '#B91C1C',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    paddingTop: spacing.md,
    marginTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
