'use client';

import React, { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { api, ApiRequestError } from '@/lib/api';
import { useRoomLive } from '@/providers/LiveProvider';
import { useAuth } from '@/providers/AuthProvider';
import { EmailVerificationBanner } from '@/components/auth/EmailVerificationBanner';
import DealRoomMeetingsSection from '@/components/meetings/DealRoomMeetingsSection';
import {
  DealMeeting,
  fromIstDateTimeLocalInput,
  sanitizeMeetingHttpsUrl,
} from '@/lib/meetingLifecycle';
import AgreementReviewPanel from '@/components/deal-room/AgreementReviewPanel';
import DocumentReviewControls from '@/components/deal-room/DocumentReviewControls';
import {
  AGREEMENT_MAX_PDF_MB,
  AGREEMENT_MISSING_DOCUMENT_COPY,
  canAdminReviewAgreement,
  canConfirmAgreement,
  canUploadAgreementDraftCategory,
  evaluateDocumentEligibilityForPillar,
  formatAgreementRoleLabel,
  formatDealValueOrNotRecorded,
  formatIstTimestamp,
  getAgreementConfirmationHelperText,
  getAgreementStatusPresentation,
  shouldShowSignatoryControls,
} from '@/lib/agreementWorkflow';
import {
  Briefcase,
  FileText,
  MessageSquare,
  Send,
  CheckCircle2,
  Clock,
  ArrowLeft,
  Download,
  ShieldCheck,
  PenTool,
  Lock,
  UserCheck,
  Building,
  AlertCircle,
  Upload,
  Filter,
  CheckSquare,
  Eye,
  Plus,
  RefreshCw,
  AlertTriangle,
  FileCheck,
  Calendar,
  Video,
} from 'lucide-react';

interface DealDoc {
  _id: string;
  title: string;
  fileName: string;
  category: string;
  fileSize: number;
  mimeType: string;
  status: string;
  isInternalOnly: boolean;
  relatedDiligenceItem?: string;
  additionalAuthorizedPillars?: Array<{ itemId: string; documentVersion?: number; authorizedAt?: string }>;
  currentVersion: number;
  contentHash?: string;
  approvedVersion?: number;
  approvedContentHash?: string;
  rejectionReason?: string;
  uploadedAt: string;
  reviewedAt?: string;
  reviewerNotes?: string;
  uploadedBy?: { _id?: string; fullName: string; role: string };
  reviewedBy?: { fullName: string; role: string };
}

interface DiligenceItem {
  itemId: string;
  category: string;
  title: string;
  description: string;
  status: string;
  effectiveStatus?: string;
  isEffectivelyApproved?: boolean;
  requiresReReview?: boolean;
  reReviewReason?: string;
  isMandatory?: boolean;
  notes: string;
  reviewerNotes?: string;
  clarificationRequest?: string;
  evidenceInvalidationReason?: string;
  evidenceInvalidatedAt?: string;
  evidenceDocuments?: any[];
}

interface Message {
  _id?: string;
  sender: { _id?: string; fullName?: string; email?: string; role?: string } | string;
  senderRole?: string;
  text: string;
  isInternal?: boolean;
  createdAt: string;
  relatedDiligenceItem?: string;
}

interface Signatory {
  role: string;
  userId: string;
  name: string;
  email?: string;
  status: 'pending' | 'signed' | 'declined';
  signedAt?: string;
  signedVersion?: number;
  confirmationMethod?: string;
  agreementDocumentHash?: string;
  consentAccepted?: boolean;
  otpVerifiedAt?: string;
  declinedAt?: string;
  declinedReason?: string;
}

interface Milestone {
  title: string;
  completed: boolean;
  completedAt?: string;
}

interface DealRoomDetail {
  _id: string;
  __v?: number;
  deal?: string | { _id: string };
  dealRef?: string | { _id: string };
  roomName: string;
  targetTerritory: string;
  stage: string;
  ndaSigned: boolean;
  ndaStatus?: 'pending' | 'accepted';
  hasVerifiedNda?: boolean;
  ndaVersion?: number;
  ndaTerms?: {
    version: number;
    title: string;
    brandName: string;
    targetTerritory: string;
    summary: string;
    clauses: Array<{ heading: string; body: string }>;
  };
  completionPercentage?: number;
  outstandingCount?: number;
  rejectedOrClarificationCount?: number;
  legalDisclaimer?: string;
  userRoleInRoom?: string;
  isInternalPrivileged?: boolean;
  dealMilestones: Milestone[];
  signatureRequest: {
    status: 'draft' | 'out_for_signature' | 'commercially_confirmed' | 'completed' | 'cancelled';
    documentTitle: string;
    documentUrl?: string;
    agreementVersion?: number;
    agreementDocumentId?: string;
    agreementDocumentVersion?: number;
    agreementDocumentHash?: string;
    documentStatus?: string;
    documentAvailable?: boolean;
    documentUpdatedAt?: string;
    documentUploadedAt?: string;
    documentUploadedByName?: string;
    documentUploadedByRole?: string;
    documentReviewedAt?: string;
    documentReviewedByName?: string;
    rejectionReason?: string;
    reviewerNotes?: string;
    requireBrokerApproval?: boolean;
    otpRequired?: boolean;
    activeOtpChallenge?: {
      challengeId: string;
      maskedEmail: string;
      expiresAt: string;
      resendAvailableAt: string;
      attemptsRemaining: number;
      resendsRemaining: number;
    } | null;
    cancelledAt?: string;
    cancellationReason?: string;
    commerciallyConfirmedAt?: string;
    currentUserHasReviewed?: boolean;
    currentUserHasConfirmed?: boolean;
    currentUserIsRequiredSignatory?: boolean;
    adminHasReviewedCurrentVersion?: boolean;
    missingPrerequisites?: string[];
    acknowledgmentType?: string;
    participants: Signatory[];
    completedAt?: string;
  };
  franchiseListing?: {
    brandName: string;
    industry: string;
    slug: string;
    investmentRange?: { min: number; max: number };
  };
  franchisor?: { fullName: string; email: string };
  finalExecution?: {
    enabled?: boolean;
    status?: string;
    documentId?: string;
    documentTitle?: string;
    documentVersion?: number;
    documentHash?: string;
    executionNotes?: string;
    reviewNotes?: string;
    submittedAt?: string;
    reviewedAt?: string;
  };
  businessOwner?: { fullName: string; email: string };
  investor?: { fullName: string; email: string };
  broker?: { fullName: string; email: string };
  assignedBroker?: { fullName: string; email: string };
  financialTerms?: {
    status?: 'not_set' | 'proposed' | 'approved' | 'rejected';
    version?: number;
    dealValue?: number | null;
    dealValuePaise?: number | null;
    franchiseFee?: number | null;
    franchiseFeePaise?: number | null;
    calculationBasis?: 'total_investment' | 'franchise_fee' | 'fixed_fee' | string;
    currency?: string;
    proposalNotes?: string;
    proposedBy?: { _id?: string; fullName?: string; role?: string } | string;
    proposedAt?: string;
    reviewedBy?: { _id?: string; fullName?: string; role?: string } | string;
    reviewedAt?: string;
    reviewNotes?: string;
    rejectionReason?: string;
  };
}

function useMessageRevision() {
  const revision = React.useRef(0);
  return React.useCallback(() => {
    const stamp = ++revision.current;
    return () => stamp === revision.current;
  }, []);
}

export default function DealRoomDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const roomId = resolvedParams.id;
  const { user, refreshUser } = useAuth();

  const [room, setRoom] = useState<DealRoomDetail | null>(null);
  const [documents, setDocuments] = useState<DealDoc[]>([]);
  const [diligenceItems, setDiligenceItems] = useState<DiligenceItem[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [meetings, setMeetings] = useState<DealMeeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'checklist' | 'documents' | 'chat' | 'meetings' | 'esign'>('checklist');
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [otpRequesting, setOtpRequesting] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpSuccess, setOtpSuccess] = useState('');
  const [otpCooldownSec, setOtpCooldownSec] = useState(0);
  const [otpExpirySec, setOtpExpirySec] = useState(0);
  const [declineModalOpen, setDeclineModalOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [declining, setDeclining] = useState(false);
  const [declineError, setDeclineError] = useState('');
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [finalExecDocId, setFinalExecDocId] = useState('');
  const [finalExecNotes, setFinalExecNotes] = useState('');
  const [finalExecReviewNotes, setFinalExecReviewNotes] = useState('');
  const [finalExecBusy, setFinalExecBusy] = useState(false);
  const [finalExecError, setFinalExecError] = useState('');
  const [finModalMode, setFinModalMode] = useState<null | 'propose' | 'remediate'>(null);
  const [finDealValueInput, setFinDealValueInput] = useState('');
  const [finFranchiseFeeInput, setFinFranchiseFeeInput] = useState('');
  const [finBasisInput, setFinBasisInput] = useState<'deal_value' | 'franchise_fee' | 'fixed'>('deal_value');
  const [finNotesInput, setFinNotesInput] = useState('');
  const [finAckExisting, setFinAckExisting] = useState(false);
  const [finConfirmCheck, setFinConfirmCheck] = useState(false);
  const [finRejectModalOpen, setFinRejectModalOpen] = useState(false);
  const [finRejectReason, setFinRejectReason] = useState('');
  const [finBusy, setFinBusy] = useState(false);
  const [finError, setFinError] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    if (
      requestedTab === 'checklist' ||
      requestedTab === 'documents' ||
      requestedTab === 'chat' ||
      requestedTab === 'meetings' ||
      requestedTab === 'esign'
    ) {
      setActiveTab(requestedTab);
    }
  }, []);

  // Chat input
  const [chatInput, setChatInput] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);

  // Document upload state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('BRAND_PROFILE');
  const [docRelatedDiligenceItem, setDocRelatedDiligenceItem] = useState('');
  const [docInternal, setDocInternal] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  // Meeting schedule state
  const [showMeetingModal, setShowMeetingModal] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingType, setMeetingType] = useState('negotiation');
  const [meetingStartTime, setMeetingStartTime] = useState('');
  const [meetingEndTime, setMeetingEndTime] = useState('');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [meetingAgenda, setMeetingAgenda] = useState('');
  const [schedulingMeeting, setSchedulingMeeting] = useState(false);
  const [meetingError, setMeetingError] = useState('');

  // Category filter
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  // E-Sign / Commercial Confirmation
  const [signing, setSigning] = useState(false);
  const [signSuccess, setSignSuccess] = useState(false);
  const [signError, setSignError] = useState('');
  const [signConsentChecked, setSignConsentChecked] = useState(false);
  const [reviewingAgreement, setReviewingAgreement] = useState(false);

  // Confidentiality NDA Acceptance
  const [ndaChecked, setNdaChecked] = useState(false);
  const [acceptingNda, setAcceptingNda] = useState(false);
  const [ndaError, setNdaError] = useState('');
  const [docsNdaRequired, setDocsNdaRequired] = useState(false);

  // Diligence update modal
  const [editingItem, setEditingItem] = useState<DiligenceItem | null>(null);
  const [newStatus, setNewStatus] = useState('');
  const [newReviewerNotes, setNewReviewerNotes] = useState('');
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [updatingItem, setUpdatingItem] = useState(false);
  const [diligenceSaveError, setDiligenceSaveError] = useState('');

  const nextRevision = useMessageRevision();
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const refreshMessages = async (target = room?._id || roomId) => {
    const current = nextRevision();
    const result = await api.get<Message[]>(`/deal-rooms/${target}/messages`);
    if (current() && result.success && result.data) setMessages(result.data);
  };
  const viewer = user?.id || user?._id;
  const latest = [...messages].reverse().find(m => !m.isInternal);
  const latestSender = typeof latest?.sender === 'object' ? latest.sender?._id : latest?.sender;
  const live = useRoomLive(room?._id || roomId, activeTab === 'chat' && !!room && !!viewer, refreshMessages,
    latestSender && latestSender !== viewer ? latest?._id : undefined);
  useEffect(() => {
    setMessages([]);
    setChatInput('');
    setIsInternalNote(false);
    return () => { nextRevision(); };
  }, [roomId,viewer,nextRevision]);

  const fetchRoomData = async () => {
    try {
      // 1. Fetch Room Details
      const roomData = await api.get<DealRoomDetail>(`/deal-rooms/${roomId}`);
      if (roomData.success && roomData.data) {
        setRoom(roomData.data);
      }

      // 2. Fetch Documents (handle 403 NDA_REQUIRED / MUTUAL_CONSENT_REQUIRED cleanly)
      try {
        const docsData = await api.get<DealDoc[]>(`/deal-rooms/${roomId}/documents`);
        setDocsNdaRequired(false);
        if (docsData.success && docsData.data) {
          setDocuments(docsData.data);
        }
      } catch (docErr: any) {
        if (
          docErr instanceof ApiRequestError &&
          docErr.status === 403 &&
          (docErr.code === 'NDA_REQUIRED' || docErr.code === 'MUTUAL_CONSENT_REQUIRED')
        ) {
          setDocsNdaRequired(true);
          setDocuments([]);
        } else {
          throw docErr;
        }
      }

      // 3. Fetch Due Diligence
      const ddData = await api.get<{ items: DiligenceItem[] }>(`/deal-rooms/${roomId}/due-diligence`);
      if (ddData.success && ddData.data?.items) {
        setDiligenceItems(ddData.data.items);
      }

      // 4. Fetch Messages
      await refreshMessages(roomData.data?._id || roomId);

      // 5. Fetch Meetings
      const meetData = await api.get<DealMeeting[]>(`/deal-rooms/${roomId}/meetings`);
      if (meetData.success && meetData.data) {
        setMeetings(meetData.data);
      }
    } catch (err) {
      console.error('Error fetching deal room data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoomData();
  }, [roomId]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || sending) return;
    setSending(true);
    setChatError('');

    try {
      const data = await api.post<Message>(`/deal-rooms/${room?._id || roomId}/messages`, {
        text: chatInput,
        isInternal: isInternalNote,
      });
      if (data.success && data.data) {
        nextRevision();
        setMessages(prev => prev.some(m => m._id === data.data!._id) ? prev : [...prev, data.data!]);
        void refreshMessages().catch(() => {});
        setChatInput('');
        setIsInternalNote(false);
      }
    } catch {
      setChatError('Could not confirm delivery. Check the conversation before retrying.');
    } finally {
      setSending(false);
    }
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      setUploadError('Please select a file to upload');
      return;
    }

    setUploading(true);
    setUploadError('');

    const formData = new FormData();
    formData.append('file', uploadFile);
    formData.append('title', docTitle || uploadFile.name);
    formData.append('category', docCategory);
    const isAgreementUpload =
      docCategory === 'AGREEMENT_DRAFT' || docCategory === 'EXECUTED_AGREEMENT';
    if (docRelatedDiligenceItem && !isAgreementUpload) {
      formData.append('relatedDiligenceItem', docRelatedDiligenceItem);
    }
    if (docInternal && !isAgreementUpload) {
      formData.append('isInternalOnly', 'true');
    }

    try {
      const data = await api.upload<any>(`/deal-rooms/${roomId}/documents`, formData);
      if (data.success) {
        const uploadedId = data.data?._id;
        setShowUploadModal(false);
        setUploadFile(null);
        setDocTitle('');
        setDocRelatedDiligenceItem('');
        setDocInternal(false);
        await fetchRoomData();
        if (docCategory === 'EXECUTED_AGREEMENT' && uploadedId) {
          setFinalExecDocId(uploadedId);
          setFinalExecError('');
        }
      } else {
        setUploadError(data.message || 'Upload failed');
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (docId: string, fileName: string) => {
    try {
      const blob = await api.fetchBlob(`/deal-rooms/${roomId}/documents/${docId}/download`);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (e: any) {
      alert(e?.message || 'Download forbidden or unavailable.');
    }
  };

  const handlePreview = async (docId: string) => {
    try {
      const blob = await api.fetchBlob(
        `/deal-rooms/${roomId}/documents/${docId}/download?preview=true`
      );
      const url = window.URL.createObjectURL(blob);
      window.open(url, '_blank');
    } catch (e: any) {
      alert(e?.message || 'Preview forbidden or unavailable.');
    }
  };

  const handleReviewDocumentById = async (docId: string, mode: 'preview' | 'download', fallbackTitle?: string) => {
    setReviewingAgreement(true);
    setSignError('');
    try {
      const query = mode === 'preview' ? '?preview=true' : '';
      const blob = await api.fetchBlob(
        `/deal-rooms/${roomId}/documents/${docId}/download${query}`
      );
      const url = window.URL.createObjectURL(blob);
      if (mode === 'preview') {
        window.open(url, '_blank');
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${fallbackTitle || room?.signatureRequest?.documentTitle || 'agreement-draft'}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }
      await fetchRoomData();
    } catch (e: any) {
      setSignError(e?.message || 'Unable to access agreement document for review.');
    } finally {
      setReviewingAgreement(false);
    }
  };

  const handleReviewAgreement = async (mode: 'preview' | 'download') => {
    const docId = room?.signatureRequest?.agreementDocumentId;
    if (!docId) return;
    await handleReviewDocumentById(docId, mode);
  };

  const handleScheduleMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (schedulingMeeting) return;
    if (!meetingTitle.trim() || !meetingStartTime || !meetingEndTime || !meetingAgenda.trim()) {
      setMeetingError('Please complete all required meeting fields.');
      return;
    }
    const startIso = fromIstDateTimeLocalInput(meetingStartTime);
    const endIso = fromIstDateTimeLocalInput(meetingEndTime);
    const trimmedUrl = meetingUrl.trim();
    if (!startIso || !endIso) {
      setMeetingError('Please provide valid IST start and end times.');
      return;
    }
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setMeetingError('End time must be after start time.');
      return;
    }
    if (trimmedUrl && !sanitizeMeetingHttpsUrl(trimmedUrl)) {
      setMeetingError('Meeting link must be a valid https:// URL or left blank.');
      return;
    }
    setSchedulingMeeting(true);
    setMeetingError('');

    try {
      const data = await api.post(`/deal-rooms/${roomId}/meetings`, {
        title: meetingTitle.trim(),
        meetingType,
        scheduledStartTime: startIso,
        scheduledEndTime: endIso,
        meetingUrl: trimmedUrl,
        agenda: meetingAgenda.trim(),
      });
      if (data.success && data.data) {
        setShowMeetingModal(false);
        setMeetingTitle('');
        setMeetingStartTime('');
        setMeetingEndTime('');
        setMeetingUrl('');
        setMeetingAgenda('');
        fetchRoomData();
      } else {
        setMeetingError(data.message || 'Failed to schedule meeting.');
      }
    } catch (err: any) {
      setMeetingError(err?.message || 'Unable to schedule meeting. Please try again.');
    } finally {
      setSchedulingMeeting(false);
    }
  };

  const handleUpdateDiligenceItem = async () => {
    if (!editingItem) return;
    setUpdatingItem(true);
    setDiligenceSaveError('');

    try {
      const data = await api.patch(
        `/deal-rooms/${roomId}/due-diligence/${editingItem.itemId}`,
        {
          status: newStatus || editingItem.status,
          reviewerNotes: newReviewerNotes,
          evidenceDocumentIds: selectedEvidenceIds,
        }
      );
      if (data.success) {
        setEditingItem(null);
        setDiligenceSaveError('');
        await fetchRoomData();
      } else {
        setDiligenceSaveError(data.message || 'Failed to update diligence item');
      }
    } catch (e: any) {
      setDiligenceSaveError(e?.message || 'Failed to update diligence item');
    } finally {
      setUpdatingItem(false);
    }
  };

  const handleAcceptNda = async () => {
    if (acceptingNda || room?.hasVerifiedNda) {
      return;
    }
    if (!ndaChecked) {
      setNdaError('Please confirm the Confidentiality NDA terms before accepting.');
      return;
    }
    setAcceptingNda(true);
    setNdaError('');
    try {
      const data = await api.post(`/deal-rooms/${roomId}/nda/accept`, {
        accepted: true,
        ndaVersion: room?.ndaVersion || 1,
      });
      if (data.success) {
        setDocsNdaRequired(false);
        await fetchRoomData();
      } else {
        setNdaError(data.message || 'Unable to accept Confidentiality NDA.');
      }
    } catch (err: any) {
      // Refresh authoritative NDA state on ambiguous gateway/network failures before allowing retry
      const isAmbiguous =
        !(err instanceof ApiRequestError) ||
        err.status >= 500 ||
        err.status === 404;
      if (isAmbiguous) {
        await fetchRoomData();
      }
      setNdaError(
        err?.message || 'Unable to accept Confidentiality NDA. Please verify your connection and retry.'
      );
    } finally {
      setAcceptingNda(false);
    }
  };

  useEffect(() => {
    const challenge = room?.signatureRequest?.activeOtpChallenge;
    if (!challenge) {
      setOtpCooldownSec(0);
      setOtpExpirySec(0);
      return;
    }
    const updateCountdowns = () => {
      const now = Date.now();
      const exp = Math.max(0, Math.ceil((new Date(challenge.expiresAt).getTime() - now) / 1000));
      const cool = Math.max(0, Math.ceil((new Date(challenge.resendAvailableAt).getTime() - now) / 1000));
      setOtpExpirySec(exp);
      setOtpCooldownSec(cool);
    };
    updateCountdowns();
    const timer = setInterval(updateCountdowns, 1000);
    return () => clearInterval(timer);
  }, [room?.signatureRequest?.activeOtpChallenge?.challengeId, room?.signatureRequest?.activeOtpChallenge?.expiresAt, room?.signatureRequest?.activeOtpChallenge?.resendAvailableAt]);

  const handleRequestOtp = async () => {
    if (otpRequesting || otpCooldownSec > 0) return;
    const sigReq = room?.signatureRequest;
    if (!sigReq?.agreementDocumentId || !sigReq?.agreementDocumentHash) {
      setOtpError('An approved agreement draft must be loaded before requesting a verification code.');
      return;
    }
    setOtpRequesting(true);
    setOtpError('');
    setOtpSuccess('');
    try {
      const res = await api.post<any>(`/deal-rooms/${roomId}/agreement/otp/request`, {
        agreementVersion: sigReq.agreementVersion || 1,
        agreementDocumentId: sigReq.agreementDocumentId,
        agreementDocumentVersion: sigReq.agreementDocumentVersion || 1,
        agreementDocumentHash: sigReq.agreementDocumentHash,
      });
      if (res.success) {
        setOtpSuccess(res.message || 'Verification code sent to your registered email.');
        await fetchRoomData();
      } else {
        setOtpError(res.message || 'Unable to send verification code.');
      }
    } catch (err: any) {
      if (err instanceof ApiRequestError && err.status === 409) {
        await fetchRoomData();
      }
      setOtpError(err?.message || 'Unable to send verification code. Please check your connection.');
    } finally {
      setOtpRequesting(false);
    }
  };

  const handleSignDocument = async () => {
    if (signing) return;
    if (!signConsentChecked) {
      setSignError('Please check the explicit commercial acknowledgment box before confirming.');
      return;
    }
    const cleanOtp = otpCodeInput.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setSignError('Please enter the 6-digit email verification code sent to your registered email.');
      return;
    }
    setSigning(true);
    setSignError('');
    try {
      const data = await api.post(`/deal-rooms/${roomId}/sign`, {
        agreementVersion: room?.signatureRequest?.agreementVersion || 1,
        agreementDocumentId: room?.signatureRequest?.agreementDocumentId,
        agreementDocumentVersion: room?.signatureRequest?.agreementDocumentVersion,
        agreementDocumentHash: room?.signatureRequest?.agreementDocumentHash,
        consentAccepted: true,
        otpCode: cleanOtp,
      });
      if (data.success) {
        setSignSuccess(true);
        setSignConsentChecked(false);
        setOtpCodeInput('');
        setOtpSuccess('');
        await fetchRoomData();
      } else {
        setSignError(data.message || 'Unable to confirm agreement.');
      }
    } catch (err: any) {
      if (err instanceof ApiRequestError && (err.status === 409 || err.code === 'OTP_PREREQUISITES_CHANGED' || err.code === 'OTP_INVALIDATED')) {
        setSignConsentChecked(false);
        setOtpCodeInput('');
        await fetchRoomData();
      }
      setSignError(err?.message || 'Unable to record agreement confirmation.');
    } finally {
      setSigning(false);
    }
  };

  const handleDeclineAgreement = async () => {
    if (declining) return;
    if (declineReason.trim().length < 5) {
      setDeclineError('Please enter a decline reason (at least 5 characters).');
      return;
    }
    setDeclining(true);
    setDeclineError('');
    try {
      const res = await api.post(`/deal-rooms/${roomId}/agreement/decline`, {
        reason: declineReason.trim(),
      });
      if (res.success) {
        setDeclineModalOpen(false);
        setDeclineReason('');
        setOtpCodeInput('');
        await fetchRoomData();
      } else {
        setDeclineError(res.message || 'Unable to decline agreement.');
      }
    } catch (err: any) {
      setDeclineError(err?.message || 'Unable to decline agreement.');
    } finally {
      setDeclining(false);
    }
  };

  const handleCancelAgreement = async () => {
    if (cancelling) return;
    if (cancelReason.trim().length < 5) {
      setCancelError('Please enter a cancellation reason (at least 5 characters).');
      return;
    }
    setCancelling(true);
    setCancelError('');
    try {
      const res = await api.post(`/deal-rooms/${roomId}/agreement/cancel`, {
        reason: cancelReason.trim(),
      });
      if (res.success) {
        setCancelModalOpen(false);
        setCancelReason('');
        setOtpCodeInput('');
        await fetchRoomData();
      } else {
        setCancelError(res.message || 'Unable to cancel agreement workflow.');
      }
    } catch (err: any) {
      setCancelError(err?.message || 'Unable to cancel agreement workflow.');
    } finally {
      setCancelling(false);
    }
  };

  const openFinancialModal = (mode: 'propose' | 'remediate') => {
    const ft = room?.financialTerms;
    setFinDealValueInput(ft?.dealValue !== null && ft?.dealValue !== undefined ? String(ft.dealValue) : '');
    setFinFranchiseFeeInput(ft?.franchiseFee !== null && ft?.franchiseFee !== undefined ? String(ft.franchiseFee) : '');
    setFinBasisInput(
      ft?.calculationBasis === 'franchise_fee' || ft?.calculationBasis === 'fixed'
        ? ft.calculationBasis
        : 'deal_value'
    );
    setFinNotesInput('');
    setFinAckExisting(false);
    setFinConfirmCheck(false);
    setFinError('');
    setFinModalMode(mode);
  };

  const handleSubmitFinancialModal = async () => {
    if (finBusy || !finModalMode) return;
    const parsedDealValue = Number(finDealValueInput);
    if (!Number.isFinite(parsedDealValue) || parsedDealValue < 0) {
      setFinError('Please enter a valid non-negative negotiated deal value in INR.');
      return;
    }
    const parsedFee = finFranchiseFeeInput.trim() === '' ? undefined : Number(finFranchiseFeeInput);
    if (parsedFee !== undefined && (!Number.isFinite(parsedFee) || parsedFee < 0)) {
      setFinError('Please enter a valid non-negative franchise fee in INR.');
      return;
    }
    if (finModalMode === 'remediate') {
      if (finNotesInput.trim().length < 10) {
        setFinError('Super Admin justification must be at least 10 characters.');
        return;
      }
      if (!finConfirmCheck) {
        setFinError('Please confirm that you have verified the executed financial terms.');
        return;
      }
    }

    setFinBusy(true);
    setFinError('');
    try {
      const res =
        finModalMode === 'propose'
          ? await api.post(`/deal-rooms/${roomId}/financial-terms/propose`, {
              dealValue: parsedDealValue,
              ...(parsedFee !== undefined ? { franchiseFee: parsedFee } : {}),
              calculationBasis: finBasisInput,
              ...(finNotesInput.trim() ? { proposalNotes: finNotesInput.trim() } : {}),
            })
          : await api.post(`/deal-rooms/${roomId}/financial-terms/remediate`, {
              dealValue: parsedDealValue,
              ...(parsedFee !== undefined ? { franchiseFee: parsedFee } : {}),
              calculationBasis: finBasisInput,
              expectedRoomVersion: room?.__v ?? 0,
              justification: finNotesInput.trim(),
              confirmRemediation: true,
              acknowledgeExistingFinancialRecords: finAckExisting,
            });
      if (res.success) {
        setFinModalMode(null);
        await fetchRoomData();
      } else {
        setFinError(res.message || 'Unable to save financial terms.');
      }
    } catch (err: any) {
      setFinError(err?.message || 'Unable to save financial terms.');
    } finally {
      setFinBusy(false);
    }
  };

  const handleReviewFinancialTerms = async (decision: 'APPROVED' | 'REJECTED') => {
    if (finBusy) return;
    if (decision === 'REJECTED' && finRejectReason.trim().length < 5) {
      setFinError('Please enter a rejection reason (at least 5 characters).');
      return;
    }
    setFinBusy(true);
    setFinError('');
    try {
      const res = await api.patch(`/deal-rooms/${roomId}/financial-terms/review`, {
        status: decision,
        expectedVersion: room?.financialTerms?.version ?? 0,
        ...(decision === 'REJECTED' ? { rejectionReason: finRejectReason.trim() } : {}),
      });
      if (res.success) {
        setFinRejectModalOpen(false);
        setFinRejectReason('');
        await fetchRoomData();
      } else {
        setFinError(res.message || 'Unable to review financial terms.');
      }
    } catch (err: any) {
      setFinError(err?.message || 'Unable to review financial terms.');
    } finally {
      setFinBusy(false);
    }
  };

  const handleSubmitFinalExecution = async () => {
    if (finalExecBusy) return;
    if (!finalExecDocId) {
      setFinalExecError('Select an uploaded EXECUTED_AGREEMENT PDF document first.');
      return;
    }
    setFinalExecBusy(true);
    setFinalExecError('');
    try {
      const res = await api.post(`/deal-rooms/${roomId}/final-execution/submit`, {
        documentId: finalExecDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
        notes: finalExecNotes.trim() || undefined,
      });
      if (res.success) {
        setFinalExecNotes('');
        await fetchRoomData();
      } else {
        setFinalExecError(res.message || 'Failed to submit executed agreement.');
      }
    } catch (err: any) {
      setFinalExecError(err?.message || 'Failed to submit executed agreement.');
    } finally {
      setFinalExecBusy(false);
    }
  };

  const handleReviewFinalExecution = async (decision: 'approved' | 'rejected') => {
    if (finalExecBusy) return;
    if (decision === 'rejected' && finalExecReviewNotes.trim().length < 5) {
      setFinalExecError('Please enter review notes (at least 5 characters) when rejecting.');
      return;
    }
    setFinalExecBusy(true);
    setFinalExecError('');
    try {
      const res = await api.patch(`/deal-rooms/${roomId}/final-execution/review`, {
        status: decision === 'approved' ? 'APPROVED' : 'REJECTED',
        expectedDocumentVersion: room?.finalExecution?.documentVersion || 1,
        expectedDocumentHash: room?.finalExecution?.documentHash || '',
        adminReviewedConfirmed: decision === 'approved',
        reviewerNotes: decision === 'approved' ? finalExecReviewNotes.trim() || undefined : undefined,
        rejectionReason: decision === 'rejected' ? finalExecReviewNotes.trim() : undefined,
      });
      if (res.success) {
        setFinalExecReviewNotes('');
        await fetchRoomData();
      } else {
        setFinalExecError(res.message || 'Failed to review final execution.');
      }
    } catch (err: any) {
      setFinalExecError(err?.message || 'Failed to review final execution.');
    } finally {
      setFinalExecBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-[#F8FAFC] min-h-screen py-24 text-center space-y-4">
        <div className="w-8 h-8 border-4 border-[#315EFB] border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-[#64748B] font-medium">Accessing Authenticated Deal Room Vault...</p>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="bg-[#F8FAFC] min-h-screen py-24 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-rose-500 mx-auto" />
        <h2 className="text-xl font-bold text-[#14243A]">Deal Room Not Found</h2>
        <p className="text-xs text-[#64748B]">
          You may not be an authorized participant for this deal room, or it has not been initialized.
        </p>
        <Link href="/deal-room" className="btn-primary py-2 px-6 text-xs inline-flex">
          Return to Deal Rooms
        </Link>
      </div>
    );
  }

  const completionPct = room.completionPercentage || 0;
  const filteredDocs =
    selectedCategory === 'ALL'
      ? documents
      : documents.filter((d) => d.category === selectedCategory);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'APPROVED':
      case 'verified':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'UNDER_REVIEW':
      case 'in_review':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'SUBMITTED':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'IN_PROGRESS':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'REJECTED':
      case 'flagged':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'NEEDS_CLARIFICATION':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  return (
    <div className="bg-[#F8FAFC] min-h-screen py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between text-xs text-[#64748B]">
          <div className="flex items-center gap-2">
            <Link href="/deal-room" className="hover:text-[#315EFB] flex items-center gap-1 transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" />
              All Deal Rooms
            </Link>
            <span>/</span>
            <span className="text-[#14243A] font-semibold">{room.roomName}</span>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[11px]">
            Your Access Role: <strong className="capitalize">{room.userRoleInRoom || 'Authorized'}</strong>
          </span>
        </div>

        {/* Mandatory Brokerage Legal Disclaimer Banner */}
        <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-xl flex items-start gap-3 text-xs text-amber-800">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Diligence & Disclaimer Notice:</strong> All documents, checklist statuses, and communication
            items within this deal room are provided solely for brokerage due diligence facilitation and commercial
            evaluation. Document uploads and administrative reviews do not constitute formal legal verification,
            statutory compliance certification, or binding contractual warranties.
          </p>
        </div>

        {/* Room Header Card */}
        <div className="surface-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-[#EFF4FF] border border-[#BFD3FE] text-[#315EFB] text-[11px] font-semibold flex items-center gap-1">
                <Lock className="w-3 h-3" />
                Private Deal Room
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#E6F7F5] border border-[#C2EDE7] text-[#159D8B] text-[11px] font-semibold">
                Territory: {room.targetTerritory}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-700 text-[11px] font-semibold">
                Stage: {room.stage.replace('_', ' ')}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                  room.hasVerifiedNda
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {room.hasVerifiedNda ? 'Confidentiality NDA Verified' : 'NDA Pending Investor Acceptance'}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-[#14243A]">{room.roomName}</h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
              <span>Brand: <strong className="text-[#14243A]">{room.franchiseListing?.brandName || 'Brand'}</strong></span>
              <span>•</span>
              <span>Franchisor: <strong className="text-[#14243A]">{room.businessOwner?.fullName || room.franchisor?.fullName || 'Brand Owner'}</strong></span>
              <span>•</span>
              <span>Investor: <strong className="text-[#14243A]">{room.investor?.fullName || 'Investor'}</strong></span>
              <span>•</span>
              <span>Broker: <strong className="text-[#14243A]">{room.assignedBroker?.fullName || room.broker?.fullName || 'Assigned Broker'}</strong></span>
            </div>
          </div>

          {/* Diligence Completion Gauge */}
          <div className="flex items-center gap-4 bg-[#F8FAFC] p-4 rounded-xl border border-[#E7ECF2]">
            <div className="text-right">
              <span className="text-[10px] text-[#64748B] uppercase font-bold block">Due Diligence</span>
              <span className="text-2xl font-black text-[#315EFB]">{completionPct}%</span>
              <span className="text-[10px] text-[#64748B] block mt-0.5">Approved Items</span>
            </div>
            <div className="w-16 h-16 relative flex items-center justify-center">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                <path
                  className="text-slate-200"
                  strokeWidth="3.5"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <path
                  className="text-[#315EFB]"
                  strokeDasharray={`${completionPct}, 100`}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
              </svg>
            </div>
          </div>
        </div>

        {/* Reviewable Confidentiality NDA Terms Banner (visible prior to NDA acceptance) */}
        {!room.hasVerifiedNda && (
          <div className="surface-card p-5 border-amber-200 bg-amber-50/70 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
                <Lock className="w-4 h-4 text-amber-700" />
                <span>{room.ndaTerms?.title || `Confidentiality & Non-Disclosure Agreement (v${room.ndaVersion || 1})`}</span>
              </div>
              <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full">
                Required to Unlock Confidential Vault
              </span>
            </div>
            <p className="text-xs text-[#475569]">
              {room.ndaTerms?.summary ||
                'Confidential documents (FDDs, financials, SOPs) remain locked for this opportunity until the investor reviews and explicitly accepts these Confidentiality NDA terms.'}
            </p>
            {room.ndaTerms?.clauses && room.ndaTerms.clauses.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] bg-white/90 p-3.5 rounded-xl border border-amber-200">
                {room.ndaTerms.clauses.map((clause, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <div className="font-bold text-[#14243A]">{clause.heading}</div>
                    <p className="text-[#64748B] leading-relaxed">{clause.body}</p>
                  </div>
                ))}
              </div>
            )}
            {room.userRoleInRoom === 'investor' && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <label className="flex items-start gap-2 text-xs text-[#14243A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ndaChecked}
                    onChange={(e) => setNdaChecked(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-[#315EFB]"
                  />
                  <span>
                    I have reviewed all NDA terms (v{room.ndaVersion || 1}) and agree to strictly maintain confidentiality for this specific brand &amp; Deal Room.
                  </span>
                </label>
                <button
                  type="button"
                  onClick={handleAcceptNda}
                  disabled={acceptingNda || !ndaChecked}
                  className="btn-primary py-2 px-4 text-xs font-semibold shrink-0 disabled:opacity-50"
                >
                  {acceptingNda ? 'Recording Acceptance...' : 'Accept NDA Terms & Unlock Vault'}
                </button>
              </div>
            )}
            {ndaError && <p className="text-rose-600 text-[11px] font-medium">{ndaError}</p>}
          </div>
        )}

        {/* Main Tab Navigation */}
        <div className="flex border-b border-[#E7ECF2] gap-8 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('checklist')}
            className={`pb-3 flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === 'checklist'
                ? 'border-[#315EFB] text-[#315EFB]'
                : 'border-transparent text-[#64748B] hover:text-[#14243A]'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            Due Diligence Checklist (11 Items)
          </button>
          <button
            onClick={() => setActiveTab('documents')}
            className={`pb-3 flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === 'documents'
                ? 'border-[#315EFB] text-[#315EFB]'
                : 'border-transparent text-[#64748B] hover:text-[#14243A]'
            }`}
          >
            <FileText className="w-4 h-4" />
            Confidential Document Vault ({documents.length})
          </button>
          <button
            onClick={() => setActiveTab('chat')}
            className={`pb-3 flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === 'chat'
                ? 'border-[#315EFB] text-[#315EFB]'
                : 'border-transparent text-[#64748B] hover:text-[#14243A]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Deal Room Communication & Notes ({messages.length})
          </button>
          <button
            onClick={() => setActiveTab('meetings')}
            className={`pb-3 flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === 'meetings'
                ? 'border-[#315EFB] text-[#315EFB]'
                : 'border-transparent text-[#64748B] hover:text-[#14243A]'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Negotiation Meetings ({meetings.length})
          </button>
          <button
            onClick={() => setActiveTab('esign')}
            className={`pb-3 flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === 'esign'
                ? 'border-[#315EFB] text-[#315EFB]'
                : 'border-transparent text-[#64748B] hover:text-[#14243A]'
            }`}
          >
            <PenTool className="w-4 h-4" />
            Franchise Agreement E-Sign
          </button>
        </div>

        {/* TAB 1: Due Diligence Checklist */}
        {activeTab === 'checklist' && (
          <div className="space-y-6">
            <div className="surface-card p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
                <div>
                  <h3 className="text-sm font-bold text-[#14243A]">11-Item Due Diligence Verification Checklist</h3>
                  <p className="text-xs text-[#64748B]">
                    Covers statutory brand compliance, trademark rights, unit economics, and operational feasibility.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                    {diligenceItems.filter((i) => i.isEffectivelyApproved ?? (i.effectiveStatus === 'APPROVED' || i.status === 'APPROVED' || i.status === 'verified')).length} Approved
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold border border-amber-200">
                    {diligenceItems.filter((i) => {
                      const eff = i.effectiveStatus || i.status;
                      return eff === 'PENDING' || eff === 'IN_PROGRESS' || eff === 'SUBMITTED' || eff === 'UNDER_REVIEW';
                    }).length} Pending Review
                  </span>
                  {diligenceItems.some((i) => i.requiresReReview || i.effectiveStatus === 'EVIDENCE_REVIEW_REQUIRED') && (
                    <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 font-semibold border border-rose-200">
                      {diligenceItems.filter((i) => i.requiresReReview || i.effectiveStatus === 'EVIDENCE_REVIEW_REQUIRED').length} Review Required
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {diligenceItems.map((item, idx) => (
                  <div
                    key={item.itemId || idx}
                    className="p-4 rounded-xl bg-white border border-[#E7ECF2] hover:border-[#315EFB] transition-all space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] uppercase font-bold text-[#64748B] bg-slate-100 px-2 py-0.5 rounded">
                            {item.category}
                          </span>
                          <span
                            className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${
                              item.isMandatory !== false
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-slate-50 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {item.isMandatory !== false ? 'Mandatory' : 'Optional'}
                          </span>
                          <strong className="text-[#14243A] text-sm">{item.title}</strong>
                        </div>
                        <p className="text-[#64748B] leading-relaxed">{item.description}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border uppercase ${
                            (item.effectiveStatus || item.status) === 'EVIDENCE_REVIEW_REQUIRED'
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : getStatusColor(item.effectiveStatus || item.status)
                          }`}
                        >
                          {(item.effectiveStatus || item.status).replace(/_/g, ' ')}
                        </span>
                        {room.isInternalPrivileged && (
                          <button
                            onClick={() => {
                              setEditingItem(item);
                              setNewStatus(item.status);
                              setNewReviewerNotes(item.reviewerNotes || item.notes || '');
                              setDiligenceSaveError('');
                              setSelectedEvidenceIds(
                                Array.isArray(item.evidenceDocuments)
                                  ? item.evidenceDocuments.map((d: any) => d?._id || d).filter(Boolean)
                                  : []
                              );
                            }}
                            className="btn-secondary py-1 px-2.5 text-[11px]"
                          >
                            Review Item
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Attached Evidence Metadata */}
                    {Array.isArray(item.evidenceDocuments) && item.evidenceDocuments.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[11px] font-semibold text-[#64748B]">Evidence:</span>
                        {item.evidenceDocuments.map((ev: any, evIdx: number) => {
                          const evTitle = ev?.title || ev?.fileName || String(ev);
                          const evStatus = String(ev?.status || 'UNKNOWN').toUpperCase();
                          const evVersion = ev?.currentVersion ? `v${ev.currentVersion}` : '';
                          return (
                            <span
                              key={ev?._id || evIdx}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                                evStatus === 'APPROVED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              <span>{evTitle}</span>
                              {evVersion && <span>({evVersion})</span>}
                              <span className="font-bold">• {evStatus}</span>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {(item.evidenceInvalidationReason || (item.requiresReReview && item.reReviewReason)) && (
                      <div className="bg-amber-50 p-2.5 rounded-lg border border-amber-200 text-[11px] text-amber-800 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Evidence Review Required:</strong>{' '}
                          {item.evidenceInvalidationReason || item.reReviewReason}
                        </span>
                      </div>
                    )}

                    {/* Actual Reviewer Notes vs Default Checklist Guidance */}
                    {item.reviewerNotes && (
                      <div className="bg-[#F8FAFC] p-2.5 rounded-lg border border-[#E7ECF2] text-[11px] text-[#14243A] flex items-start gap-2">
                        <FileCheck className="w-3.5 h-3.5 text-[#315EFB] shrink-0 mt-0.5" />
                        <span><strong>Reviewer Notes:</strong> {item.reviewerNotes}</span>
                      </div>
                    )}
                    {item.notes && (
                      <div className="bg-slate-50/70 p-2 rounded-lg border border-[#E7ECF2] text-[11px] text-[#64748B]">
                        <span><strong>Checklist Guidance:</strong> {item.notes}</span>
                      </div>
                    )}

                    {item.clarificationRequest && (
                      <div className="bg-purple-50 p-2.5 rounded-lg border border-purple-200 text-[11px] text-purple-800">
                        <strong>Clarification Required:</strong> {item.clarificationRequest}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Document Management */}
        {activeTab === 'documents' && (
          <div className="space-y-6">
            <div className="surface-card p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-[#E7ECF2]">
                <div>
                  <h3 className="text-sm font-bold text-[#14243A]">Confidential Deal Documents</h3>
                  <p className="text-xs text-[#64748B]">
                    Stored securely in private object storage. Unauthenticated downloads are strictly rejected.
                  </p>
                </div>
                {!(docsNdaRequired && room.userRoleInRoom === 'investor') && (
                  <button
                    onClick={() => setShowUploadModal(true)}
                    className="btn-primary py-2 px-4 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Document
                  </button>
                )}
              </div>

              {/* Category Filter Pills */}
              <div className="flex flex-wrap gap-2 text-xs">
                {[
                  'ALL',
                  'BRAND_PROFILE',
                  'FRANCHISE_DISCLOSURE',
                  'FINANCIAL',
                  'AGREEMENT_DRAFT',
                  'EXECUTED_AGREEMENT',
                  'IDENTITY_BUSINESS',
                  'PROPERTY_LOCATION',
                  'DUE_DILIGENCE_EVIDENCE',
                  'OTHER_SUPPORTING',
                ].map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-lg font-medium transition-colors ${
                      selectedCategory === cat
                        ? 'bg-[#315EFB] text-white'
                        : 'bg-slate-100 text-[#64748B] hover:bg-slate-200'
                    }`}
                  >
                    {cat.replace('_', ' ')}
                  </button>
                ))}
              </div>

              {/* Document List */}
              {docsNdaRequired ? (
                <div className="p-8 text-center text-xs bg-amber-50 rounded-xl border border-amber-200 space-y-3">
                  <Lock className="w-8 h-8 text-amber-600 mx-auto" />
                  <h4 className="text-sm font-bold text-[#14243A]">Confidential Document Vault Locked</h4>
                  <p className="text-[#64748B] max-w-md mx-auto">
                    Explicit Confidentiality NDA acceptance from the investor is required before confidential FDDs, SOPs, and deal documents can be viewed or downloaded.
                  </p>
                  {room.userRoleInRoom === 'investor' && (
                    <div className="max-w-md mx-auto pt-2 space-y-3 text-left bg-white p-4 rounded-xl border border-amber-200">
                      <label className="flex items-start gap-2.5 text-xs text-[#14243A] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ndaChecked}
                          onChange={(e) => setNdaChecked(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-[#315EFB]"
                        />
                        <span>
                          I accept the Dealbranzo Mutual Confidentiality & Non-Disclosure Terms (v{room.ndaVersion || 1}) and agree not to disclose brand financials or SOPs to third parties.
                        </span>
                      </label>
                      {ndaError && <p className="text-rose-600 text-[11px] font-medium">{ndaError}</p>}
                      <button
                        type="button"
                        onClick={handleAcceptNda}
                        disabled={acceptingNda || !ndaChecked}
                        className="w-full btn-primary py-2.5 text-xs font-semibold disabled:opacity-50"
                      >
                        {acceptingNda ? 'Recording NDA Acceptance...' : 'Accept Confidentiality NDA & Unlock Vault'}
                      </button>
                    </div>
                  )}
                </div>
              ) : filteredDocs.length === 0 ? (
                <div className="p-12 text-center text-xs text-[#64748B] bg-[#F8FAFC] rounded-xl border border-[#E7ECF2] space-y-2">
                  <FileText className="w-8 h-8 text-[#64748B] mx-auto opacity-50" />
                  <p>No documents found in this category.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredDocs.map((doc) => (
                    <div
                      key={doc._id}
                      className="p-4 rounded-xl bg-white border border-[#E7ECF2] space-y-3 text-xs hover:border-[#315EFB] transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 rounded-lg bg-[#EFF4FF] text-[#315EFB]">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <strong className="text-[#14243A] text-sm">{doc.title}</strong>
                              <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                v{doc.currentVersion}
                              </span>
                              {doc.isInternalOnly && (
                                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded flex items-center gap-1">
                                  <Lock className="w-2.5 h-2.5" />
                                  Internal Broker Only
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-2">
                              <span>{doc.fileName}</span>
                              <span>•</span>
                              <span>{(doc.fileSize / 1024).toFixed(1)} KB</span>
                              <span>•</span>
                              <span className="uppercase font-medium">{doc.category.replace(/_/g, ' ')}</span>
                              {doc.uploadedBy?.fullName && (
                                <>
                                  <span>•</span>
                                  <span>
                                    Uploaded by {doc.uploadedBy.fullName} ({formatAgreementRoleLabel(doc.uploadedBy.role)})
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${getStatusColor(
                              doc.status
                            )}`}
                          >
                            {doc.status}
                          </span>
                          <button
                            onClick={() => handlePreview(doc._id)}
                            className="btn-secondary py-1.5 px-3 text-xs font-semibold inline-flex items-center gap-1.5 text-slate-700 hover:text-[#315EFB]"
                            title="Preview document in browser"
                          >
                            <Eye className="w-3.5 h-3.5" /> Preview
                          </button>
                          <button
                            onClick={() => handleDownload(doc._id, doc.fileName)}
                            className="btn-secondary py-1.5 px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" /> Download
                          </button>
                        </div>
                      </div>

                      {doc.status === 'REJECTED' && (doc.rejectionReason || doc.reviewerNotes) && (
                        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-[11px]">
                          <strong>Rejection Reason:</strong> {doc.rejectionReason || doc.reviewerNotes}
                        </div>
                      )}

                      {doc.category !== 'AGREEMENT_DRAFT' && (
                        <DocumentReviewControls
                          roomId={roomId}
                          doc={doc}
                          currentUserId={user?._id}
                          currentUserRole={user?.role}
                          linkedPillars={diligenceItems
                            .filter((item) =>
                              Array.isArray(item.evidenceDocuments) &&
                              item.evidenceDocuments.some((ev: any) => String(ev?._id || ev) === doc._id)
                            )
                            .map((item) => item.title)}
                          checklistItems={diligenceItems.map((item) => ({
                            itemId: item.itemId,
                            title: item.title,
                          }))}
                          onReviewDocument={(docId, mode) => handleReviewDocumentById(docId, mode, doc.title)}
                          onActionComplete={fetchRoomData}
                          reviewingDoc={reviewingAgreement}
                        />
                      )}

                      {doc.category === 'AGREEMENT_DRAFT' && canAdminReviewAgreement(user?.role) && (
                        <AgreementReviewPanel
                          roomId={roomId}
                          compact
                          reviewingDoc={reviewingAgreement}
                          onReviewDocument={(docId, mode) => handleReviewDocumentById(docId, mode, doc.title)}
                          onActionComplete={fetchRoomData}
                          target={{
                            docId: doc._id,
                            title: doc.title,
                            agreementVersion: room.signatureRequest?.agreementVersion,
                            documentVersion: doc.currentVersion,
                            documentHash: doc.contentHash,
                            documentStatus: doc.status,
                            uploadedByName: doc.uploadedBy?.fullName,
                            uploadedByRole: doc.uploadedBy?.role,
                            uploadedAt: doc.uploadedAt,
                            reviewedByName: doc.reviewedBy?.fullName,
                            reviewedAt: doc.reviewedAt,
                            reviewerNotes: doc.reviewerNotes,
                            isAgreementImmutable:
                              room.signatureRequest?.status === 'commercially_confirmed' ||
                              room.signatureRequest?.status === 'completed' ||
                              room.stage === 'deal_finalized',
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Deal Room Communication */}
        {activeTab === 'chat' && (
          <div className="surface-card p-6 flex flex-col h-[650px] justify-between space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
              <div>
                <h3 className="text-sm font-bold text-[#14243A] flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#315EFB]" />
                  Secure Multi-Party Channel & Internal Notes
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Private negotiation history. Internal notes marked by brokers are strictly hidden from investors
                  and brand owners.
                </p>
              </div>
              <span role="status" className="text-xs font-medium text-emerald-700">{live.label}</span>
            </div>

            {/* Scrollable Chat Area */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-2">
              {messages.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B]">
                  No messages recorded in this deal room yet.
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const senderName =
                    typeof msg.sender === 'object' && msg.sender?.fullName
                      ? msg.sender.fullName
                      : 'Participant';
                  const senderRole =
                    typeof msg.sender === 'object' && msg.sender?.role
                      ? msg.sender.role
                      : msg.senderRole || 'broker';

                  return (
                    <div
                      data-live-message={msg._id} key={msg._id || idx}
                      className={`p-3.5 rounded-xl text-xs space-y-1.5 ${
                        msg.isInternal
                          ? 'bg-amber-50 border border-amber-300 text-amber-900'
                          : senderRole === 'broker' || senderRole === 'admin'
                          ? 'bg-[#EFF4FF] border border-[#BFD3FE]'
                          : 'bg-[#F8FAFC] border border-[#E7ECF2]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <strong className="text-[#14243A]">{senderName}</strong>
                          <span className="text-[#64748B] uppercase font-semibold text-[9px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                            {senderRole}
                          </span>
                          {msg.isInternal && (
                            <span className="text-[9px] font-bold text-amber-800 bg-amber-200 px-1.5 py-0.5 rounded flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5" />
                              Internal Broker Note
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-[#64748B]">
                          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-[#14243A] leading-relaxed">{msg.text}</p>
                      {!msg.isInternal && live.receipt === msg._id && msg._id &&
                        <span className="text-[10px] text-emerald-700">Seen by another participant</span>}
                    </div>
                  );
                })
              )}
            </div>

            {chatError && <p role="alert" className="text-xs text-red-700">{chatError}</p>}
            {/* Message Input */}
            <form onSubmit={handleSendMessage} className="pt-3 border-t border-[#E7ECF2] space-y-2">
              {room.isInternalPrivileged && (
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="internalToggle"
                    disabled={sending} checked={isInternalNote}
                    onChange={(e) => setIsInternalNote(e.target.checked)}
                    className="rounded border-[#E7ECF2] text-[#315EFB] focus:ring-0"
                  />
                  <label htmlFor="internalToggle" className="text-xs text-amber-800 font-semibold flex items-center gap-1">
                    <Lock className="w-3 h-3 text-amber-600" />
                    Internal Broker Note (Hidden from Investor & Brand Owner)
                  </label>
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder={
                    isInternalNote
                      ? 'Type confidential internal broker observation...'
                      : 'Type secure message to all deal participants...'
                  }
                  value={chatInput}
                  disabled={sending}
                  onChange={(e) => {
                    setChatInput(e.target.value);
                    if (!isInternalNote && e.target.value.trim()) live.typing();
                  }}
                  className={`flex-1 px-3.5 py-2 text-xs rounded-xl border focus:outline-none ${
                    isInternalNote
                      ? 'border-amber-300 focus:border-amber-500 bg-amber-50 text-amber-900'
                      : 'border-[#E7ECF2] focus:border-[#315EFB] text-[#14243A]'
                  }`}
                />
                <button type="submit" disabled={sending || !chatInput.trim()} className="btn-primary py-2 px-5 text-xs font-semibold">
                  <Send className="w-3.5 h-3.5 mr-1" />
                  Send
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB 4: Negotiation Meetings */}
        {activeTab === 'meetings' && (
          <DealRoomMeetingsSection
            roomId={roomId}
            meetings={meetings}
            viewer={{
              userId: user?.id || (user as { _id?: string } | null)?._id || null,
              userRole: room?.userRoleInRoom || user?.role || null,
            }}
            onMeetingsUpdated={fetchRoomData}
            onOpenScheduleModal={() => setShowMeetingModal(true)}
          />
        )}

        {/* TAB 5: Commercial Agreement Confirmation */}
        {activeTab === 'esign' && (() => {
          const sigReq = room.signatureRequest;
          const sigStatus = sigReq?.status || 'out_for_signature';
          const isFinalizedOrConfirmed =
            sigStatus === 'commercially_confirmed' ||
            sigStatus === 'completed' ||
            sigStatus === 'cancelled';
          const missingPrereqs = sigReq?.missingPrerequisites || [];
          const hasReviewed = Boolean(sigReq?.currentUserHasReviewed);
          const hasConfirmed = Boolean(sigReq?.currentUserHasConfirmed);
          const isAdminViewer = canAdminReviewAgreement(user?.role);
          const isRequiredSignatory = shouldShowSignatoryControls(sigReq, user?.role);
          const statusPresentation = getAgreementStatusPresentation(sigReq, {
            roomStage: room?.stage,
            finalExecutionStatus: room?.finalExecution?.status,
          });
          const canConfirm = canConfirmAgreement(sigReq, user?.role, signConsentChecked, signing);

          return (
            <div className="surface-card p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E7ECF2]">
                <h3 className="text-sm font-bold text-[#14243A] flex items-center gap-2">
                  <PenTool className="w-4 h-4 text-[#315EFB]" />
                  Franchise Agreement Commercial Confirmation (v{sigReq?.agreementVersion || 1})
                </h3>
                <span className="text-[11px] font-semibold text-[#159D8B] bg-[#E6F7F5] px-2 py-0.5 rounded">
                  Multi-Party Commercial Acknowledgment
                </span>
              </div>

              {signError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{signError}</span>
                </div>
              )}

              {/* Negotiated Financial Terms */}
              {(() => {
                const ft = room.financialTerms;
                const ftStatus = ft?.status || 'not_set';
                const userRoleLower = String(user?.role || '').toLowerCase();
                const isRoomFinalized = room.stage === 'deal_finalized';
                const canProposeTerms =
                  !isRoomFinalized &&
                  ['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(userRoleLower);
                const canReviewTerms =
                  !isRoomFinalized &&
                  ftStatus === 'proposed' &&
                  ['admin', 'super_admin'].includes(userRoleLower);
                const canRemediateTerms = isRoomFinalized && userRoleLower === 'super_admin';
                const linkedDealId =
                  typeof room.deal === 'string'
                    ? room.deal
                    : room.deal?._id || (typeof room.dealRef === 'string' ? room.dealRef : room.dealRef?._id);
                const canCreateCommission =
                  isRoomFinalized &&
                  Boolean(linkedDealId) &&
                  ['broker', 'admin', 'super_admin'].includes(userRoleLower);

                return (
                  <div className="p-4 bg-[#F8FAFC] border border-[#E7ECF2] rounded-xl space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-[#14243A] flex items-center gap-2">
                        <Briefcase className="w-4 h-4 text-[#315EFB]" />
                        Negotiated Financial Terms
                        {ft?.version ? <span className="text-[11px] font-normal text-[#64748B]">(v{ft.version})</span> : null}
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                          ftStatus === 'approved'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : ftStatus === 'proposed'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : ftStatus === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {ftStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-2.5 bg-white rounded-lg border border-[#E7ECF2]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Negotiated Deal Value</div>
                        <div className="text-sm font-bold text-[#14243A] mt-0.5">
                          {formatDealValueOrNotRecorded(ft?.dealValue)}
                        </div>
                      </div>
                      <div className="p-2.5 bg-white rounded-lg border border-[#E7ECF2]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Franchise Fee</div>
                        <div className="text-sm font-bold text-[#14243A] mt-0.5">
                          {formatDealValueOrNotRecorded(ft?.franchiseFee)}
                        </div>
                      </div>
                      <div className="p-2.5 bg-white rounded-lg border border-[#E7ECF2]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Commission Basis</div>
                        <div className="text-sm font-semibold text-[#14243A] mt-0.5">
                          {ft?.calculationBasis ? ft.calculationBasis.replace('_', ' ') : 'Not Recorded'}
                        </div>
                      </div>
                    </div>

                    {ft?.proposalNotes && (
                      <p className="text-[11px] text-[#475569]">
                        <strong>Proposal Notes:</strong> {ft.proposalNotes}
                      </p>
                    )}
                    {ft?.rejectionReason && ftStatus === 'rejected' && (
                      <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
                        <strong>Rejection Reason:</strong> {ft.rejectionReason}
                      </p>
                    )}
                    {finError && !finModalMode && !finRejectModalOpen && (
                      <p className="text-[11px] text-rose-600">{finError}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {canProposeTerms && (
                        <button
                          type="button"
                          onClick={() => openFinancialModal('propose')}
                          className="btn-secondary py-1.5 px-3 text-xs font-semibold"
                        >
                          {ftStatus === 'not_set' ? 'Propose Financial Terms' : 'Update Financial Proposal'}
                        </button>
                      )}
                      {canReviewTerms && (
                        <>
                          <button
                            type="button"
                            disabled={finBusy}
                            onClick={() => handleReviewFinancialTerms('APPROVED')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {finBusy ? 'Saving...' : 'Approve Financial Terms'}
                          </button>
                          <button
                            type="button"
                            disabled={finBusy}
                            onClick={() => {
                              setFinError('');
                              setFinRejectReason('');
                              setFinRejectModalOpen(true);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                          >
                            Reject Terms
                          </button>
                        </>
                      )}
                      {canRemediateTerms && (
                        <button
                          type="button"
                          onClick={() => openFinancialModal('remediate')}
                          className="px-3 py-1.5 rounded-lg border border-[#315EFB] text-[#315EFB] text-xs font-semibold hover:bg-blue-50"
                        >
                          Review Financial Details
                        </button>
                      )}
                      {canCreateCommission && (
                        <Link
                          href={`/dashboard/brokerage?createCommissionDealId=${linkedDealId}`}
                          className="ml-auto px-3 py-1.5 rounded-lg bg-[#315EFB] text-white text-xs font-semibold hover:bg-[#2347D1]"
                        >
                          Create Commission Agreement →
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })()}

              {sigStatus === 'commercially_confirmed' && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Commercially Confirmed — Awaiting Final Execution
                  </div>
                  <p>
                    All required business parties confirmed agreement v{sigReq?.agreementVersion || 1}
                    {sigReq?.commerciallyConfirmedAt ? ` on ${formatIstTimestamp(sigReq.commerciallyConfirmedAt)}` : ''}.
                    Deal closure awaits certified final execution approval.
                  </p>
                </div>
              )}

              {sigReq?.documentStatus === 'REJECTED' && (
                <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                  <div className="font-bold">Revision Required — Agreement Draft Rejected</div>
                  <p>
                    {sigReq.rejectionReason
                      ? `Administrator feedback: ${sigReq.rejectionReason}`
                      : 'The submitted agreement draft was rejected. Please upload a corrected PDF draft for administrative review.'}
                  </p>
                </div>
              )}

              <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl text-[11px] text-amber-900">
                <strong>Disclosure:</strong> This step records an internal commercial agreement acknowledgment (participant identity, timestamp, agreement version v{sigReq?.agreementVersion || 1}, and SHA-256 document hash). It is not a certified statutory electronic signature provider (e.g., Aadhaar eSign / DocuSign).
              </div>

              {isAdminViewer && sigReq?.agreementDocumentId && (
                <AgreementReviewPanel
                  roomId={roomId}
                  reviewingDoc={reviewingAgreement}
                  onReviewDocument={(docId, mode) => handleReviewDocumentById(docId, mode)}
                  onActionComplete={fetchRoomData}
                  target={{
                    docId: sigReq.agreementDocumentId,
                    title: sigReq.documentTitle || 'Master Franchise Development Agreement',
                    agreementVersion: sigReq.agreementVersion,
                    documentVersion: sigReq.agreementDocumentVersion || 1,
                    documentHash: sigReq.agreementDocumentHash,
                    documentStatus: sigReq.documentStatus || 'SUBMITTED',
                    uploadedByName: sigReq.documentUploadedByName,
                    uploadedByRole: sigReq.documentUploadedByRole,
                    uploadedAt: sigReq.documentUploadedAt,
                    reviewedByName: sigReq.documentReviewedByName,
                    reviewedAt: sigReq.documentReviewedAt,
                    rejectionReason: sigReq.rejectionReason,
                    reviewerNotes: sigReq.reviewerNotes,
                    hasAdminReviewed: sigReq.adminHasReviewedCurrentVersion,
                    isAgreementImmutable: isFinalizedOrConfirmed,
                    roomStage: room?.stage,
                    finalExecutionStatus: room?.finalExecution?.status,
                  }}
                />
              )}

              {/* Bound Agreement Document Metadata & Review Controls */}
              <div className="bg-[#F8FAFC] p-4 rounded-xl border border-[#E7ECF2] space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <strong className="text-sm text-[#14243A] block">
                      {sigReq?.documentTitle || 'Master Franchise Development Agreement'}
                    </strong>
                    <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Document Status:{' '}
                        <strong className="text-[#14243A]">
                          {sigReq?.documentStatus || (sigReq?.agreementDocumentId ? 'SUBMITTED' : 'MISSING')}
                        </strong>
                      </span>
                      {sigReq?.agreementDocumentVersion && (
                        <span>Draft v{sigReq.agreementDocumentVersion}</span>
                      )}
                      {sigReq?.documentUpdatedAt && (
                        <span>Updated: {formatIstTimestamp(sigReq.documentUpdatedAt)}</span>
                      )}
                    </div>
                    {sigReq?.agreementDocumentHash && (
                      <div className="text-[10px] font-mono text-[#64748B] break-all">
                        SHA-256: {sigReq.agreementDocumentHash}
                      </div>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                    {statusPresentation.label}
                  </span>
                </div>

                {sigReq?.agreementDocumentId && sigReq?.documentAvailable && !isAdminViewer ? (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E7ECF2]">
                    <button
                      type="button"
                      onClick={() => handleReviewAgreement('preview')}
                      disabled={reviewingAgreement}
                      className="btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {reviewingAgreement ? 'Opening...' : 'Preview Agreement PDF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReviewAgreement('download')}
                      disabled={reviewingAgreement}
                      className="btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Agreement PDF
                    </button>
                    <span
                      className={`ml-auto text-[11px] font-semibold ${
                        hasReviewed ? 'text-[#159D8B]' : 'text-amber-700'
                      }`}
                    >
                      {hasReviewed ? '✓ Document Reviewed' : 'Review Required Before Confirmation'}
                    </span>
                  </div>
                ) : !sigReq?.agreementDocumentId ? (
                  <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-lg text-[11px] text-amber-900">
                    {AGREEMENT_MISSING_DOCUMENT_COPY}
                  </div>
                ) : null}

                {/* Signatories (read-only for Admin/Super Admin and non-signatories) */}
                <div className="space-y-2 pt-2 border-t border-[#E7ECF2]">
                  {sigReq?.participants?.map((sig, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3 rounded-lg bg-white border border-[#E7ECF2]"
                    >
                      <div className="flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-[#64748B]" />
                        <div>
                          <strong className="text-[#14243A]">{sig.name}</strong>
                          <span className="text-[10px] text-[#64748B] ml-1">
                            ({formatAgreementRoleLabel(sig.role)})
                          </span>
                        </div>
                      </div>
                      <span
                        className={`font-semibold text-xs ${
                          sig.status === 'signed' ? 'text-[#159D8B]' : 'text-amber-600'
                        }`}
                      >
                        {sig.status === 'signed'
                          ? `✓ Confirmed (v${sig.signedVersion || sigReq?.agreementVersion || 1})`
                          : 'Pending Confirmation'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {missingPrereqs.length > 0 && !isFinalizedOrConfirmed && (
                <div className="p-3 bg-slate-50 border border-[#E7ECF2] rounded-xl text-xs text-[#64748B] space-y-1">
                  <strong className="text-[#14243A] block">Pending Prerequisites Before Confirmation:</strong>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {missingPrereqs.map((req, idx) => (
                      <li key={idx}>{req}</li>
                    ))}
                  </ul>
                </div>
              )}

              {sigStatus === 'cancelled' && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
                  <strong className="block">Agreement Workflow Cancelled</strong>
                  <p>{sigReq?.cancellationReason || 'This agreement workflow was cancelled by an Administrator.'}</p>
                </div>
              )}

              {isRequiredSignatory ? (
                <>
                  {!isFinalizedOrConfirmed && !hasConfirmed && (
                    <>
                      <label className="flex items-start gap-2.5 p-3 bg-[#F8FAFC] border border-[#E7ECF2] rounded-xl text-xs text-[#14243A] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={signConsentChecked}
                          onChange={(e) => setSignConsentChecked(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#315EFB] focus:ring-[#315EFB]"
                        />
                        <span>
                          I have reviewed the bound agreement draft PDF (v{sigReq?.agreementVersion || 1}) and record my explicit commercial acknowledgment. I understand final statutory execution requires separate formal completion.
                        </span>
                      </label>

                      <div className="p-4 bg-[#EFF4FF]/60 border border-[#BFD3FE] rounded-xl space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-[#14243A]">Email OTP Verification (Commercial Acknowledgment)</div>
                            <p className="text-[11px] text-[#64748B]">
                              {sigReq?.activeOtpChallenge
                                ? `Active 6-digit code sent to ${sigReq.activeOtpChallenge.maskedEmail} • Expires in ${Math.floor(otpExpirySec / 60)}:${String(otpExpirySec % 60).padStart(2, '0')} • ${sigReq.activeOtpChallenge.attemptsRemaining} attempts left`
                                : 'Request a single-use 6-digit verification code sent to your registered email address.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleRequestOtp}
                            disabled={otpRequesting || otpCooldownSec > 0 || missingPrereqs.length > 0 || String(sigReq?.documentStatus || '').toUpperCase() !== 'APPROVED' || !hasReviewed}
                            className="px-3 py-1.5 rounded-lg bg-[#14243A] text-white text-xs font-semibold hover:bg-[#1E3352] disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {otpRequesting
                              ? 'Sending...'
                              : otpCooldownSec > 0
                              ? `Resend in ${otpCooldownSec}s`
                              : sigReq?.activeOtpChallenge
                              ? 'Resend 6-Digit Code'
                              : 'Send 6-Digit Code'}
                          </button>
                        </div>

                        {otpError && (
                          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 space-y-2">
                            <div>{otpError}</div>
                            {/verify your registered email/i.test(otpError) && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.post('/auth/resend-verification', {
                                      returnTo: `/deal-room/${roomId}?tab=esign`,
                                    }).then((res) => {
                                      if (res.success) {
                                        setOtpError('');
                                        setOtpSuccess('Verification email sent. Verify via the link in your inbox, then click Refresh Status.');
                                      }
                                    }).catch((e: any) => setOtpError(e?.message || otpError));
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-[#14243A] text-white text-[11px] font-semibold hover:bg-[#1E3352]"
                                >
                                  Verify Email Now
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await refreshUser();
                                    setOtpError('');
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-[#14243A] text-[11px] font-semibold"
                                >
                                  Refresh Status
                                </button>
                                <Link
                                  href="/account?tab=settings"
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[#14243A] text-[11px] font-semibold"
                                >
                                  Account Settings
                                </Link>
                              </div>
                            )}
                          </div>
                        )}
                        {user?.emailVerified === false && !otpError && (
                          <EmailVerificationBanner returnTo={`/deal-room/${roomId}?tab=esign`} />
                        )}
                        {otpSuccess && (
                          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-700">
                            {otpSuccess}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpCodeInput}
                            onChange={(e) => setOtpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="Enter 6-digit OTP"
                            className="w-44 px-3 py-2 border border-[#CBD5E1] rounded-lg text-sm font-mono tracking-widest text-center bg-white text-[#14243A]"
                          />
                          <span className="text-[11px] text-[#64748B]">
                            Internal commercial acknowledgment verification only — not a certified statutory electronic signature.
                          </span>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <span className="text-xs text-[#64748B]">
                      {getAgreementConfirmationHelperText({
                        sigStatus,
                        documentStatus: sigReq?.documentStatus,
                        hasConfirmed,
                        signSuccess,
                        missingPrerequisites: missingPrereqs,
                        hasReviewed,
                        consentChecked: signConsentChecked,
                        roomStage: room?.stage,
                        finalExecutionStatus: room?.finalExecution?.status,
                      })}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isFinalizedOrConfirmed && !hasConfirmed && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeclineError('');
                            setDeclineReason('');
                            setDeclineModalOpen(true);
                          }}
                          className="px-4 py-2.5 rounded-xl border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                        >
                          Decline Agreement
                        </button>
                      )}
                      <button
                        onClick={handleSignDocument}
                        disabled={!canConfirm || !/^\d{6}$/.test(otpCodeInput.trim())}
                        className="btn-primary py-2.5 px-6 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <PenTool className="w-3.5 h-3.5 mr-1" />
                        {signing
                          ? 'Verifying & Confirming...'
                          : sigStatus === 'commercially_confirmed'
                          ? '✓ Awaiting Final Execution'
                          : sigStatus === 'completed'
                          ? '✓ Finalized'
                          : hasConfirmed
                          ? '✓ Your Confirmation Recorded'
                          : 'Verify OTP & Confirm'}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-3 bg-slate-50 border border-[#E7ECF2] rounded-xl text-xs text-[#64748B] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {isAdminViewer
                      ? 'Administrator view: You can review and approve/reject the agreement draft above. Only required business signatories can record commercial confirmation.'
                      : 'Your role is not configured as a required signatory for this agreement version. You can monitor confirmation progress above.'}
                  </span>
                  {isAdminViewer && sigStatus !== 'completed' && sigStatus !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCancelError('');
                        setCancelReason('');
                        setCancelModalOpen(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                    >
                      Cancel Agreement Workflow
                    </button>
                  )}
                </div>
              )}

              {declineModalOpen && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
                  <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
                    <h3 className="text-base font-bold text-[#14243A]">Decline Agreement Draft</h3>
                    <p className="text-xs text-[#64748B]">
                      Provide a clear reason for declining. Active verification codes will be invalidated and counterparties will be notified.
                    </p>
                    <textarea
                      rows={3}
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder="Reason for declining (min 5 characters)..."
                      className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                    />
                    {declineError && <p className="text-xs text-rose-600">{declineError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDeclineModalOpen(false)}
                        className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#14243A]"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={declining}
                        onClick={handleDeclineAgreement}
                        className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {declining ? 'Declining...' : 'Confirm Decline'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {cancelModalOpen && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
                  <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
                    <h3 className="text-base font-bold text-[#14243A]">Cancel Agreement Workflow</h3>
                    <p className="text-xs text-[#64748B]">
                      Administrator cancellation voids pending confirmations and invalidates all active verification codes.
                    </p>
                    <textarea
                      rows={3}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Administrative cancellation reason (min 5 characters)..."
                      className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                    />
                    {cancelError && <p className="text-xs text-rose-600">{cancelError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCancelModalOpen(false)}
                        className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#14243A]"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={handleCancelAgreement}
                        className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {finModalMode && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
                  <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
                    <h3 className="text-base font-bold text-[#14243A]">
                      {finModalMode === 'remediate'
                        ? 'Super Admin: Review Financial Details'
                        : 'Propose Negotiated Financial Terms'}
                    </h3>
                    <p className="text-xs text-[#64748B]">
                      {finModalMode === 'remediate'
                        ? 'Record verified negotiated financial terms for this finalized deal without altering existing confirmations or diligence.'
                        : 'Enter negotiated financial terms in INR. Investor budget is never copied automatically.'}
                    </p>
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block font-semibold text-[#14243A] mb-1">Negotiated Deal Value (INR) *</label>
                        <input
                          type="number"
                          min={0}
                          value={finDealValueInput}
                          onChange={(e) => setFinDealValueInput(e.target.value)}
                          placeholder="e.g. 250000"
                          className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#14243A] mb-1">Franchise Fee (INR, optional)</label>
                        <input
                          type="number"
                          min={0}
                          value={finFranchiseFeeInput}
                          onChange={(e) => setFinFranchiseFeeInput(e.target.value)}
                          placeholder="e.g. 50000"
                          className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#14243A] mb-1">Commission Calculation Basis</label>
                        <select
                          value={finBasisInput}
                          onChange={(e) => setFinBasisInput(e.target.value as any)}
                          className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A] bg-white"
                        >
                          <option value="deal_value">Total Deal Investment</option>
                          <option value="franchise_fee">Franchise Fee</option>
                          <option value="fixed">Fixed Fee</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#14243A] mb-1">
                          {finModalMode === 'remediate' ? 'Audit Justification (min 10 chars) *' : 'Proposal Notes (optional)'}
                        </label>
                        <textarea
                          rows={3}
                          value={finNotesInput}
                          onChange={(e) => setFinNotesInput(e.target.value)}
                          placeholder={
                            finModalMode === 'remediate'
                              ? 'Explain the verified executed agreement financial values...'
                              : 'Commercial notes or breakdown...'
                          }
                          className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                        />
                      </div>
                      {finModalMode === 'remediate' && (
                        <>
                          <label className="flex items-start gap-2 text-[11px] text-[#475569]">
                            <input
                              type="checkbox"
                              checked={finConfirmCheck}
                              onChange={(e) => setFinConfirmCheck(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>I confirm these financial details match the executed agreement.</span>
                          </label>
                          <label className="flex items-start gap-2 text-[11px] text-[#475569]">
                            <input
                              type="checkbox"
                              checked={finAckExisting}
                              onChange={(e) => setFinAckExisting(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>Acknowledge existing commission/invoice records if already created.</span>
                          </label>
                        </>
                      )}
                    </div>
                    {finError && <p className="text-xs text-rose-600">{finError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setFinModalMode(null)}
                        className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#14243A]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={finBusy}
                        onClick={handleSubmitFinancialModal}
                        className="px-4 py-2 rounded-lg bg-[#315EFB] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {finBusy ? 'Saving...' : finModalMode === 'remediate' ? 'Save Verified Terms' : 'Submit Proposal'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {finRejectModalOpen && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
                  <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
                    <h3 className="text-base font-bold text-[#14243A]">Reject Financial Terms</h3>
                    <textarea
                      rows={3}
                      value={finRejectReason}
                      onChange={(e) => setFinRejectReason(e.target.value)}
                      placeholder="Reason for rejecting financial proposal (min 5 characters)..."
                      className="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-xs text-[#14243A]"
                    />
                    {finError && <p className="text-xs text-rose-600">{finError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setFinRejectModalOpen(false)}
                        className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#14243A]"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={finBusy}
                        onClick={() => handleReviewFinancialTerms('REJECTED')}
                        className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {finBusy ? 'Rejecting...' : 'Confirm Reject'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {room.finalExecution?.enabled && (sigReq?.status === 'commercially_confirmed' || sigReq?.status === 'completed' || room.finalExecution.status !== 'not_started') && (
                <div className="p-4 bg-[#F8FAFC] border border-[#E7ECF2] rounded-xl space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-[#14243A] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#315EFB]" />
                      Final Executed Agreement &amp; Deal Closure
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                      {room.finalExecution.status || 'not_started'}
                    </span>
                  </div>
                  {room.finalExecution.status === 'approved' ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900 space-y-2">
                      <div className="font-bold">Deal Finalized &amp; Closed Won</div>
                      <p>
                        Executed document: <strong>{room.finalExecution.documentTitle || 'Executed Agreement'}</strong>
                        {room.finalExecution.reviewedAt ? ` • Approved ${formatIstTimestamp(room.finalExecution.reviewedAt)}` : ''}
                      </p>
                      {room.finalExecution.documentId && (() => {
                        const boundExecDoc = documents.find((d) => d._id === room.finalExecution?.documentId);
                        return boundExecDoc ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleReviewDocumentById(boundExecDoc._id, 'preview', boundExecDoc.fileName)}
                              className="px-3 py-1 rounded-lg border border-emerald-300 bg-white text-emerald-900 text-[11px] font-semibold"
                            >
                              Preview Executed PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownload(boundExecDoc._id, boundExecDoc.fileName)}
                              className="px-3 py-1 rounded-lg border border-emerald-300 bg-white text-emerald-900 text-[11px] font-semibold"
                            >
                              Download
                            </button>
                          </div>
                        ) : null;
                      })()}
                    </div>
                  ) : (
                    <>
                      {room.finalExecution.status === 'rejected' && (
                        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 space-y-1">
                          <div className="font-bold">Final Execution Rejected</div>
                          <p>
                            {room.finalExecution.reviewNotes || 'Please upload a corrected EXECUTED_AGREEMENT PDF and resubmit.'}
                          </p>
                        </div>
                      )}
                      {['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(user?.role || '') && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="block font-semibold text-[#14243A]">
                              Submit Countersigned Executed Agreement (EXECUTED_AGREEMENT PDF)
                            </label>
                            {room.finalExecution.status !== 'pending_review' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDocCategory('EXECUTED_AGREEMENT');
                                  setDocRelatedDiligenceItem('');
                                  setDocInternal(false);
                                  setUploadError('');
                                  setShowUploadModal(true);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#14243A] text-white text-[11px] font-semibold hover:bg-[#1E3352]"
                              >
                                Upload Executed Agreement (PDF)
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] text-[#64748B]">
                            Draft approval &amp; OTP confirmations are preserved. Upload the countersigned final PDF as EXECUTED_AGREEMENT, preview to verify, then submit for administrative closure review.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <select
                              value={finalExecDocId}
                              onChange={(e) => setFinalExecDocId(e.target.value)}
                              className="flex-1 min-w-[220px] px-3 py-2 border border-[#CBD5E1] rounded-lg bg-white text-[#14243A]"
                            >
                              <option value="">Select EXECUTED_AGREEMENT PDF...</option>
                              {documents
                                .filter((d) => d.category === 'EXECUTED_AGREEMENT')
                                .map((d) => (
                                  <option key={d._id} value={d._id}>
                                    {d.title} (v{d.currentVersion || 1})
                                  </option>
                                ))}
                            </select>
                            {(() => {
                              const selectedExecDoc = documents.find(
                                (d) =>
                                  d._id === (finalExecDocId || room.finalExecution?.documentId) &&
                                  d.category === 'EXECUTED_AGREEMENT'
                              );
                              return selectedExecDoc ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleReviewDocumentById(selectedExecDoc._id, 'preview', selectedExecDoc.fileName)}
                                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-[#14243A] text-xs font-semibold"
                                  >
                                    Preview
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownload(selectedExecDoc._id, selectedExecDoc.fileName)}
                                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-[#14243A] text-xs font-semibold"
                                  >
                                    Download
                                  </button>
                                </div>
                              ) : null;
                            })()}
                            <input
                              type="text"
                              value={finalExecNotes}
                              onChange={(e) => setFinalExecNotes(e.target.value)}
                              placeholder="Execution notes (optional)"
                              className="flex-1 min-w-[180px] px-3 py-2 border border-[#CBD5E1] rounded-lg bg-white text-[#14243A]"
                            />
                            <button
                              type="button"
                              disabled={finalExecBusy || room.finalExecution.status === 'pending_review'}
                              onClick={handleSubmitFinalExecution}
                              className="px-4 py-2 rounded-lg bg-[#315EFB] text-white font-semibold disabled:opacity-50"
                            >
                              {finalExecBusy ? 'Submitting...' : 'Submit Executed Agreement'}
                            </button>
                          </div>
                        </div>
                      )}
                      {isAdminViewer && (room.finalExecution.status === 'pending_review' || room.finalExecution.status === 'submitted') && (
                        <div className="pt-2 border-t border-[#E7ECF2] space-y-2">
                          <input
                            type="text"
                            value={finalExecReviewNotes}
                            onChange={(e) => setFinalExecReviewNotes(e.target.value)}
                            placeholder="Admin review notes (required for rejection)"
                            className="w-full px-3 py-2 border border-[#CBD5E1] rounded-lg bg-white text-[#14243A]"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={finalExecBusy}
                              onClick={() => handleReviewFinalExecution('approved')}
                              className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50"
                            >
                              Approve &amp; Finalize Deal
                            </button>
                            <button
                              type="button"
                              disabled={finalExecBusy}
                              onClick={() => handleReviewFinalExecution('rejected')}
                              className="px-4 py-2 rounded-lg bg-rose-600 text-white font-semibold disabled:opacity-50"
                            >
                              Reject Executed Agreement
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {finalExecError && <p className="text-rose-600 font-medium">{finalExecError}</p>}
                </div>
              )}
            </div>
          );
        })()}

        {/* Modal: Upload Document */}
        {showUploadModal && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
                <h3 className="text-sm font-bold text-[#14243A]">Upload Confidential Document</h3>
                <button
                  onClick={() => setShowUploadModal(false)}
                  className="text-[#64748B] hover:text-[#14243A] text-lg font-bold"
                >
                  ✕
                </button>
              </div>

              {uploadError && (
                <div className="bg-rose-50 text-rose-700 p-2.5 rounded-lg text-xs border border-rose-200">
                  {uploadError}
                </div>
              )}

              <form onSubmit={handleUploadDocument} className="space-y-3 text-xs">
                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Document Title</label>
                  <input
                    type="text"
                    placeholder="e.g. 2026 Audited Balance Sheet"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Category</label>
                  <select
                    value={docCategory}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDocCategory(val);
                      if (val === 'AGREEMENT_DRAFT' || val === 'EXECUTED_AGREEMENT') {
                        setDocInternal(false);
                        setDocRelatedDiligenceItem('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                  >
                    <option value="BRAND_PROFILE">Brand profile documents</option>
                    <option value="FRANCHISE_DISCLOSURE">Franchise disclosure & business information</option>
                    <option value="FINANCIAL">Financial documents</option>
                    {canUploadAgreementDraftCategory(user?.role) && (
                      <>
                        <option value="AGREEMENT_DRAFT">Franchise agreement drafts (PDF only)</option>
                        <option value="EXECUTED_AGREEMENT">Final Executed Agreement (PDF only)</option>
                      </>
                    )}
                    <option value="IDENTITY_BUSINESS">Identity & business documents</option>
                    <option value="PROPERTY_LOCATION">Property & location documents</option>
                    <option value="DUE_DILIGENCE_EVIDENCE">Due diligence evidence</option>
                    <option value="OTHER_SUPPORTING">Other supporting documents</option>
                  </select>
                </div>

                {docCategory !== 'AGREEMENT_DRAFT' && docCategory !== 'EXECUTED_AGREEMENT' && (
                  <div>
                    <label className="block text-[#64748B] font-semibold mb-1">Link to Due Diligence Pillar (Optional)</label>
                    <select
                      value={docRelatedDiligenceItem}
                      onChange={(e) => setDocRelatedDiligenceItem(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    >
                      <option value="">-- Not linked to a specific checklist item --</option>
                      {diligenceItems.map((di) => (
                        <option key={di.itemId} value={di.itemId}>
                          {di.title}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-[#64748B]">
                      Evidence must be assigned to its relevant diligence pillar before it can be approved as checklist evidence.
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">
                    {docCategory === 'AGREEMENT_DRAFT'
                      ? `Select Agreement Draft PDF (PDF only, Max ${AGREEMENT_MAX_PDF_MB}MB)`
                      : docCategory === 'EXECUTED_AGREEMENT'
                      ? `Select Final Executed Agreement PDF (PDF only, Max ${AGREEMENT_MAX_PDF_MB}MB)`
                      : 'Select File (Max 25MB)'}
                  </label>
                  <input
                    type="file"
                    accept={docCategory === 'AGREEMENT_DRAFT' || docCategory === 'EXECUTED_AGREEMENT' ? '.pdf,application/pdf' : undefined}
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-[#64748B]"
                    required
                  />
                </div>

                {room.isInternalPrivileged && docCategory !== 'AGREEMENT_DRAFT' && docCategory !== 'EXECUTED_AGREEMENT' && (
                  <div className="flex items-center gap-2 pt-2">
                    <input
                      type="checkbox"
                      id="docInternalToggle"
                      checked={docInternal}
                      onChange={(e) => setDocInternal(e.target.checked)}
                      className="rounded border-[#E7ECF2] text-[#315EFB]"
                    />
                    <label htmlFor="docInternalToggle" className="text-xs text-amber-800 font-semibold flex items-center gap-1">
                      <Lock className="w-3 h-3 text-amber-600" />
                      Internal Broker Document (Hidden from Investor & Brand Owner)
                    </label>
                  </div>
                )}

                <div className="pt-4 flex justify-end gap-2 border-t border-[#E7ECF2]">
                  <button
                    type="button"
                    onClick={() => setShowUploadModal(false)}
                    className="btn-secondary py-2 px-4 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="btn-primary py-2 px-5 text-xs font-semibold"
                  >
                    {uploading ? 'Uploading...' : 'Save to Vault'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal: Edit Diligence Item */}
        {editingItem && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs">
              <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
                <h3 className="text-sm font-bold text-[#14243A]">Review Diligence Item</h3>
                <button
                  onClick={() => setEditingItem(null)}
                  className="text-[#64748B] hover:text-[#14243A] text-lg font-bold"
                >
                  ✕
                </button>
              </div>

              <div>
                <strong className="text-sm text-[#14243A] block">{editingItem.title}</strong>
                <span className="text-[#64748B] text-[11px]">{editingItem.description}</span>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Status</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="SUBMITTED">SUBMITTED</option>
                    <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="REJECTED">REJECTED</option>
                    <option value="NEEDS_CLARIFICATION">NEEDS_CLARIFICATION</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">
                    Supporting Evidence Documents (Approved non-internal Vault docs required for APPROVED)
                  </label>
                  {documents.filter((d) => !d.isInternalOnly).length === 0 ? (
                    <p className="text-[11px] text-[#64748B] italic">Upload non-internal evidence in the Documents tab before marking APPROVED.</p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5 border border-[#E7ECF2] rounded-xl p-2.5">
                      {documents
                        .filter((d) => !d.isInternalOnly)
                        .map((d) => {
                          const checked = selectedEvidenceIds.includes(d._id);
                          const isDocApproved = String(d.status || '').toUpperCase() === 'APPROVED';
                          const eligibility = evaluateDocumentEligibilityForPillar(
                            d,
                            editingItem.itemId,
                            editingItem.title
                          );
                          if (!eligibility.eligible && !checked) {
                            return (
                              <div
                                key={d._id}
                                className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8] bg-slate-50 px-2 py-1 rounded-lg border border-slate-200/70"
                              >
                                <span className="truncate">
                                  {d.title} (v{d.currentVersion} • {d.category.replace(/_/g, ' ')}) — {eligibility.reason}
                                </span>
                                <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                  Ineligible
                                </span>
                              </div>
                            );
                          }
                          return (
                            <label
                              key={d._id}
                              className={`flex items-center justify-between gap-2 text-[11px] cursor-pointer px-2 py-1 rounded-lg ${
                                !eligibility.eligible
                                  ? 'bg-rose-50 border border-rose-200 text-rose-800'
                                  : 'text-[#14243A]'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedEvidenceIds((prev) => [...prev, d._id]);
                                    } else {
                                      setSelectedEvidenceIds((prev) => prev.filter((x) => x !== d._id));
                                    }
                                  }}
                                />
                                <span className="truncate">
                                  {d.title} (v{d.currentVersion} • {d.category.replace(/_/g, ' ')})
                                  {!eligibility.eligible && ` — Incompatible (${eligibility.reason}) — Uncheck to Remove`}
                                </span>
                              </span>
                              <span
                                className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  !eligibility.eligible
                                    ? 'bg-rose-100 text-rose-700'
                                    : isDocApproved
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {d.status}
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Reviewer Notes</label>
                  <textarea
                    rows={3}
                    value={newReviewerNotes}
                    onChange={(e) => setNewReviewerNotes(e.target.value)}
                    placeholder="Enter statutory verification findings or required changes..."
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                  />
                </div>

                {diligenceSaveError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-[11px]">
                    {diligenceSaveError}
                  </div>
                )}
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-[#E7ECF2]">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="btn-secondary py-2 px-4 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleUpdateDiligenceItem}
                  disabled={updatingItem}
                  className="btn-primary py-2 px-5 text-xs font-semibold"
                >
                  {updatingItem ? 'Saving...' : 'Update Status'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Schedule Negotiation Meeting */}
        {showMeetingModal && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs">
              <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2]">
                <h3 className="text-sm font-bold text-[#14243A] flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#315EFB]" />
                  Schedule Deal Negotiation Meeting
                </h3>
                <button
                  onClick={() => setShowMeetingModal(false)}
                  className="text-[#64748B] hover:text-[#14243A] text-lg font-bold"
                >
                  ✕
                </button>
              </div>

              {meetingError && (
                <div className="bg-rose-50 text-rose-700 p-2.5 rounded-lg text-xs border border-rose-200">
                  {meetingError}
                </div>
              )}

              <form onSubmit={handleScheduleMeeting} className="space-y-3">
                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Meeting Title</label>
                  <input
                    type="text"
                    placeholder="e.g. Territory Demarcation & FDD Review"
                    value={meetingTitle}
                    onChange={(e) => setMeetingTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#64748B] font-semibold mb-1">Meeting Type</label>
                    <select
                      value={meetingType}
                      onChange={(e) => setMeetingType(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    >
                      <option value="negotiation">Commercial Negotiation</option>
                      <option value="fdd_review">FDD & Audit Review</option>
                      <option value="sop_consultation">SOP & Operations Review</option>
                      <option value="deal_closing">Agreement Final Execution</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#64748B] font-semibold mb-1">Meeting Link (Zoom / Meet)</label>
                    <input
                      type="text"
                      placeholder="https://meet.google.com/..."
                      value={meetingUrl}
                      onChange={(e) => setMeetingUrl(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#64748B] font-semibold mb-1">Start Time (IST)</label>
                    <input
                      type="datetime-local"
                      value={meetingStartTime}
                      onChange={(e) => setMeetingStartTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[#64748B] font-semibold mb-1">End Time (IST)</label>
                    <input
                      type="datetime-local"
                      value={meetingEndTime}
                      onChange={(e) => setMeetingEndTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#64748B] font-semibold mb-1">Agenda & Discussion Topics</label>
                  <textarea
                    rows={3}
                    placeholder="Specify key negotiation objectives, commercial questions, and territory boundaries..."
                    value={meetingAgenda}
                    onChange={(e) => setMeetingAgenda(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] text-[#14243A]"
                    required
                  />
                </div>

                <div className="pt-4 flex justify-end gap-2 border-t border-[#E7ECF2]">
                  <button
                    type="button"
                    onClick={() => setShowMeetingModal(false)}
                    className="btn-secondary py-2 px-4 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={schedulingMeeting}
                    className="btn-primary py-2 px-5 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    {schedulingMeeting ? 'Scheduling...' : 'Confirm & Invite Parties'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
