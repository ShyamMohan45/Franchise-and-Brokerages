import { describe, it, expect } from 'vitest';
import {
  calculateCommissionTerms,
  roundHalfUp,
  toPaise,
  fromPaise,
} from '../services/commissionService';

describe('Phase B Commission Calculation & Rounding Service', () => {
  it('computes exact percentage commission on INR 30,00,000 at 5%', () => {
    const res = calculateCommissionTerms({
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      commissionRate: 5,
      dealValue: 3000000,
    });

    expect(res.expectedCommission).toBe(150000);
    expect(res.expectedCommissionPaise).toBe(15000000);
    expect(res.baseAmount).toBe(3000000);
    expect(res.baseAmountPaise).toBe(300000000);
  });

  it('computes exact fixed fee commission in INR and paise', () => {
    const res = calculateCommissionTerms({
      commissionType: 'fixed',
      calculationBasis: 'fixed',
      fixedAmount: 125000.75,
      dealValue: 2500000,
    });

    expect(res.expectedCommission).toBe(125000.75);
    expect(res.expectedCommissionPaise).toBe(12500075);
    expect(res.fixedAmountPaise).toBe(12500075);
  });

  it('applies deterministic HALF_UP integer paise rounding on fractional percentages', () => {
    // Base 100001 INR = 10000100 paise; 3.33% = 333 hundredths
    // 10000100 * 333 / 10000 = 333003.33 -> 333003 paise = 3330.03 INR
    const res = calculateCommissionTerms({
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      commissionRate: 3.33,
      dealValue: 100001,
    });

    expect(res.expectedCommissionPaise).toBe(333003);
    expect(res.expectedCommission).toBe(3330.03);

    // Explicit .5 paise boundary check -> rounds half up
    expect(roundHalfUp(100.5)).toBe(101);
    expect(roundHalfUp(100.49)).toBe(100);
    expect(toPaise(12.345)).toBe(1235);
    expect(fromPaise(1235)).toBe(12.35);
  });

  it('rejects zero and negative commission inputs', () => {
    expect(() =>
      calculateCommissionTerms({
        commissionType: 'percentage',
        commissionRate: 0,
        dealValue: 3000000,
      })
    ).toThrow();

    expect(() =>
      calculateCommissionTerms({
        commissionType: 'percentage',
        commissionRate: -5,
        dealValue: 3000000,
      })
    ).toThrow();

    expect(() =>
      calculateCommissionTerms({
        commissionType: 'percentage',
        commissionRate: 5,
        dealValue: 0,
      })
    ).toThrow();

    expect(() =>
      calculateCommissionTerms({
        commissionType: 'fixed',
        fixedAmount: 0,
      })
    ).toThrow();
  });
});
