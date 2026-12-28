import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { apiClient } from './apiClient';
import { SecureStorageService } from './secureStorage';
import {
  CreateOrderParams,
  RazorpayOrderResponse,
  VerifyPaymentParams,
  PaymentTransactionItem,
  InvoiceItem,
  AdminRevenueMetrics,
} from '../types/payment';

export class PaymentService {
  /**
   * 1. Create a server-side payment checkout order
   * Reuses the existing backend PaymentService.createOrder endpoint.
   */
  public static async createOrder(params: CreateOrderParams): Promise<RazorpayOrderResponse> {
    const response = await apiClient.post<RazorpayOrderResponse>('/payments/order', params);
    if (!response.data) {
      throw new Error(response.message || 'Failed to create payment checkout order');
    }
    return response.data;
  }

  /**
   * 2. Submit cryptographic payment signature to backend for verification
   * Only the backend verification endpoint can fulfill entitlements.
   * Client success callbacks without signature verification are never accepted.
   */
  public static async verifyPayment(params: VerifyPaymentParams): Promise<{
    transaction: PaymentTransactionItem;
    invoice?: InvoiceItem;
  }> {
    const response = await apiClient.post<{
      transaction: PaymentTransactionItem;
      invoice?: InvoiceItem;
    }>('/payments/verify', params);

    if (!response.data || !response.success) {
      throw new Error(response.message || 'Payment cryptographic signature verification failed');
    }
    return response.data;
  }

  /**
   * 3. Fetch user's payment transaction history
   */
  public static async getPaymentHistory(): Promise<PaymentTransactionItem[]> {
    const response = await apiClient.get<PaymentTransactionItem[]>('/payments/history');
    return response.data || [];
  }

  /**
   * 4. Fetch user's statutory GST tax invoices
   */
  public static async getInvoices(): Promise<InvoiceItem[]> {
    const response = await apiClient.get<InvoiceItem[]>('/payments/invoices');
    return response.data || [];
  }

  /**
   * 5. Fetch a single invoice with full items and tax details
   */
  public static async getInvoiceById(id: string): Promise<InvoiceItem> {
    const response = await apiClient.get<InvoiceItem>(`/payments/invoices/${id}`);
    if (!response.data) {
      throw new Error(response.message || 'Invoice record not found');
    }
    return response.data;
  }

  /**
   * 6. Fetch Admin Platform Revenue Dashboard metrics (Admin & Super Admin only)
   */
  public static async getAdminRevenueMetrics(): Promise<AdminRevenueMetrics> {
    const response = await apiClient.get<AdminRevenueMetrics>('/payments/admin/dashboard');
    if (!response.data) {
      throw new Error(response.message || 'Failed to fetch admin revenue metrics');
    }
    return response.data;
  }

  /**
   * 7. Issue administrative refund for a transaction (Admin & Super Admin only)
   */
  public static async processRefund(
    transactionId: string,
    reason: string,
    amountINR?: number
  ): Promise<PaymentTransactionItem> {
    const response = await apiClient.post<PaymentTransactionItem>('/payments/admin/refund', {
      transactionId,
      reason,
      amountINR,
    });
    if (!response.data) {
      throw new Error(response.message || 'Refund processing failed');
    }
    return response.data;
  }

  public static async cancelTransaction(
    transactionReference: string,
    reason?: string
  ): Promise<PaymentTransactionItem | null> {
    const response = await apiClient.post<PaymentTransactionItem>(
      `/payments/${encodeURIComponent(transactionReference)}/cancel`,
      { reason: reason || 'Checkout dismissed on mobile' }
    );
    return response.data || null;
  }

  public static async failTransaction(
    transactionReference: string,
    failureCode?: string,
    failureReason?: string
  ): Promise<PaymentTransactionItem | null> {
    const response = await apiClient.post<PaymentTransactionItem>(
      `/payments/${encodeURIComponent(transactionReference)}/fail`,
      {
        failureCode: failureCode || 'CHECKOUT_FAILED',
        failureReason: failureReason || 'Mobile checkout failed',
      }
    );
    return response.data || null;
  }

  public static async retryTransaction(transactionReference: string): Promise<RazorpayOrderResponse> {
    const response = await apiClient.post<RazorpayOrderResponse>(
      `/payments/${encodeURIComponent(transactionReference)}/retry`,
      {}
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to retry payment transaction');
    }
    return response.data;
  }

  public static async getCommissionPayables(): Promise<{
    agreements: any[];
    invoices: InvoiceItem[];
    transactions: PaymentTransactionItem[];
  }> {
    const response = await apiClient.get<{
      agreements: any[];
      invoices: InvoiceItem[];
      transactions: PaymentTransactionItem[];
    }>('/payments/commission-payables');
    return response.data || { agreements: [], invoices: [], transactions: [] };
  }

  public static async issueAgreementInvoice(
    agreementId: string,
    payload: {
      milestoneTitle?: string;
      amountINR?: number;
      dueDate?: string;
      status?: 'draft' | 'issued';
      notes?: string;
    }
  ): Promise<InvoiceItem> {
    const response = await apiClient.post<InvoiceItem>(
      `/payments/commissions/agreements/${encodeURIComponent(agreementId)}/invoices`,
      payload
    );
    if (!response.data) {
      throw new Error(response.message || 'Failed to generate commercial invoice');
    }
    return response.data;
  }

  public static async downloadPdfToDevice(relativePath: string, filename: string): Promise<string> {
    const cleanPath = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
    const baseUrl = apiClient.getBaseUrl().replace(/\/+$/, '');
    const targetUrl = `${baseUrl}${cleanPath}`;
    const token = await SecureStorageService.getAccessToken();
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const localUri = `${FileSystem.documentDirectory || FileSystem.cacheDirectory}${safeName}`;

    const result = await FileSystem.downloadAsync(targetUrl, localUri, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

    if (result.status < 200 || result.status >= 300) {
      throw new Error(`Unable to download file (HTTP ${result.status})`);
    }

    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(result.uri, {
        mimeType: safeName.endsWith('.csv') ? 'text/csv' : 'application/pdf',
        dialogTitle: safeName,
      });
    }
    return result.uri;
  }

  public static formatRazorpayModeLabel(tx: any): 'Sandbox' | 'Razorpay Test' | 'Razorpay Live' | 'Unknown' {
    if (!tx) return 'Unknown';
    if (tx.isSandbox === true) return 'Sandbox';
    const mode = tx.metadata?.razorpayMode;
    if (mode === 'test') return 'Razorpay Test';
    if (mode === 'live') return 'Razorpay Live';
    return 'Unknown';
  }
}
