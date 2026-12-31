import { apiClient } from './apiClient';
import { FranchiseApplication, CreateEnquiryPayload } from '../types/enquiry';

export class EnquiryService {
  /**
   * Submit a new investor enquiry / application for a franchise listing
   */
  public static async submitEnquiry(payload: CreateEnquiryPayload): Promise<FranchiseApplication> {
    const response = await apiClient.post<FranchiseApplication>('/applications', payload);
    if (!response.data) {
      throw new Error(response.message || 'Failed to submit franchise enquiry');
    }
    return response.data;
  }

  /**
   * Get all enquiries submitted by the authenticated investor
   */
  public static async getMyEnquiries(): Promise<FranchiseApplication[]> {
    const response = await apiClient.get<FranchiseApplication[]>('/applications/my');
    return response.data || [];
  }

  /**
   * Get all enquiries received by the authenticated brand owner
   */
  public static async getBrandEnquiries(): Promise<FranchiseApplication[]> {
    const response = await apiClient.get<FranchiseApplication[]>('/applications/business');
    return response.data || [];
  }

  /**
   * Get single application details by ID
   */
  public static async getEnquiryById(id: string): Promise<FranchiseApplication> {
    const response = await apiClient.get<FranchiseApplication>(`/applications/${id}`);
    if (!response.data) {
      throw new Error(response.message || 'Enquiry record not found');
    }
    return response.data;
  }

  public static async shortlistEnquiry(id: string, note?: string): Promise<FranchiseApplication> {
    const response = await apiClient.post<FranchiseApplication>(`/applications/${id}/shortlist`, { note });
    if (!response.data) {
      throw new Error(response.message || 'Failed to shortlist enquiry');
    }
    return response.data;
  }

  public static async rejectEnquiry(id: string, reason: string): Promise<FranchiseApplication> {
    const response = await apiClient.post<FranchiseApplication>(`/applications/${id}/reject`, { reason });
    if (!response.data) {
      throw new Error(response.message || 'Failed to decline enquiry');
    }
    return response.data;
  }

  public static async acceptAndIntroduce(id: string, notes?: string): Promise<any> {
    const response = await apiClient.post<any>(`/applications/${id}/accept-and-introduce`, { notes });
    if (!response.data) {
      throw new Error(response.message || 'Failed to send introduction request');
    }
    return response.data;
  }

  public static async scheduleEnquiryMeeting(
    id: string,
    payload: {
      title: string;
      scheduledStartTime: string;
      scheduledEndTime: string;
      meetingUrl?: string;
      agenda: string;
    }
  ): Promise<any> {
    const response = await apiClient.post<any>(`/applications/${id}/schedule-meeting`, payload);
    if (!response.data) {
      throw new Error(response.message || 'Failed to schedule meeting');
    }
    return response.data;
  }

  public static async getBrokerEnquiries(): Promise<FranchiseApplication[]> {
    const response = await apiClient.get<FranchiseApplication[]>('/applications/broker');
    return response.data || [];
  }

  public static async getAdminApplications(params?: {
    page?: number;
    limit?: number;
    status?: string;
    assigned?: string;
    search?: string;
  }): Promise<{ data: FranchiseApplication[]; meta?: any }> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status && params.status !== 'All') query.set('status', params.status);
    if (params?.assigned && params.assigned !== 'all') query.set('assigned', params.assigned);
    if (params?.search?.trim()) query.set('search', params.search.trim());
    const qs = query.toString();
    const response = await apiClient.get<FranchiseApplication[]>(`/applications/admin/all${qs ? `?${qs}` : ''}`);
    return { data: response.data || [], meta: (response as any).meta };
  }

  public static async getActiveBrokers(): Promise<Array<{ _id: string; fullName: string; email: string; phone?: string }>> {
    const response = await apiClient.get<Array<{ _id: string; fullName: string; email: string; phone?: string }>>(
      '/admin/brokers'
    );
    return response.data || [];
  }

  public static async assignBroker(
    entityType: 'application' | 'introduction' | 'lead' | 'deal' | 'deal_room',
    entityId: string,
    brokerId: string,
    note?: string
  ): Promise<any> {
    const response = await apiClient.post<any>('/admin/assign-broker', {
      entityType,
      entityId,
      brokerId,
      note,
    });
    if (!response.success) {
      throw new Error(response.message || 'Failed to assign broker');
    }
    return response.data;
  }

  public static async updateApplicationStatus(id: string, status: string, note?: string): Promise<FranchiseApplication> {
    const response = await apiClient.patch<FranchiseApplication>(`/applications/${id}/status`, {
      status,
      note,
    });
    if (!response.data) {
      throw new Error(response.message || 'Failed to update enquiry status');
    }
    return response.data;
  }
}
