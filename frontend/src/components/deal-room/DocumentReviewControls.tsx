'use client';

import React, { useState } from 'react';
import { Eye, Download, CheckCircle2, XCircle, Clock, AlertCircle, ShieldAlert, Share2 } from 'lucide-react';
import { api } from '@/lib/api';
import {
  formatAgreementRoleLabel,
  formatIstTimestamp,
  getActiveAdditionalPillarIds,
  isCategoryAllowedForPillar,
} from '@/lib/agreementWorkflow';

export interface VaultDocumentReviewTarget {
  _id: string;
  title: string;
  fileName: string;
  category: string;
  status: string;
  currentVersion: number;
  contentHash?: string;
  uploadedAt: string;
  reviewedAt?: string;
  rejectionReason?: string;
  reviewerNotes?: string;
  isInternalOnly?: boolean;
  relatedDiligenceItem?: string;
  additionalAuthorizedPillars?: Array<{ itemId: string; documentVersion?: number; authorizedAt?: string }>;
  uploadedBy?: { _id?: string; fullName: string; role: string };
  reviewedBy?: { fullName: string; role: string };
}

interface DocumentReviewControlsProps {
  roomId: string;
  doc: VaultDocumentReviewTarget;
  currentUserId?: string;
  currentUserRole?: string;
  linkedPillars?: string[];
  checklistItems?: Array<{ itemId: string; title: string }>;
  onReviewDocument: (docId: string, mode: 'preview' | 'download') => Promise<void>;
  onActionComplete: () => Promise<void>;
  reviewingDoc?: boolean;
}

export default function DocumentReviewControls({
  roomId,
  doc,
  currentUserId,
  currentUserRole,
  linkedPillars = [],
  checklistItems = [],
  onReviewDocument,
  onActionComplete,
  reviewingDoc = false,
}: DocumentReviewControlsProps) {
  const [modalMode, setModalMode] = useState<'approve' | 'reject' | null>(null);
  const [showPillarModal, setShowPillarModal] = useState(false);
  const [primaryPillarInput, setPrimaryPillarInput] = useState('');
  const [additionalPillarsInput, setAdditionalPillarsInput] = useState<string[]>([]);
  const [sharingJustification, setSharingJustification] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [reviewedConfirmed, setReviewedConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackSuccess, setFeedbackSuccess] = useState('');

  const roleLower = String(currentUserRole || '').toLowerCase();
  const isStaffReviewer = roleLower === 'broker' || roleLower === 'admin' || roleLower === 'super_admin';
  const isAdminOrSuper = roleLower === 'admin' || roleLower === 'super_admin';
  if (!isStaffReviewer || doc.category === 'AGREEMENT_DRAFT') {
    return null;
  }

  const activeAdditionalIds = getActiveAdditionalPillarIds(doc);
  const openPillarModal = () => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setPrimaryPillarInput(String(doc.relatedDiligenceItem || ''));
    setAdditionalPillarsInput(activeAdditionalIds);
    setSharingJustification('');
    setShowPillarModal(true);
  };

  const handleSavePillarAssignments = async () => {
    if (additionalPillarsInput.length > 0 && sharingJustification.trim().length < 5) {
      setFeedbackError('Please provide a justification (min 5 characters) for cross-pillar sharing.');
      return;
    }
    setSubmitting(true);
    setFeedbackError('');
    try {
      const res = await api.patch(`/deal-rooms/${roomId}/documents/${doc._id}/pillar-assignments`, {
        primaryPillar: primaryPillarInput,
        additionalPillars: additionalPillarsInput,
        justification: sharingJustification.trim() || undefined,
        expectedDocumentVersion: doc.currentVersion,
      });
      if (res.success) {
        setShowPillarModal(false);
        setFeedbackSuccess('Document pillar assignments updated.');
        await onActionComplete();
      } else {
        setFeedbackError(res.message || 'Unable to update pillar assignments.');
      }
    } catch (err: any) {
      if (err?.status === 409) {
        await onActionComplete();
        setFeedbackError('Document changed concurrently and has been refreshed.');
      } else {
        setFeedbackError(err?.message || 'Unable to update pillar assignments.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isBrokerSelfUploaded =
    roleLower === 'broker' &&
    Boolean(doc.uploadedBy?._id && currentUserId && String(doc.uploadedBy._id) === String(currentUserId));

  const statusUpper = String(doc.status || '').toUpperCase();
  const canMarkUnderReview = statusUpper === 'SUBMITTED' || statusUpper === 'REJECTED';
  const canApprove = !isBrokerSelfUploaded && statusUpper !== 'APPROVED' && statusUpper !== 'SUPERSEDED';
  const canReject = statusUpper !== 'REJECTED' && statusUpper !== 'SUPERSEDED';

  const handleOpenModal = (mode: 'approve' | 'reject') => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setRejectionReason('');
    setReviewerNotes('');
    setReviewedConfirmed(false);
    setModalMode(mode);
  };

  const handleQuickUnderReview = async () => {
    setSubmitting(true);
    setFeedbackError('');
    setFeedbackSuccess('');
    try {
      const res = await api.patch(`/deal-rooms/${roomId}/documents/${doc._id}/status`, {
        status: 'UNDER_REVIEW',
        expectedDocumentVersion: doc.currentVersion,
        expectedDocumentHash: doc.contentHash,
      });
      if (res.success) {
        setFeedbackSuccess('Document marked as Under Review.');
        await onActionComplete();
      } else {
        setFeedbackError(res.message || 'Unable to update document status.');
      }
    } catch (err: any) {
      if (err?.status === 409) {
        await onActionComplete();
        setFeedbackError('Document changed concurrently and has been refreshed.');
      } else {
        setFeedbackError(err?.message || 'Unable to update document status.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDecision = async () => {
    if (!modalMode) return;
    if (modalMode === 'approve' && !reviewedConfirmed) {
      setFeedbackError('Please confirm that you have reviewed the current document version.');
      return;
    }
    if (modalMode === 'reject' && rejectionReason.trim().length < 5) {
      setFeedbackError('Please enter a rejection reason of at least 5 characters.');
      return;
    }

    setSubmitting(true);
    setFeedbackError('');
    setFeedbackSuccess('');
    try {
      const payload: Record<string, any> = {
        status: modalMode === 'approve' ? 'APPROVED' : 'REJECTED',
        expectedDocumentVersion: doc.currentVersion,
        expectedDocumentHash: doc.contentHash,
        reviewerNotes: reviewerNotes.trim() || undefined,
      };
      if (modalMode === 'approve') {
        payload.adminReviewedConfirmed = true;
      } else {
        payload.rejectionReason = rejectionReason.trim();
      }

      const res = await api.patch(`/deal-rooms/${roomId}/documents/${doc._id}/status`, payload);
      if (res.success) {
        setModalMode(null);
        setFeedbackSuccess(
          modalMode === 'approve'
            ? `Document v${doc.currentVersion} approved.`
            : 'Document rejected. Dependent diligence items will require re-review if previously approved.'
        );
        await onActionComplete();
      } else {
        setFeedbackError(res.message || 'Unable to update document status.');
      }
    } catch (err: any) {
      if (err?.status === 409) {
        await onActionComplete();
        setFeedbackError(
          `${err?.message || 'Document version changed.'} The latest document state has been refreshed.`
        );
      } else {
        setFeedbackError(err?.message || 'Unable to update document status.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pt-2 border-t border-[#E7ECF2] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
          <span>Uploaded: {formatIstTimestamp(doc.uploadedAt)}</span>
          {doc.contentHash && (
            <span className="font-mono text-[10px] bg-slate-100 px-1.5 py-0.5 rounded">
              SHA-256: {doc.contentHash.slice(0, 12)}...
            </span>
          )}
          {doc.relatedDiligenceItem ? (
            <span className="text-[10px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
              Primary Pillar: {doc.relatedDiligenceItem}
            </span>
          ) : (
            <span className="text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
              Unassigned Pillar
            </span>
          )}
          {activeAdditionalIds.length > 0 && (
            <span className="text-[10px] font-medium text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
              Shared: {activeAdditionalIds.join(', ')}
            </span>
          )}
          {linkedPillars.length > 0 && (
            <span className="text-[10px] font-medium text-[#315EFB] bg-[#EFF4FF] px-2 py-0.5 rounded">
              Linked: {linkedPillars.join(', ')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdminOrSuper && checklistItems.length > 0 && (
            <button
              type="button"
              disabled={submitting}
              onClick={openPillarModal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold disabled:opacity-50"
            >
              <Share2 className="w-3 h-3" />
              Manage Pillar Sharing
            </button>
          )}
          {canMarkUnderReview && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleQuickUnderReview}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#14243A] text-[11px] font-semibold disabled:opacity-50"
            >
              <Clock className="w-3 h-3" />
              Mark Under Review
            </button>
          )}
          {canApprove && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOpenModal('approve')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
            >
              <CheckCircle2 className="w-3 h-3" />
              Approve Document
            </button>
          )}
          {canReject && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOpenModal('reject')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold disabled:opacity-50"
            >
              <XCircle className="w-3 h-3" />
              Reject Document
            </button>
          )}
        </div>
      </div>

      {isBrokerSelfUploaded && statusUpper !== 'APPROVED' && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>Uploaded by you — an Admin or Super Admin must review and approve this document.</span>
        </div>
      )}

      {feedbackError && !modalMode && (
        <div className="flex items-center gap-1.5 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1.5 rounded-lg">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{feedbackError}</span>
        </div>
      )}
      {feedbackSuccess && !modalMode && (
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-lg">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      {showPillarModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
              <h3 className="text-sm font-bold text-[#14243A]">Manage Pillar Assignments &amp; Sharing</h3>
              <button
                type="button"
                onClick={() => setShowPillarModal(false)}
                className="text-[#64748B] hover:text-[#14243A] text-lg font-bold"
              >
                ✕
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[#14243A] font-semibold mb-1">Primary Assigned Pillar</label>
                <select
                  value={primaryPillarInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPrimaryPillarInput(val);
                    setAdditionalPillarsInput((prev) => prev.filter((p) => p !== val));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                >
                  <option value="">-- Unassigned (General Vault) --</option>
                  {checklistItems
                    .filter((ci) => isCategoryAllowedForPillar(ci.itemId, doc.category))
                    .map((ci) => (
                      <option key={ci.itemId} value={ci.itemId}>
                        {ci.title} ({ci.itemId})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[#14243A] font-semibold mb-1">
                  Additional Authorized Pillars (Category-Compatible Only)
                </label>
                <div className="max-h-36 overflow-y-auto space-y-1.5 border border-[#E7ECF2] rounded-xl p-2.5">
                  {checklistItems
                    .filter(
                      (ci) =>
                        ci.itemId !== primaryPillarInput &&
                        isCategoryAllowedForPillar(ci.itemId, doc.category)
                    )
                    .map((ci) => {
                      const checked = additionalPillarsInput.includes(ci.itemId);
                      return (
                        <label key={ci.itemId} className="flex items-center gap-2 text-[11px] text-[#14243A] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setAdditionalPillarsInput((prev) => [...prev, ci.itemId]);
                              } else {
                                setAdditionalPillarsInput((prev) => prev.filter((x) => x !== ci.itemId));
                              }
                            }}
                          />
                          <span>{ci.title}</span>
                        </label>
                      );
                    })}
                </div>
              </div>
              {additionalPillarsInput.length > 0 && (
                <div>
                  <label className="block text-[#14243A] font-semibold mb-1">
                    Cross-Pillar Sharing Justification (min 5 chars) *
                  </label>
                  <textarea
                    rows={2}
                    value={sharingJustification}
                    onChange={(e) => setSharingJustification(e.target.value)}
                    placeholder="Explain why this document legitimately covers multiple pillars..."
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                  />
                </div>
              )}
              {feedbackError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-[11px]">
                  {feedbackError}
                </div>
              )}
            </div>
            <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2]">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowPillarModal(false)}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleSavePillarAssignments}
                className="btn-primary py-2 px-5 text-xs font-semibold"
              >
                {submitting ? 'Saving...' : 'Save Assignments'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalMode && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
              <h3 className="text-sm font-bold text-[#14243A]">
                {modalMode === 'approve' ? 'Approve Vault Document' : 'Reject Vault Document'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="text-[#64748B] hover:text-[#14243A] text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="bg-[#F8FAFC] border border-[#E7ECF2] rounded-xl p-3 space-y-1.5 text-[11px] text-[#475569]">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[#14243A] text-xs">{doc.title}</strong>
                <span className="font-semibold bg-slate-200/70 px-1.5 py-0.5 rounded">
                  v{doc.currentVersion} • {doc.status}
                </span>
              </div>
              <p>
                Category: <strong>{doc.category.replace(/_/g, ' ')}</strong> • File: {doc.fileName}
              </p>
              {doc.uploadedBy?.fullName && (
                <p>
                  Uploaded by {doc.uploadedBy.fullName} ({formatAgreementRoleLabel(doc.uploadedBy.role)}) on{' '}
                  {formatIstTimestamp(doc.uploadedAt)}
                </p>
              )}
              {doc.contentHash && (
                <p className="font-mono text-[10px] break-all">SHA-256: {doc.contentHash}</p>
              )}
              {linkedPillars.length > 0 && (
                <p>Linked Diligence Pillars: {linkedPillars.join(', ')}</p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={reviewingDoc}
                onClick={() => onReviewDocument(doc._id, 'preview')}
                className="btn-secondary py-1.5 px-3 text-[11px] inline-flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                Preview Current Version
              </button>
              <button
                type="button"
                disabled={reviewingDoc}
                onClick={() => onReviewDocument(doc._id, 'download')}
                className="btn-secondary py-1.5 px-3 text-[11px] inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>

            {modalMode === 'approve' ? (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer text-[11px] text-[#14243A]">
                <input
                  type="checkbox"
                  checked={reviewedConfirmed}
                  onChange={(e) => setReviewedConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-400"
                />
                <span>
                  I confirm that I have previewed or downloaded version <strong>v{doc.currentVersion}</strong> of this
                  document and approve it as verified Deal Room evidence.
                </span>
              </label>
            ) : (
              <div>
                <label className="block text-[#14243A] font-semibold mb-1">
                  Rejection Reason (visible to participants, min 5 chars) *
                </label>
                <textarea
                  rows={3}
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Explain why this document is rejected and what needs to be corrected..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                />
              </div>
            )}

            <div>
              <label className="block text-[#64748B] font-semibold mb-1">
                Internal Reviewer Notes (optional, staff only)
              </label>
              <textarea
                rows={2}
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                placeholder="Optional internal audit note..."
                className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
              />
            </div>

            {feedbackError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-[11px]">
                {feedbackError}
              </div>
            )}

            <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2]">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalMode(null)}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || (modalMode === 'approve' && !reviewedConfirmed)}
                onClick={handleSubmitDecision}
                className={`py-2 px-5 rounded-xl text-xs font-semibold text-white disabled:opacity-50 ${
                  modalMode === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {submitting
                  ? 'Saving...'
                  : modalMode === 'approve'
                  ? 'Confirm Approval'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
