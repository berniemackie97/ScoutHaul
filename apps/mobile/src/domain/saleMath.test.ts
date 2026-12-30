import { computeSaleMath, estimateFeeRule } from './saleMath';
import type { ChannelFeeProfile } from './order.types';

describe('saleMath', () => {
  it('applies percentage, fixed fee, and min/max caps accurately', () => {
    expect(
      estimateFeeRule({ name: 'FVF', percent: 13.25, fixedAmount: 0.3, minimumFee: null, maximumFee: null }, 100),
    ).toBe(13.55);

    expect(
      estimateFeeRule({ name: 'Posh', percent: 20, fixedAmount: 0, minimumFee: 2.95, maximumFee: null }, 10),
    ).toBe(2.95);

    expect(
      estimateFeeRule({ name: 'Cap', percent: 10, fixedAmount: 0, minimumFee: null, maximumFee: 50 }, 1000),
    ).toBe(50);
  });

  it('computes net profit, fees, tax owed, and fee estimates', () => {
    const profile: ChannelFeeProfile = {
      id: 'ebay-std',
      label: 'eBay Standard',
      description: 'Standard eBay fees',
      isDefault: true,
      platformRules: [{ name: 'FVF', percent: 13.25, fixedAmount: 0.3 }],
      paymentRules: [{ name: 'Payment', percent: 0, fixedAmount: 0 }],
    };

    const result = computeSaleMath({
      soldPrice: '100',
      shippingCharged: '10',
      platformFees: '14.88',
      paymentFees: '0',
      shippingCost: '8.50',
      suppliesCost: '1.50',
      otherCosts: '',
      salesTax: '7.00',
      taxRemitted: false,
      costOfGoods: 35,
      feeProfile: profile,
    });

    expect(result.revenue).toBe(110);
    expect(result.totalFees).toBe(24.88);
    expect(result.marketplaceNet).toBe(85.12);
    expect(result.trueNet).toBe(50.12);
    expect(result.taxOwed).toBe(7);
    expect(result.estimatedPlatformFees).toBe(14.88);
    expect(result.canApplyEstimate).toBe(true);
  });
});
