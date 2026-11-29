import { calculateCardBillingCycle, calculateCardBillingCycleAtInstant } from './card-cycle.util';

describe('card-cycle.util', () => {
  describe('calculateCardBillingCycle', () => {
    it('computes paymentDueDate in the same month when paymentDueDay > billingCloseDay', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2026-05-10',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });

      expect(result.referenceDateLima).toBe('2026-05-10');
      expect(result.currentCycle).toEqual({
        billingStart: '2026-04-16',
        billingEnd: '2026-05-15',
        paymentDueDate: '2026-05-25',
      });
      expect(result.nextCycle).toEqual({
        billingStart: '2026-05-16',
        billingEnd: '2026-06-15',
        paymentDueDate: '2026-06-25',
      });
      expect(result.nextPaymentDueDate).toBe('2026-05-25');
    });

    it('computes paymentDueDate in the next month when paymentDueDay < billingCloseDay', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2026-05-10',
        billingCloseDay: 20,
        paymentDueDay: 5,
      });

      expect(result.currentCycle).toEqual({
        billingStart: '2026-04-21',
        billingEnd: '2026-05-20',
        paymentDueDate: '2026-06-05',
      });
      expect(result.nextCycle).toEqual({
        billingStart: '2026-05-21',
        billingEnd: '2026-06-20',
        paymentDueDate: '2026-07-05',
      });
      expect(result.nextPaymentDueDate).toBe('2026-06-05');
    });

    it('computes paymentDueDate in the next month when paymentDueDay === billingCloseDay', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2026-05-15',
        billingCloseDay: 15,
        paymentDueDay: 15,
      });

      expect(result.currentCycle).toEqual({
        billingStart: '2026-04-16',
        billingEnd: '2026-05-15',
        paymentDueDate: '2026-06-15',
      });
      expect(result.nextPaymentDueDate).toBe('2026-05-15');
    });

    it('handles December to January year boundary for close and payment due', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2026-12-26',
        billingCloseDay: 25,
        paymentDueDay: 10,
      });

      // Reference is after Dec 25 -> current cycle closes in Jan 2027
      expect(result.currentCycle).toEqual({
        billingStart: '2026-12-26',
        billingEnd: '2027-01-25',
        paymentDueDate: '2027-02-10',
      });

      // Reference before Dec 25 -> current cycle closes Dec 2026, due Jan 2027
      const beforeClose = calculateCardBillingCycle({
        referenceDateLima: '2026-12-20',
        billingCloseDay: 25,
        paymentDueDay: 10,
      });
      expect(beforeClose.currentCycle).toEqual({
        billingStart: '2026-11-26',
        billingEnd: '2026-12-25',
        paymentDueDate: '2027-01-10',
      });
      expect(beforeClose.nextPaymentDueDate).toBe('2027-01-10');
    });

    it('handles non-leap February (2026-02-28 -> billingStart 2026-03-01)', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2026-03-10',
        billingCloseDay: 28,
        paymentDueDay: 15,
      });

      expect(result.currentCycle).toEqual({
        billingStart: '2026-03-01',
        billingEnd: '2026-03-28',
        paymentDueDate: '2026-04-15',
      });
    });

    it('handles leap February (2024-02-28 -> billingStart 2024-02-29, ref 2024-02-29)', () => {
      const result = calculateCardBillingCycle({
        referenceDateLima: '2024-02-29',
        billingCloseDay: 28,
        paymentDueDay: 15,
      });

      // 2024-02-29 is after 2024-02-28 close, so it belongs to the March cycle
      expect(result.currentCycle).toEqual({
        billingStart: '2024-02-29',
        billingEnd: '2024-03-28',
        paymentDueDate: '2024-04-15',
      });
    });

    it('handles exact close day, day after close, and exact payment due day', () => {
      // Exact close day
      const onClose = calculateCardBillingCycle({
        referenceDateLima: '2026-05-15',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });
      expect(onClose.currentCycle.billingEnd).toBe('2026-05-15');
      expect(onClose.nextPaymentDueDate).toBe('2026-05-25');

      // Day after close
      const afterClose = calculateCardBillingCycle({
        referenceDateLima: '2026-05-16',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });
      expect(afterClose.currentCycle.billingStart).toBe('2026-05-16');
      expect(afterClose.currentCycle.billingEnd).toBe('2026-06-15');
      expect(afterClose.nextPaymentDueDate).toBe('2026-05-25');

      // Exact payment due day
      const onDue = calculateCardBillingCycle({
        referenceDateLima: '2026-05-25',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });
      expect(onDue.nextPaymentDueDate).toBe('2026-05-25');
    });

    it('returns previousCycle.paymentDueDate when between previous close and its due date, and transitions after due date', () => {
      // close=15, due=5, ref=2026-11-02 -> previousCycle (Oct 15 close, Nov 5 due)
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-11-02',
          billingCloseDay: 15,
          paymentDueDay: 5,
        }).nextPaymentDueDate,
      ).toBe('2026-11-05');

      // close=15, due=5, ref=2026-11-05 (exact due date) -> '2026-11-05'
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-11-05',
          billingCloseDay: 15,
          paymentDueDay: 5,
        }).nextPaymentDueDate,
      ).toBe('2026-11-05');

      // close=15, due=5, ref=2026-11-06 (day after due date) -> '2026-12-05'
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-11-06',
          billingCloseDay: 15,
          paymentDueDay: 5,
        }).nextPaymentDueDate,
      ).toBe('2026-12-05');

      // close=15, due=5, ref=2026-11-16 (day after close) -> '2026-12-05'
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-11-16',
          billingCloseDay: 15,
          paymentDueDay: 5,
        }).nextPaymentDueDate,
      ).toBe('2026-12-05');

      // close=5, due=20, ref=2026-11-10 (same month, between close and due) -> '2026-11-20'
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-11-10',
          billingCloseDay: 5,
          paymentDueDay: 20,
        }).nextPaymentDueDate,
      ).toBe('2026-11-20');

      // Year boundary: close=20, due=5, ref=2026-12-28 -> '2027-01-05'
      expect(
        calculateCardBillingCycle({
          referenceDateLima: '2026-12-28',
          billingCloseDay: 20,
          paymentDueDay: 5,
        }).nextPaymentDueDate,
      ).toBe('2027-01-05');
    });

    it('rejects invalid dates and out-of-range cycle days', () => {
      expect(() =>
        calculateCardBillingCycle({
          referenceDateLima: '2026-02-31',
          billingCloseDay: 15,
          paymentDueDay: 25,
        }),
      ).toThrow();

      expect(() =>
        calculateCardBillingCycle({
          referenceDateLima: '2026-05-10',
          billingCloseDay: 0,
          paymentDueDay: 25,
        }),
      ).toThrow();

      expect(() =>
        calculateCardBillingCycle({
          referenceDateLima: '2026-05-10',
          billingCloseDay: 29,
          paymentDueDay: 25,
        }),
      ).toThrow();

      expect(() =>
        calculateCardBillingCycle({
          referenceDateLima: '2026-05-10',
          billingCloseDay: 15.5,
          paymentDueDay: 25,
        }),
      ).toThrow();

      expect(() =>
        calculateCardBillingCycle({
          referenceDateLima: '2026-05-10',
          billingCloseDay: 15,
          paymentDueDay: Number.NaN,
        }),
      ).toThrow();
    });
  });

  describe('calculateCardBillingCycleAtInstant', () => {
    it('uses America/Lima date between 19:00 and 23:59 Lima (UTC next day)', () => {
      // 2026-05-16T03:30:00.000Z === 2026-05-15 22:30:00 America/Lima (UTC-5)
      const instant = new Date('2026-05-16T03:30:00.000Z');
      const result = calculateCardBillingCycleAtInstant({
        now: instant,
        billingCloseDay: 15,
        paymentDueDay: 25,
      });

      expect(result.referenceDateLima).toBe('2026-05-15');
      expect(result.currentCycle.billingEnd).toBe('2026-05-15');
      expect(result.nextPaymentDueDate).toBe('2026-05-25');
    });
  });
});
