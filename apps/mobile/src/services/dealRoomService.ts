import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { apiClient } from './apiClient';
import { SecureStorageService } from './secureStorage';
import {
  DealRoom,
  DealDocument,
  DueDiligenceChecklist,
  DealMessage,
  DealDocumentStatus,
  DueDiligenceItemStatus,
  DealDocumentCategory,
  DealRoomMeeting,
} from '../types/dealRoom';

export interface UploadDocumentParams {
  title: string;
  category: DealDocumentCategory;
  isInternalOnly?: boolean;
  relatedDiligenceItem?: string;
  notes?: string;
  file: {
    uri: string;
    name: string;
    mimeType?: string;
    size?: number;
  };
}

export interface UpdateDiligenceItemParams {
  status?: DueDiligenceItemStatus;
  notes?: string;
  reviewerNotes?: string;
  clarificationRequest?: string;
  evidenceDocumentIds?: string[];
  deadline?: string;
}

export class DealRoomService {
  /**
   * 1. Fetch all deal rooms accessible to current user
   */
  public static async getDealRooms(): Promise<DealRoom[]> {
    const response = await apiClient.get<DealRoom[]>('/deal-rooms');
    return response.data || [];
  }

  /**
   * 2. Fetch single deal room details with full populated data
   */
  public static async getDealRoomById(id: string): Promise<DealRoom> {
    const response = await apiClient.get<DealRoom>(`/deal-rooms/${id}`);
    if (!response.data) {
      throw new Error(response.message || 'Deal room not found');
    }
    return response.data;
  }

  /**
   * 2B. Explicitly accept Confidentiality NDA for a deal room
   */
  public static async acceptNda(id: string, ndaVersion = 1): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/nda/accept`, {
      accepted: true,
      ndaVersion,
    });
    if (!response.data) {
      throw new Error(response.message || 'Failed to record Confidentiality NDA acceptance');
    }
    return response.data;
  }

  /**
   * 3. Fetch documents for a deal room
   */
  public static async getDealRoomDocuments(id: string): Promise<DealDocument[]> {
    const response = await apiClient.get<DealDocument[]>(`/deal-rooms/${id}/documents`);
    return response.data || [];
  }

  /**
   * 4. Upload document to private storage
   */
  public static async uploadDocument(
    id: string,
    params: UploadDocumentParams
  ): Promise<DealDocument> {
    const formData = new FormData();

    formData.append('file', {
      uri: params.file.uri,
      name: params.file.name,
      type: params.file.mimeType || 'application/octet-stream',
    } as any);

    formData.append('title', params.title);
    formData.append('category', params.category);

    if (params.isInternalOnly !== undefined) {
      formData.append('isInternalOnly', String(params.isInternalOnly));
    }
    if (params.relatedDiligenceItem) {
      formData.append('relatedDiligenceItem', params.relatedDiligenceItem);
    }
    if (params.notes) {
      formData.append('notes', params.notes);
    }

    const response = await apiClient.post<DealDocument>(
      `/deal-rooms/${id}/documents`,
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      }
    );

    if (!response.data) {
      throw new Error(response.message || 'Document upload failed');
    }
    return response.data;
  }

  /**
   * 5. Upload new document version
   */
  public static async uploadDocumentVersion(
    id: string,
    docId: string,
    file: { uri: string; name: string; mimeType?: string },
    changeNote?: string
  ): Promise<DealDocument> {
    const formData = new FormData();
    formData.append('file', {
      uri: file.uri,
      name: file.name,
      type: file.mimeType || 'application/octet-stream',
    } as any);

    if (changeNote) {
      formData.append('changeNote', changeNote);
    }

    const response = await apiClient.post<DealDocument>(
      `/deal-rooms/${id}/documents/${docId}/versions`,
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      }
    );

    if (!response.data) {
      throw new Error(response.message || 'Failed to upload document version');
    }
    return response.data;
  }

  /**
   * 6. Download private document securely using Bearer authorization
   */
  public static async downloadDocument(
    id: string,
    docId: string,
    fileName: string
  ): Promise<string> {
    const downloadUrl = `${apiClient.getBaseUrl()}/deal-rooms/${id}/documents/${docId}/download`;
    const token = await SecureStorageService.getAccessToken();

    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const localUri = `${FileSystem.cacheDirectory}${Date.now()}_${safeFileName}`;

    const downloadResult = await FileSystem.downloadAsync(downloadUrl, localUri, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (downloadResult.status !== 200) {
      throw new Error(`Download failed with status ${downloadResult.status}. Access may be restricted.`);
    }

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(downloadResult.uri, {
        dialogTitle: `View ${fileName}`,
        mimeType: 'application/pdf',
      });
    }

    return downloadResult.uri;
  }

  /**
   * 7. Update document status (for brokers & admins)
   */
  public static async updateDocumentStatus(
    id: string,
    docId: string,
    status: DealDocumentStatus,
    reviewerNotes?: string,
    expectedDocumentVersion?: number,
    expectedDocumentHash?: string,
    adminReviewedConfirmed?: boolean,
    rejectionReason?: string
  ): Promise<DealDocument> {
    const response = await apiClient.patch<DealDocument>(
      `/deal-rooms/${id}/documents/${docId}/status`,
      {
        status,
        reviewerNotes,
        ...(rejectionReason ? { rejectionReason } : {}),
        ...(expectedDocumentVersion !== undefined ? { expectedDocumentVersion } : {}),
        ...(expectedDocumentHash ? { expectedDocumentHash } : {}),
        ...(adminReviewedConfirmed !== undefined ? { adminReviewedConfirmed } : {}),
      }
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update document status');
    }
    return response.data;
  }

  /**
   * 8. Delete document (authorized uploader or broker/admin)
   */
  public static async deleteDocument(id: string, docId: string): Promise<void> {
    await apiClient.delete(`/deal-rooms/${id}/documents/${docId}`);
  }

  public static async updateDocumentPillarAssignments(
    id: string,
    docId: string,
    payload: {
      primaryPillar?: string;
      additionalPillars?: string[];
      justification?: string;
      expectedDocumentVersion?: number;
    }
  ): Promise<DealDocument> {
    const response = await apiClient.patch<DealDocument>(
      `/deal-rooms/${id}/documents/${docId}/pillar-assignments`,
      payload
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update pillar assignments');
    }
    return response.data;
  }

  /**
   * 9. Fetch Due Diligence Checklist
   */
  public static async getDueDiligence(id: string): Promise<DueDiligenceChecklist> {
    const response = await apiClient.get<DueDiligenceChecklist>(`/deal-rooms/${id}/due-diligence`);
    if (!response.data) {
      throw new Error(response.message || 'Failed to fetch due diligence checklist');
    }
    return response.data;
  }

  /**
   * 10. Update Due Diligence item status & review notes
   */
  public static async updateDueDiligenceItem(
    id: string,
    itemId: string,
    params: UpdateDiligenceItemParams
  ): Promise<DueDiligenceChecklist> {
    const response = await apiClient.patch<DueDiligenceChecklist>(
      `/deal-rooms/${id}/due-diligence/${itemId}`,
      params
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update diligence item');
    }
    return response.data;
  }

  /**
   * 11. Fetch Deal Room messages
   */
  public static async getMessages(id: string): Promise<DealMessage[]> {
    const response = await apiClient.get<DealMessage[]>(`/deal-rooms/${id}/messages`);
    return response.data || [];
  }

  /**
   * 12. Post message to Deal Room
   */
  public static async postMessage(
    id: string,
    params: {
      text: string;
      isInternal?: boolean;
      relatedDocument?: string;
      relatedDiligenceItem?: string;
    }
  ): Promise<DealMessage> {
    const response = await apiClient.post<DealMessage>(`/deal-rooms/${id}/messages`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to send message');
    }
    return response.data;
  }

  /**
   * 13a. Request / resend 6-digit email OTP for commercial confirmation
   */
  public static async requestAgreementOtp(
    id: string,
    payload: {
      agreementVersion: number;
      agreementDocumentId: string;
      agreementDocumentVersion: number;
      agreementDocumentHash: string;
    }
  ): Promise<{
    challengeId: string;
    maskedEmail: string;
    expiresAt: string;
    resendAvailableAt: string;
    attemptsRemaining: number;
    resendsRemaining: number;
  }> {
    const response = await apiClient.post<any>(
      `/deal-rooms/${id}/agreement/otp/request`,
      payload
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to send verification code');
    }
    return response.data;
  }

  /**
   * 13b. Decline agreement confirmation with mandatory reason
   */
  public static async declineAgreement(id: string, reason: string): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/agreement/decline`, {
      reason,
    });
    if (!response.data) {
      throw new Error(response.message || 'Failed to decline agreement');
    }
    return response.data;
  }

  /**
   * 13c. Admin / Super Admin cancel agreement workflow
   */
  public static async cancelAgreement(id: string, reason: string): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/agreement/cancel`, {
      reason,
    });
    if (!response.data) {
      throw new Error(response.message || 'Failed to cancel agreement');
    }
    return response.data;
  }

  /**
   * 13. Confirm Deal Room agreement (internal commercial acknowledgment with OTP)
   */
  public static async signAgreement(
    id: string,
    payload:
      | number
      | {
          agreementVersion?: number;
          agreementDocumentId?: string;
          agreementDocumentVersion?: number;
          agreementDocumentHash?: string;
          consentAccepted: boolean;
          otpCode: string;
        }
  ): Promise<DealRoom> {
    const body =
      typeof payload === 'number'
        ? { agreementVersion: payload, consentAccepted: true }
        : payload;
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/sign`, body);
    if (!response.data) {
      throw new Error(response.message || 'Failed to confirm agreement');
    }
    return response.data;
  }

  /**
   * 14. Fetch deal room negotiation & diligence meetings
   */
  public static async getMeetings(id: string): Promise<DealRoomMeeting[]> {
    const response = await apiClient.get<DealRoomMeeting[]>(`/deal-rooms/${id}/meetings`);
    return response.data || [];
  }

  /**
   * 15. Schedule negotiation meeting
   */
  public static async scheduleMeeting(
    id: string,
    params: {
      title: string;
      meetingType?: string;
      scheduledStartTime: string;
      scheduledEndTime: string;
      meetingUrl?: string;
      locationDetails?: string;
      agenda: string;
    }
  ): Promise<DealRoomMeeting> {
    const response = await apiClient.post<DealRoomMeeting>(`/deal-rooms/${id}/meetings`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to schedule meeting');
    }
    return response.data;
  }

  /**
   * 16. Edit meeting details (requires expectedVersion)
   */
  public static async updateMeeting(
    id: string,
    meetingId: string,
    params: {
      expectedVersion: number;
      title?: string;
      agenda?: string;
      meetingUrl?: string;
      locationDetails?: string;
    }
  ): Promise<DealRoomMeeting> {
    const response = await apiClient.patch<DealRoomMeeting>(
      `/deal-rooms/${id}/meetings/${meetingId}`,
      params
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update meeting details');
    }
    return response.data;
  }

  /**
   * 17. Reschedule meeting (requires expectedVersion + reason)
   */
  public static async rescheduleMeeting(
    id: string,
    meetingId: string,
    params: {
      expectedVersion: number;
      scheduledStartTime: string;
      scheduledEndTime: string;
      meetingUrl?: string;
      reason: string;
    }
  ): Promise<DealRoomMeeting> {
    const response = await apiClient.post<DealRoomMeeting>(
      `/deal-rooms/${id}/meetings/${meetingId}/reschedule`,
      params
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to reschedule meeting');
    }
    return response.data;
  }

  /**
   * 18. Cancel meeting (requires expectedVersion + reason)
   */
  public static async cancelMeeting(
    id: string,
    meetingId: string,
    params: {
      expectedVersion: number;
      reason: string;
    }
  ): Promise<DealRoomMeeting> {
    const response = await apiClient.post<DealRoomMeeting>(
      `/deal-rooms/${id}/meetings/${meetingId}/cancel`,
      params
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to cancel meeting');
    }
    return response.data;
  }

  /**
   * 19. Update meeting status (completed / no_show, requires expectedVersion)
   */
  public static async updateMeetingStatus(
    id: string,
    meetingId: string,
    params: {
      expectedVersion: number;
      status: 'completed' | 'no_show';
      notes?: string;
      actionItems?: string[];
    }
  ): Promise<DealRoomMeeting> {
    const response = await apiClient.patch<DealRoomMeeting>(
      `/deal-rooms/${id}/meetings/${meetingId}/status`,
      params
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update meeting status');
    }
    return response.data;
  }

  /**
   * 20. Submit final executed agreement PDF / document reference
   */
  public static async submitFinalExecution(
    id: string,
    params: {
      documentId: string;
      executionMethod: 'wet_ink_scanned' | 'aadhaar_esign' | 'docusign' | 'notarized_counterpart' | 'other_certified';
      executionDate: string;
      notes?: string;
    }
  ): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/final-execution/submit`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to submit final executed agreement');
    }
    return response.data;
  }

  /**
   * 23. Admin review of final executed agreement
   */
  public static async reviewFinalExecution(
    id: string,
    params: {
      status: 'APPROVED' | 'REJECTED';
      expectedDocumentVersion: number;
      expectedDocumentHash: string;
      adminReviewedConfirmed?: boolean;
      reviewerNotes?: string;
      rejectionReason?: string;
    }
  ): Promise<DealRoom> {
    const response = await apiClient.patch<DealRoom>(`/deal-rooms/${id}/final-execution/review`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to review final executed agreement');
    }
    return response.data;
  }

  public static async proposeFinancialTerms(
    id: string,
    params: {
      dealValue: number;
      franchiseFee?: number;
      calculationBasis: 'deal_value' | 'franchise_fee' | 'fixed';
      proposalNotes?: string;
    }
  ): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/financial-terms/propose`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to propose financial terms');
    }
    return response.data;
  }

  public static async reviewFinancialTerms(
    id: string,
    params: {
      status: 'APPROVED' | 'REJECTED';
      expectedVersion: number;
      reviewerNotes?: string;
      rejectionReason?: string;
    }
  ): Promise<DealRoom> {
    const response = await apiClient.patch<DealRoom>(`/deal-rooms/${id}/financial-terms/review`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to review financial terms');
    }
    return response.data;
  }

  public static async remediateFinancialTerms(
    id: string,
    params: {
      dealValue: number;
      franchiseFee?: number;
      calculationBasis: 'deal_value' | 'franchise_fee' | 'fixed';
      expectedRoomVersion: number;
      justification: string;
      confirmRemediation: boolean;
      acknowledgeExistingFinancialRecords?: boolean;
    }
  ): Promise<DealRoom> {
    const response = await apiClient.post<DealRoom>(`/deal-rooms/${id}/financial-terms/remediate`, params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to remediate financial terms');
    }
    return response.data;
  }
}
