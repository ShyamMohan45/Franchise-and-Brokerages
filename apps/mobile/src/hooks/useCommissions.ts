import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CommissionAgreement,
  CommissionAgreementStatus,
  CommissionConfig,
} from '../types/commission';
import {
  CommissionService,
  CreateCommissionAgreementPayload,
  RecordPaymentPayload,
} from '../services/commissionService';

export function useCommissions(initialStatus = 'ALL') {
  const [agreements, setAgreements] = useState<CommissionAgreement[]>([]);
  const [config, setConfig] = useState<CommissionConfig>({
    defaultCommissionRatePercent: 5,
    defaultCommissionRateDecimal: 0.05,
    defaultGstRatePercent: 18,
    currency: 'INR',
  });
  const [selectedStatus, setSelectedStatus] = useState<string>(initialStatus);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAgreements = useCallback(
    async (status: string, isRefresh = false) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const [data, cfg] = await Promise.all([
          CommissionService.getAgreements({
            status: status === 'ALL' ? undefined : status,
          }),
          CommissionService.getConfig().catch(() => null),
        ]);
        setAgreements(data);
        if (cfg) setConfig(cfg);
      } catch (err: any) {
        setError(err?.message || 'Failed to load commission agreements');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchAgreements(selectedStatus);
  }, [selectedStatus, fetchAgreements]);

  const refresh = () => fetchAgreements(selectedStatus, true);

  const activeAgreements = useMemo(
    () => agreements.filter((a) => a.status !== 'CANCELLED' && a.status !== 'TERMINATED'),
    [agreements]
  );

  const totalExpected = useMemo(
    () => activeAgreements.reduce((sum, a) => sum + (a.expectedCommission || 0), 0),
    [activeAgreements]
  );

  const totalEarned = useMemo(
    () => activeAgreements.reduce((sum, a) => sum + (a.earnedCommission || 0), 0),
    [activeAgreements]
  );

  const totalReceived = useMemo(
    () => activeAgreements.reduce((sum, a) => sum + (a.receivedRevenue || 0), 0),
    [activeAgreements]
  );

  const totalPending = useMemo(
    () => activeAgreements.reduce((sum, a) => sum + (a.pendingCommission || 0), 0),
    [activeAgreements]
  );

  const totalRefunded = useMemo(
    () => activeAgreements.reduce((sum, a) => sum + (a.refundedAmount || 0), 0),
    [activeAgreements]
  );

  const createAgreement = async (payload: CreateCommissionAgreementPayload) => {
    const created = await CommissionService.createAgreement(payload);
    fetchAgreements(selectedStatus, true);
    return created;
  };

  const recordPayment = async (payload: RecordPaymentPayload) => {
    try {
      const payment = await CommissionService.recordPayment(payload);
      fetchAgreements(selectedStatus, true);
      return payment;
    } catch (err: any) {
      throw new Error(err?.message || 'Failed to record payment');
    }
  };

  const updateStatus = async (
    id: string,
    status: CommissionAgreementStatus,
    notes?: string
  ) => {
    try {
      const updated = await CommissionService.updateAgreementStatus(id, status, notes);
      setAgreements((prev) => prev.map((a) => (a._id === id ? updated : a)));
      return updated;
    } catch (err: any) {
      throw new Error(err?.message || 'Failed to update agreement status');
    }
  };

  return {
    agreements,
    config,
    selectedStatus,
    setSelectedStatus,
    totalExpected,
    totalEarned,
    totalReceived,
    totalPending,
    totalRefunded,
    isLoading,
    loading: isLoading,
    isRefreshing,
    refreshing: isRefreshing,
    error,
    refresh,
    createAgreement,
    recordPayment,
    updateStatus,
  };
}
