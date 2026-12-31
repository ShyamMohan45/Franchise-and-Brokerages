import { apiClient } from './apiClient';
import { PaymentService } from './paymentService';

export class BrokerPayoutService {
  public static async getEarningsSummary() {
    const res = await apiClient.get<any>('/commissions/broker/earnings/summary');
    return res.data;
  }

  public static async getEarningsLedger(params?: {
    entryType?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
  }) {
    const qs = new URLSearchParams();
    if (params?.entryType) qs.set('entryType', params.entryType);
    if (params?.startDate) qs.set('startDate', params.startDate);
    if (params?.endDate) qs.set('endDate', params.endDate);
    if (params?.page) qs.set('page', String(params.page));
    const q = qs.toString() ? `?${qs.toString()}` : '';
    const res = await apiClient.get<any>(`/commissions/broker/earnings/ledger${q}`);
    return res.data || { entries: [] };
  }

  public static async listPayouts(status?: string, page = 1) {
    const q = '?page=' + page + (status && status !== 'ALL' ? `&status=${encodeURIComponent(status)}` : '');
    const res = await apiClient.get<any>(`/commissions/payouts${q}`);
    return res.data || { payouts: [] };
  }

  public static async requestPayout(payload: {
    idempotencyKey: string;
    amountINR: number;
    accountHolderName: string;
    bankName?: string;
    accountNumber?: string;
    ifscCode?: string;
    upiId?: string;
    notes?: string;
  }) {
    const res = await apiClient.post<any>('/commissions/payouts/request', payload);
    return res.data;
  }

  public static async cancelPayout(payoutId: string, reason?: string) {
    const res = await apiClient.post<any>(`/commissions/payouts/${encodeURIComponent(payoutId)}/cancel`, {
      reason,
    });
    return res.data;
  }

  public static async downloadReceiptPdf(payoutId: string, payoutNumber: string) {
    return PaymentService.downloadPdfToDevice(
      `/commissions/payouts/${encodeURIComponent(payoutId)}/receipt/pdf`,
      `${payoutNumber}-receipt.pdf`,
    );
  }
}
