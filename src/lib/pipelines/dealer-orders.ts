/**
 * Dealer-order pipeline: the stage list, option lists and pure helpers
 * shared by the board, the deal form and the WhatsApp order form.
 *
 * The rules themselves (credit gate, rate lock, hold) are enforced by
 * the triggers in migration 061. What's here mirrors them only so the UI
 * can explain a block before, or after, the database refuses it.
 */

export const STAGE_KEYS = [
  'inquiry',
  'quoted',
  'order_confirmed',
  'credit_check',
  'dispatch_scheduled',
  'dispatched',
  'delivered',
  'invoiced_paid',
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

/** Colour and forecast weight per stage, in board order. */
export const DEALER_STAGES: ReadonlyArray<{
  key: StageKey;
  color: string;
  weight: number;
}> = [
  { key: 'inquiry', color: '#3b82f6', weight: 0.1 },
  { key: 'quoted', color: '#eab308', weight: 0.25 },
  { key: 'order_confirmed', color: '#f97316', weight: 0.6 },
  { key: 'credit_check', color: '#ef4444', weight: 0.75 },
  { key: 'dispatch_scheduled', color: '#8b5cf6', weight: 0.9 },
  { key: 'dispatched', color: '#06b6d4', weight: 0.95 },
  { key: 'delivered', color: '#14b8a6', weight: 0.98 },
  { key: 'invoiced_paid', color: '#22c55e', weight: 1 },
];

/** Stored verbatim in `deals.product`. Edit to match the real list. */
export const PRODUCTS = ['PMG', 'HSD', 'SKO', 'LDO', 'Lubricants'] as const;
export const PAYMENT_MODES = ['cash', 'bank_transfer', 'cheque', 'credit'] as const;
export const SOURCES = ['whatsapp', 'phone', 'visit'] as const;
export const LOST_REASONS = [
  'rate_too_high',
  'credit_hold',
  'bought_elsewhere',
  'short_supply',
  'dealer_cancelled',
  'other',
] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type DealSource = (typeof SOURCES)[number];
export type LostReason = (typeof LOST_REASONS)[number];

interface StageLike {
  id: string;
  position: number;
  stage_key?: string | null;
}

export function stageWeight(key: string | null | undefined): number | null {
  return DEALER_STAGES.find((s) => s.key === key)?.weight ?? null;
}

/** True when the pipeline has a credit check, i.e. the rules apply. */
export function isDealerPipeline(stages: readonly StageLike[]): boolean {
  return stages.some((s) => s.stage_key === 'credit_check');
}

/** Whether moving an order to `stageId` would pass the credit check. */
export function needsCreditApproval(
  stages: readonly StageLike[],
  stageId: string,
  approvedAt: string | null | undefined,
): boolean {
  const gate = stages.find((s) => s.stage_key === 'credit_check');
  const target = stages.find((s) => s.id === stageId);
  if (!gate || !target || approvedAt) return false;
  return target.position > gate.position;
}

/** Parse a typed amount: accepts thousands separators, rejects junk. */
export function parseAmount(raw: string | null | undefined): number | null {
  const cleaned = (raw ?? '').replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** litres × rate, to two decimals; null until both are known. */
export function orderValue(
  litres: number | null,
  rate: number | null,
): number | null {
  if (!litres || !rate) return null;
  return Math.round((litres * rate + Number.EPSILON) * 100) / 100;
}

/** Credit left for a dealer, or null when no limit is on file. */
export function availableCredit(dealer: {
  credit_limit?: number | string | null;
  outstanding_balance?: number | string | null;
}): number | null {
  if (dealer.credit_limit === null || dealer.credit_limit === undefined) return null;
  return Number(dealer.credit_limit) - Number(dealer.outstanding_balance ?? 0);
}

/** Card title when nobody types one, e.g. "Al-Noor · HSD · 20,000 L". */
export function orderTitle(
  dealer: string,
  product: string,
  litres: number | null,
): string {
  return [dealer, product, litres ? `${litres.toLocaleString('en-US')} L` : '']
    .filter(Boolean)
    .join(' · ');
}

const RULE_CODES = [
  'credit_approval_required',
  'credit_approver_only',
  'credit_needs_value',
  'credit_note_required',
  'dealer_on_hold',
  'rate_locked',
  'lost_reason_required',
  'dealer_credit_admin_only',
] as const;

export type RuleCode = (typeof RULE_CODES)[number];

/** Which migration-061 rule a Supabase error came from, if any. */
export function ruleCode(
  error: { message?: string } | null | undefined,
): RuleCode | null {
  return RULE_CODES.find((code) => error?.message?.includes(code)) ?? null;
}

export interface ParsedOrder {
  product: string | null;
  litres: number | null;
  rate: number | null;
  paymentMode: PaymentMode | null;
}

const PRODUCT_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\b(pmg|petrol|super|mogas)\b/i, 'PMG'],
  [/\b(hsd|diesel)\b/i, 'HSD'],
  [/\b(sko|kerosene)\b/i, 'SKO'],
  [/\bldo\b/i, 'LDO'],
  [/\b(lubricants?|lubes?|engine oil)\b/i, 'Lubricants'],
];

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;

/**
 * Best-effort read of a dealer's message, used only to pre-fill the
 * form — staff confirm every field. Anything ambiguous (two products,
 * two quantities) is left blank rather than guessed.
 */
export function parseOrderMessage(text: string): ParsedOrder {
  const products = PRODUCT_WORDS.filter(([re]) => re.test(text)).map(([, p]) => p);

  const rateMatch =
    text.match(new RegExp(String.raw`(?:@|\brate\b\s*(?:is|:|=)?\s*(?:rs\.?|pkr)?|\b(?:rs\.?|pkr))\s*${NUM}`, 'i')) ??
    text.match(new RegExp(String.raw`${NUM}\s*(?:/|per\s+)\s*(?:l|ltr|lit(?:er|re))\b`, 'i'));
  const rate = rateMatch ? parseAmount(rateMatch[1]) : null;
  // Drop the rate so "@ 272.5 per litre" isn't also read as a quantity.
  const rest = rateMatch ? text.replace(rateMatch[0], ' ') : text;

  const quantities = new Set<number>();
  const unit = new RegExp(
    String.raw`(?<![\d.,])${NUM}\s*(k)?\s*(?:l|ltrs?|lit(?:er|re)s?)\b|(?<![\d.,])${NUM}\s*k\b`,
    'gi',
  );
  for (const m of rest.matchAll(unit)) {
    const n = parseAmount(m[1] ?? m[3]);
    if (n) quantities.add(m[2] || m[3] ? n * 1000 : n);
  }
  if (quantities.size === 0) {
    // No unit: accept a lone tanker-sized number ("HSD 20000").
    for (const m of rest.matchAll(/(?<![\d.,+/-])(\d{1,3}(?:,\d{3})+|\d{4,5})(?![\d.,/-])/g)) {
      const n = parseAmount(m[1]);
      if (n && n >= 1000) quantities.add(n);
    }
  }

  let paymentMode: PaymentMode | null = null;
  if (/\b(bank|transfer|online|ibft)\b/i.test(text)) paymentMode = 'bank_transfer';
  else if (/\b(cheque|check)\b/i.test(text)) paymentMode = 'cheque';
  else if (/\b(credit|udhaar|udhar)\b/i.test(text)) paymentMode = 'credit';
  else if (/\bcash\b/i.test(text)) paymentMode = 'cash';

  return {
    product: products.length === 1 ? products[0] : null,
    litres: quantities.size === 1 ? [...quantities][0] : null,
    rate,
    paymentMode,
  };
}
