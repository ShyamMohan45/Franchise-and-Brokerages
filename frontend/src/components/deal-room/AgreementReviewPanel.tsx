'use client';

import React, { useState } from 'react';
import { Eye, Download, CheckCircle2, XCircle, ShieldAlert, AlertCircle } from 'lucide-react';
import { api } from '@/lib/api';
import {
  formatAgreementRoleLabel,
  formatIstTimestamp,
  getAgreementStatusPresentation,
} from '@/lib/agreementWorkflow';

export interface AgreementReviewTarget {
  docId: string;
  title: string;
  agreementVersion?: number;
  documentVersion: number;
  documentHash?: string;
  documentStatus: string;
  uploadedByName?: string;
  uploadedByRole?: string;
  uploadedAt?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  reviewerNotes?: string;
  hasAdminReviewed?: boolean;
  isAgreementImmutable?: boolean;
  roomStage?: string;
  finalExecutionStatus?: string;
}

interface AgreementReviewPanelProps {
  roomId: string;
  target: AgreementReviewTarget;
  onReviewDocument: (docId: string, mode: 'preview' | 'download') => Promise<void>;
  onActionComplete: () => Promise<void>;
  reviewingDoc?: boolean;
  compact?: boolean;
}

export default function AgreementReviewPanel({
  roomId,
  target,
  onReviewDocument,
  onActionComplete,
  reviewingDoc = false,
  compact = false,
}: AgreementReviewPanelProps) {
  const [modalMode, setModalMode] = useState<'approve' | 'reject' | null>(null);
  const [notes, setNotes] = useState('');
  const [adminConfirmedCheck, setAdminConfirmedCheck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackSuccess, setFeedbackSuccess] = useState('');

  const statusUpper = String(target.documentStatus || '').toUpperCase();
  const canApproveOrReject =
    !target.isAgreementImmutable && statusUpper !== 'APPROVED' && statusUpper !== 'SUPERSEDED';

  const statusInfo = getAgreementStatusPresentation(
    {
      status: target.isAgreementImmutable ? 'commercially_confirmed' : 'out_for_signature',
      agreementDocumentId: target.docId,
      documentStatus: statusUpper,
    },
    {
      roomStage: target.roomStage,
      finalExecutionStatus: target.finalExecutionStatus,
    }
  );

  const handleOpenModal = (mode: 'approve' | 'reject') => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setNotes('');
    setAdminConfirmedCheck(false);
    setModalMode(mode);
  };

  const handleSubmitDecision = async () => {
    if (!modalMode) return;
    if (modalMode === 'approve' && !adminConfirmedCheck) {
      setFeedbackError('Please confirm that you have reviewed the current agreement draft PDF.');
      return;
    }
    if (modalMode === 'reject' && notes.trim().length < 5) {
      setFeedbackError('Please provide a meaningful rejection reason (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    setFeedbackError('');
    try {
      const res = await api.patch(
        `/deal-rooms/${roomId}/documents/${target.docId}/status`,
        {
          status: modalMode === 'approve' ? 'APPROVED' : 'REJECTED',
          reviewerNotes: notes.trim() || undefined,
          expectedDocumentVersion: target.documentVersion,
          expectedDocumentHash: target.documentHash,
          adminReviewedConfirmed: modalMode === 'approve' ? true : undefined,
        }
      );

      if (res.success) {
        setModalMode(null);
        setFeedbackSuccess(
          modalMode === 'approve'
            ? `Agreement draft v${target.documentVersion} approved for participant review.`
            : `Agreement draft v${target.documentVersion} rejected; revision requested.`
        );
        await onActionComplete();
      } else {
        setFeedbackError(res.message || 'Unable to update agreement review status.');
      }
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to update agreement review status.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#BFD3FE] dark:border-blue-900/60 bg-[#EFF4FF]/70 dark:bg-slate-900/70 p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[#315EFB]" />
            Administrative Agreement Review
          </div>
          {!compact && (
            <div className="text-[11px] text-[#64748B] dark:text-slate-400 space-y-0.5">
              <div>
                <strong className="text-[#14243A] dark:text-slate-200">{target.title}</strong>
                {target.agreementVersion ? ` • Agreement v${target.agreementVersion}` : ''} • Draft v{target.documentVersion}
              </div>
              {target.uploadedByName && (
                <div>
                  Uploaded by {target.uploadedByName} ({formatAgreementRoleLabel(target.uploadedByRole)})
                  {target.uploadedAt ? ` • ${formatIstTimestamp(target.uploadedAt)}` : ''}
                </div>
              )}
              {target.documentHash && (
                <div className="font-mono text-[10px] break-all">SHA-256: {target.documentHash}</div>
              )}
              {target.reviewedByName && target.reviewedAt && (
                <div>
                  Last reviewed by {target.reviewedByName} on {formatIstTimestamp(target.reviewedAt)}
                </div>
              )}
            </div>
          )}
        </div>
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white dark:bg-slate-800 border border-[#E7ECF2] dark:border-slate-700 text-[#14243A] dark:text-slate-200">
          {statusInfo.label}
        </span>
      </div>

      {feedbackSuccess && (
        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium">
          {feedbackSuccess}
        </div>
      )}
      {feedbackError && !modalMode && (
        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{feedbackError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onReviewDocument(target.docId, 'preview')}
          disabled={reviewingDoc}
          className="btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
        >
          <Eye className="w-3.5 h-3.5" />
          Review Agreement PDF
        </button>
        <button
          type="button"
          onClick={() => onReviewDocument(target.docId, 'download')}
          disabled={reviewingDoc}
          className="btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          Download Agreement PDF
        </button>

        {canApproveOrReject && (
          <>
            <button
              type="button"
              onClick={() => handleOpenModal('approve')}
              disabled={submitting}
              className="py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve Agreement
            </button>
            <button
              type="button"
              onClick={() => handleOpenModal('reject')}
              disabled={submitting}
              className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              Reject Agreement
            </button>
          </>
        )}
      </div>

      {modalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="agreement-review-modal-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-[#E7ECF2] dark:border-slate-700">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-700">
              <h4 id="agreement-review-modal-title" className="text-sm font-bold text-[#14243A] dark:text-slate-100">
                {modalMode === 'approve' ? 'Approve Franchise Agreement Draft' : 'Reject Franchise Agreement Draft'}
              </h4>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close review modal"
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-base font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E7ECF2] dark:border-slate-700 text-[11px] space-y-1 text-[#64748B] dark:text-slate-300">
              <div>
                <strong className="text-[#14243A] dark:text-slate-100">{target.title}</strong> (Draft v{target.documentVersion})
              </div>
              {target.documentHash && <div className="font-mono break-all">SHA-256: {target.documentHash}</div>}
            </div>

            {modalMode === 'approve' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                Administrative approval enables participant review and commercial confirmation only. It does not confirm on behalf of any participant, complete due diligence, finalize the Deal Room, close CRM deals, or trigger commissions.
              </div>
            )}

            {feedbackError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">
                {feedbackError}
              </div>
            )}

            <div className="space-y-1">
              <label className="block font-semibold text-[#14243A] dark:text-slate-200 text-xs">
                {modalMode === 'approve' ? 'Optional Review Notes' : 'Rejection Reason (Required)'}
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  modalMode === 'approve'
                    ? 'Optional administrative review notes...'
                    : 'Explain what corrections or clauses are required before resubmission...'
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#14243A] dark:text-slate-100 text-xs"
              />
            </div>

            {modalMode === 'approve' && (
              <label className="flex items-start gap-2 text-xs text-[#14243A] dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adminConfirmedCheck}
                  onChange={(e) => setAdminConfirmedCheck(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#315EFB]"
                />
                <span>
                  I confirm I have accessed and reviewed this exact PDF draft version (v{target.documentVersion}) as Administrator.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E7ECF2] dark:border-slate-700">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                disabled={submitting}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitDecision}
                disabled={submitting}
                className={`py-2 px-4 rounded-xl text-white font-semibold text-xs disabled:opacity-50 ${
                  modalMode === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {submitting
                  ? 'Saving...'
                  : modalMode === 'approve'
                  ? 'Confirm Administrative Approval'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
