import type { ChannelFeeProfile, ChannelFeeRule } from './order.types';
import { parseOptionalNumber } from '../utils/money';

const round2 = (value: number) => Math.round(value * 100) / 100;

export function estimateFeeRule(rule: ChannelFeeRule, salePrice: number): number {
  const above = Math.max(0, rule.appliesAboveAmount ?? 0);
  const upTo = rule.appliesUpToAmount ?? salePrice;
  const basis = Math.max(0, Math.min(salePrice, upTo) - above);
  if (basis <= 0 && (rule.percent ?? 0) > 0) return 0;

  let fee = (basis * Math.max(0, rule.percent ?? 0)) / 100 + Math.max(0, rule.fixedAmount ?? 0);
  if (rule.minimumFee != null) fee = Math.max(fee, rule.minimumFee);
  if (rule.maximumFee != null) fee = Math.min(fee, rule.maximumFee);
  return round2(fee);
}

export function estimateFeeRules(rules: ChannelFeeRule[] | null | undefined, salePrice: number): number {
  return round2((rules ?? []).reduce((sum, rule) => sum + estimateFeeRule(rule, salePrice), 0));
}

export type SaleMathInputs = {
  soldPrice: string;
  shippingCharged: string;
  platformFees: string;
  paymentFees: string;
  shippingCost: string;
  suppliesCost: string;
  otherCosts: string;
  salesTax: string;
  taxRemitted: boolean;
  costOfGoods: number;
  feeProfile: ChannelFeeProfile | undefined;
};

export type SaleMathSummary = {
  sold: number;
  shipping: number;
  revenue: number;
  costOfGoods: number;
  totalFees: number;
  marketplaceNet: number;
  trueNet: number;
  taxOwed: number;
  estimatedPlatformFees: number;
  estimatedPaymentFees: number;
  canApplyEstimate: boolean;
};

export function computeSaleMath(inputs: SaleMathInputs): SaleMathSummary {
  const sold = parseOptionalNumber(inputs.soldPrice) ?? 0;
  const shipping = parseOptionalNumber(inputs.shippingCharged) ?? 0;
  const revenue = round2(sold + shipping);
  const totalFees = round2(
    (parseOptionalNumber(inputs.platformFees) ?? 0) +
      (parseOptionalNumber(inputs.paymentFees) ?? 0) +
      (parseOptionalNumber(inputs.shippingCost) ?? 0) +
      (parseOptionalNumber(inputs.suppliesCost) ?? 0) +
      (parseOptionalNumber(inputs.otherCosts) ?? 0),
  );
  const marketplaceNet = round2(revenue - totalFees);
  const trueNet = round2(marketplaceNet - inputs.costOfGoods);
  const taxOwed = inputs.taxRemitted ? 0 : parseOptionalNumber(inputs.salesTax) ?? 0;
  const estimatedPlatformFees = inputs.feeProfile ? estimateFeeRules(inputs.feeProfile.platformRules, revenue) : 0;
  const estimatedPaymentFees = inputs.feeProfile ? estimateFeeRules(inputs.feeProfile.paymentRules, revenue) : 0;

  return {
    sold,
    shipping,
    revenue,
    costOfGoods: inputs.costOfGoods,
    totalFees,
    marketplaceNet,
    trueNet,
    taxOwed,
    estimatedPlatformFees,
    estimatedPaymentFees,
    canApplyEstimate: revenue > 0 && (estimatedPlatformFees > 0 || estimatedPaymentFees > 0),
  };
}
