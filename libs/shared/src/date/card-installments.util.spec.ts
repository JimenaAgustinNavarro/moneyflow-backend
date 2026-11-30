import { addMoney } from '../decimal/decimal.util';
import { buildCardInstallmentSchedule, splitInstallmentAmounts } from './card-installments.util';

describe('card-installments.util', () => {
  describe('splitInstallmentAmounts', () => {
    it('splits an exact divisible amount across N installments with zero drift', () => {
      const result = splitInstallmentAmounts('300.00', 3);
      expect(result).toEqual(['100.00', '100.00', '100.00']);
    });

    it('distributes remainder cents equitably (+0.01) across first rem installments for 100.00 / 3', () => {
      const result = splitInstallmentAmounts('100.00', 3);
      expect(result).toEqual(['33.34', '33.33', '33.33']);
      const sum = result.reduce((acc, item) => addMoney(acc, item), '0.00');
      expect(sum).toBe('100.00');
    });

    it('distributes remainder cents equitably (+0.01) across first rem installments for 100.00 / 6', () => {
      const result = splitInstallmentAmounts('100.00', 6);
      expect(result).toEqual(['16.67', '16.67', '16.67', '16.67', '16.66', '16.66']);
      const sum = result.reduce((acc, item) => addMoney(acc, item), '0.00');
      expect(sum).toBe('100.00');
    });

    it('rejects amount smaller than 0.01 per installment (e.g. 0.20 across 60 installments)', () => {
      expect(() => splitInstallmentAmounts('0.20', 60)).toThrow(
        'Amount must be at least 0.01 per installment',
      );
      expect(() => splitInstallmentAmounts('0.01', 2)).toThrow(
        'Amount must be at least 0.01 per installment',
      );
    });

    it('rejects out-of-range or non-integer installment counts', () => {
      expect(() => splitInstallmentAmounts('100.00', 0)).toThrow();
      expect(() => splitInstallmentAmounts('100.00', 61)).toThrow();
      expect(() => splitInstallmentAmounts('100.00', 2.5)).toThrow();
    });
  });

  describe('buildCardInstallmentSchedule', () => {
    it('builds a single-installment schedule matching currentCycle when paymentDueDay <= billingCloseDay', () => {
      const schedule = buildCardInstallmentSchedule({
        totalAmount: '450.50',
        installmentsCount: 1,
        occurredOn: '2026-11-10',
        billingCloseDay: 15,
        paymentDueDay: 5,
      });

      expect(schedule).toEqual([
        {
          installmentNumber: 1,
          totalInstallments: 1,
          amount: '450.50',
          billingStart: '2026-10-16',
          billingEnd: '2026-11-15',
          paymentDueDate: '2026-12-05',
        },
      ]);
    });

    it('advances billing cycles across December to January without drift (100.00 in 3 installments)', () => {
      const schedule = buildCardInstallmentSchedule({
        totalAmount: '100.00',
        installmentsCount: 3,
        occurredOn: '2026-11-25',
        billingCloseDay: 20,
        paymentDueDay: 5,
      });

      expect(schedule).toEqual([
        {
          installmentNumber: 1,
          totalInstallments: 3,
          amount: '33.34',
          billingStart: '2026-11-21',
          billingEnd: '2026-12-20',
          paymentDueDate: '2027-01-05',
        },
        {
          installmentNumber: 2,
          totalInstallments: 3,
          amount: '33.33',
          billingStart: '2026-12-21',
          billingEnd: '2027-01-20',
          paymentDueDate: '2027-02-05',
        },
        {
          installmentNumber: 3,
          totalInstallments: 3,
          amount: '33.33',
          billingStart: '2027-01-21',
          billingEnd: '2027-02-20',
          paymentDueDate: '2027-03-05',
        },
      ]);
    });

    it('handles paymentDueDay > billingCloseDay (same month due date) and leap/non-leap February', () => {
      const schedule = buildCardInstallmentSchedule({
        totalAmount: '200.00',
        installmentsCount: 2,
        occurredOn: '2028-01-20',
        billingCloseDay: 15,
        paymentDueDay: 28,
      });

      expect(schedule).toEqual([
        {
          installmentNumber: 1,
          totalInstallments: 2,
          amount: '100.00',
          billingStart: '2028-01-16',
          billingEnd: '2028-02-15',
          paymentDueDate: '2028-02-28',
        },
        {
          installmentNumber: 2,
          totalInstallments: 2,
          amount: '100.00',
          billingStart: '2028-02-16',
          billingEnd: '2028-03-15',
          paymentDueDate: '2028-03-28',
        },
      ]);
    });

    it('rejects invalid Gregorian calendar dates such as 2026-02-31', () => {
      expect(() =>
        buildCardInstallmentSchedule({
          totalAmount: '100.00',
          installmentsCount: 2,
          occurredOn: '2026-02-31',
          billingCloseDay: 15,
          paymentDueDay: 25,
        }),
      ).toThrow('Invalid Gregorian calendar date');
    });
  });
});
