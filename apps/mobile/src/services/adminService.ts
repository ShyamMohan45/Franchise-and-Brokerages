import { apiClient } from './apiClient';
import {
  AdminDashboardMetrics,
  AdminUserItem,
  AdminBusinessItem,
  AdminFranchiseItem,
  AuditLogItem,
  BusinessAnalytics,
} from '../types/admin';

export class AdminService {
  /**
   * 1. Fetch live admin dashboard metrics
   */
  public static async getDashboardMetrics(): Promise<AdminDashboardMetrics> {
    const response = await apiClient.get<AdminDashboardMetrics>('/admin/dashboard');
    if (!response.data) {
      throw new Error(response.message || 'Failed to load admin metrics');
    }
    return response.data;
  }

  /**
   * 2. Fetch paginated users list
   */
  public static async getUsers(params: {
    page?: number;
    limit?: number;
    role?: string;
    search?: string;
  } = {}): Promise<{
    users: AdminUserItem[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', String(params.page));
    if (params.limit) query.append('limit', String(params.limit));
    if (params.role && params.role !== 'All') query.append('role', params.role);
    if (params.search) query.append('search', params.search);

    const qs = query.toString();
    const response = await apiClient.get<AdminUserItem[]>(`/admin/users${qs ? `?${qs}` : ''}`);

    return {
      users: response.data || [],
      meta: {
        page: response.meta?.page || 1,
        limit: response.meta?.limit || 15,
        total: response.meta?.total || 0,
        totalPages: response.meta?.totalPages || 1,
      },
    };
  }

  /**
   * 3. Update user role and account status (Super Admin only)
   */
  public static async updateUserRoleAndStatus(
    id: string,
    payload: { role?: string; status?: string }
  ): Promise<AdminUserItem> {
    const response = await apiClient.patch<AdminUserItem>(`/admin/users/${id}`, payload);
    if (!response.data) {
      throw new Error(response.message || 'Failed to update user');
    }
    return response.data;
  }

  /**
   * 3b. Provision a new Broker account (Super Admin only)
   */
  public static async createBroker(payload: {
    fullName: string;
    email: string;
    phone: string;
    status?: 'active' | 'pending_verification' | 'suspended';
    setupMode?: 'invite' | 'password';
    password?: string;
  }): Promise<AdminUserItem> {
    const response = await apiClient.post<AdminUserItem>('/admin/brokers', payload);
    if (!response.data) {
      throw new Error(response.message || 'Failed to provision broker');
    }
    return response.data;
  }

  /**
   * 3c. Activate or deactivate an existing Broker account (Super Admin only)
   */
  public static async updateBrokerStatus(
    id: string,
    status: 'active' | 'suspended'
  ): Promise<AdminUserItem> {
    const response = await apiClient.patch<AdminUserItem>(`/admin/brokers/${id}/status`, { status });
    if (!response.data) {
      throw new Error(response.message || 'Failed to update broker status');
    }
    return response.data;
  }

  /**
   * 4. Fetch business profiles for approval review
   */
  public static async getBusinesses(params: { status?: string } = {}): Promise<AdminBusinessItem[]> {
    const query = new URLSearchParams();
    if (params.status && params.status !== 'All') query.append('status', params.status);

    const qs = query.toString();
    const response = await apiClient.get<AdminBusinessItem[]>(
      `/admin/businesses${qs ? `?${qs}` : ''}`
    );
    return response.data || [];
  }

  /**
   * 5. Approve or reject business profile
   */
  public static async updateBusinessStatus(
    id: string,
    status: 'approved' | 'rejected' | 'under_review' | 'action_required',
    adminReviewNotes?: string
  ): Promise<AdminBusinessItem> {
    const response = await apiClient.patch<AdminBusinessItem>(
      `/admin/businesses/${id}/status`,
      { status, adminReviewNotes }
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to update business status');
    }
    return response.data;
  }

  /**
   * 6. Fetch paginated franchise listings for admin compliance review
   */
  public static async getFranchises(params: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
  } = {}): Promise<{
    listings: AdminFranchiseItem[];
    meta: { page: number; limit: number; total: number; totalPages: number; pendingCount: number };
  }> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', String(params.page));
    if (params.limit) query.append('limit', String(params.limit));
    if (params.status && params.status !== 'All') query.append('status', params.status);
    if (params.search && params.search.trim()) query.append('search', params.search.trim());

    const qs = query.toString();
    const response = await apiClient.get<AdminFranchiseItem[]>(
      `/admin/franchises${qs ? `?${qs}` : ''}`
    );

    return {
      listings: response.data || [],
      meta: {
        page: response.meta?.page || 1,
        limit: response.meta?.limit || 15,
        total: response.meta?.total || 0,
        totalPages: response.meta?.totalPages || 1,
        pendingCount: (response.meta as any)?.pendingCount || 0,
      },
    };
  }

  /**
   * 6b. Review franchise listing using canonical workflow endpoint
   */
  public static async reviewFranchiseOpportunity(
    id: string,
    payload: {
      action: 'APPROVE' | 'REJECT' | 'REQUEST_CORRECTIONS';
      publishImmediately?: boolean;
      rejectionReason?: string;
      correctionNotes?: string;
    }
  ): Promise<AdminFranchiseItem> {
    const response = await apiClient.post<AdminFranchiseItem>(`/franchises/${id}/review`, payload);
    if (!response.data) {
      throw new Error(response.message || 'Failed to review franchise listing');
    }
    return response.data;
  }

  /**
   * 6c. Publish an already approved franchise listing
   */
  public static async publishFranchiseOpportunity(id: string): Promise<AdminFranchiseItem> {
    const response = await apiClient.post<AdminFranchiseItem>(`/franchises/${id}/publish`, {});
    if (!response.data) {
      throw new Error(response.message || 'Failed to publish franchise listing');
    }
    return response.data;
  }

  /**
   * 6d. Update franchise listing status or featured flag
   */
  public static async updateFranchiseListingStatus(
    id: string,
    status?: string,
    isFeatured?: boolean
  ): Promise<any> {
    const response = await apiClient.patch<any>(`/admin/franchises/${id}/status`, {
      status,
      isFeatured,
    });
    if (!response.data) {
      throw new Error(response.message || 'Failed to update franchise listing status');
    }
    return response.data;
  }

  /**
   * 7. Fetch system audit logs
   */
  public static async getAuditLogs(params: { page?: number; limit?: number } = {}): Promise<{
    logs: AuditLogItem[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', String(params.page));
    if (params.limit) query.append('limit', String(params.limit));

    const qs = query.toString();
    const response = await apiClient.get<AuditLogItem[]>(`/admin/audit-logs${qs ? `?${qs}` : ''}`);

    return {
      logs: response.data || [],
      meta: {
        page: response.meta?.page || 1,
        limit: response.meta?.limit || 20,
        total: response.meta?.total || 0,
        totalPages: response.meta?.totalPages || 1,
      },
    };
  }

  /**
   * 8. Fetch platform business operations analytics
   */
  public static async getAnalytics(): Promise<BusinessAnalytics> {
    const response = await apiClient.get<BusinessAnalytics>('/analytics/dashboard');
    if (!response.data) {
      throw new Error(response.message || 'Failed to load business analytics');
    }
    return response.data;
  }
}
