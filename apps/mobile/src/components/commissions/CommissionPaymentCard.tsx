import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, spacing } from '../../theme';
import { Card } from '../Card';
import { Badge, BadgeVariant } from '../Badge';
import { CommissionPayment } from '../../types/commission';

interface CommissionPaymentCardProps {
  payment: CommissionPayment;
  canAdminVerify?: boolean;
  canAdminRefund?: boolean;
  onVerify?: () => void;
  onReject?: () => void;
  onRefund?: () => void;
  onDownloadReceipt?: () => void;
}

export const CommissionPaymentCard: React.FC<CommissionPaymentCardProps> = ({
  payment,
  canAdminVerify = false,
  canAdminRefund = false,
  onVerify,
  onReject,
  onRefund,
  onDownloadReceipt,
}) => {
  const formatCurrency = (val?: number) => {
    if (!val) return '₹0';
    return `₹${val.toLocaleString('en-IN')}`;
  };

  const getBadgeVariant = (status?: string): BadgeVariant => {
    switch (status) {
      case 'VERIFIED':
        return 'success';
      case 'SUBMITTED_FOR_VERIFICATION':
      case 'PENDING':
      case 'INITIATED':
      case 'PARTIALLY_REFUNDED':
        return 'warning';
      case 'REJECTED':
      case 'FAILED':
      case 'REFUNDED':
      case 'REVERSED':
        return 'danger';
      default:
        return 'gold';
    }
  };

  const isPendingVerification = ['INITIATED', 'PENDING', 'SUBMITTED_FOR_VERIFICATION'].includes(
    payment.status
  );
  const remainingRefundable = Math.max(0, (payment.amount || 0) - (payment.refundedAmount || 0));
  const isRefundable =
    ['VERIFIED', 'PARTIALLY_REFUNDED'].includes(payment.status) && remainingRefundable > 0;

  return (
    <Card style={styles.card} padding="md">
      <View style={styles.topRow}>
        <View style={styles.refGroup}>
          <Ionicons name="receipt-outline" size={18} color={colors.accent.teal} />
          <Text style={styles.refText}>{payment.paymentReference}</Text>
        </View>
        <Badge
          label={(payment.status || 'SUBMITTED_FOR_VERIFICATION').replace(/_/g, ' ')}
          variant={getBadgeVariant(payment.status)}
          size="sm"
        />
      </View>

      <View style={styles.middleRow}>
        <View>
          <Text style={styles.amountText}>{formatCurrency(payment.amount)}</Text>
          {typeof payment.refundedAmount === 'number' && payment.refundedAmount > 0 && (
            <Text style={styles.refundText}>
              Refunded / Reversed: {formatCurrency(payment.refundedAmount)}
            </Text>
          )}
          <Text style={styles.methodText}>
            Via {payment.paymentMethod?.toUpperCase() || 'BANK TRANSFER'} • Paid by {payment.payerName}
          </Text>
        </View>
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.dateText}>
          Date: {new Date(payment.paymentDate || payment.createdAt).toLocaleDateString()}
        </Text>
        {payment.milestoneTitle && (
          <Text style={styles.milestoneTag} numberOfLines={1}>
            {payment.milestoneTitle}
          </Text>
        )}
      </View>

      {(canAdminVerify && isPendingVerification) ||
      (canAdminRefund && isRefundable) ||
      (onDownloadReceipt && ['VERIFIED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(payment.status)) ? (
        <View style={styles.adminActionRow}>
          {onDownloadReceipt &&
            ['VERIFIED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(payment.status) && (
              <TouchableOpacity style={styles.verifyBtn} onPress={onDownloadReceipt}>
                <Text style={styles.verifyBtnText}>Receipt PDF</Text>
              </TouchableOpacity>
            )}
          {canAdminVerify && isPendingVerification && (
            <>
              <TouchableOpacity style={styles.verifyBtn} onPress={onVerify}>
                <Text style={styles.verifyBtnText}>Verify Payment</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.rejectBtn} onPress={onReject}>
                <Text style={styles.rejectBtnText}>Reject</Text>
              </TouchableOpacity>
            </>
          )}
          {canAdminRefund && isRefundable && (
            <TouchableOpacity style={styles.refundBtn} onPress={onRefund}>
              <Text style={styles.refundBtnText}>Refund / Reverse</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  refGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  refText: {
    ...typography.captionBold,
    color: colors.text.primary,
    fontSize: 12,
  },
  middleRow: {
    marginVertical: 4,
  },
  amountText: {
    ...typography.bodyBold,
    fontSize: 18,
    color: colors.success.DEFAULT,
  },
  methodText: {
    ...typography.caption,
    color: colors.text.muted,
    fontSize: 11,
    marginTop: 2,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: 4,
  },
  dateText: {
    ...typography.caption,
    color: colors.text.muted,
    fontSize: 11,
  },
  milestoneTag: {
    ...typography.captionBold,
    color: colors.primary.DEFAULT,
    fontSize: 11,
    maxWidth: '55%',
  },
  refundText: {
    ...typography.captionBold,
    color: colors.danger.DEFAULT,
    fontSize: 11,
    marginTop: 2,
  },
  adminActionRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  verifyBtn: {
    flex: 1,
    backgroundColor: colors.success.DEFAULT,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  verifyBtnText: {
    ...typography.captionBold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  rejectBtn: {
    paddingHorizontal: spacing.md,
    backgroundColor: '#FEE2E2',
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  rejectBtnText: {
    ...typography.captionBold,
    color: colors.danger.DEFAULT,
    fontSize: 11,
  },
  refundBtn: {
    flex: 1,
    backgroundColor: '#FEF3C7',
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  refundBtnText: {
    ...typography.captionBold,
    color: '#92400E',
    fontSize: 11,
  },
});
