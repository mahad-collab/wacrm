import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEALER_STAGES,
  STAGE_KEYS,
  availableCredit,
  isDealerPipeline,
  needsCreditApproval,
  orderTitle,
  orderValue,
  parseAmount,
  parseOrderMessage,
  ruleCode,
} from './dealer-orders';

const stages = DEALER_STAGES.map((s, position) => ({
  id: s.key,
  position,
  stage_key: s.key,
}));

describe('stages', () => {
  it('keeps the eight stages in step with the migration', () => {
    expect(DEALER_STAGES.map((s) => s.key)).toEqual([...STAGE_KEYS]);
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/061_dealer_order_pipeline.sql'),
      'utf8',
    );
    for (const key of STAGE_KEYS) expect(sql).toContain(`'${key}'`);
  });

  it('gates every stage after the credit check, and none before', () => {
    const blocked = stages
      .filter((s) => needsCreditApproval(stages, s.id, null))
      .map((s) => s.id);
    expect(blocked).toEqual([
      'dispatch_scheduled',
      'dispatched',
      'delivered',
      'invoiced_paid',
    ]);
    expect(needsCreditApproval(stages, 'dispatched', '2026-12-19')).toBe(false);
  });

  it('leaves pipelines without a credit check alone', () => {
    const plain = [{ id: 'a', position: 0 }, { id: 'b', position: 1 }];
    expect(isDealerPipeline(plain)).toBe(false);
    expect(needsCreditApproval(plain, 'b', null)).toBe(false);
  });
});

describe('amounts', () => {
  it('parses separators and rejects junk', () => {
    expect(parseAmount('20,000')).toBe(20000);
    expect(parseAmount('272.55')).toBe(272.55);
    for (const bad of ['', 'abc', '-5', '1.2.3', null]) {
      expect(parseAmount(bad)).toBeNull();
    }
  });

  it('computes value, credit and title', () => {
    expect(orderValue(20000, 272.55)).toBe(5451000);
    expect(orderValue(20000, null)).toBeNull();
    expect(availableCredit({ credit_limit: '500', outstanding_balance: '120' })).toBe(380);
    expect(availableCredit({ credit_limit: null })).toBeNull();
    expect(availableCredit({ credit_limit: 0 })).toBe(0);
    expect(orderTitle('Al-Noor', 'HSD', 20000)).toBe('Al-Noor · HSD · 20,000 L');
    expect(orderTitle('Al-Noor', '', null)).toBe('Al-Noor');
  });
});

describe('parseOrderMessage', () => {
  it.each([
    ['Need HSD 20,000 L @ 272.55 credit', 'HSD', 20000, 272.55, 'credit'],
    ['Salam, 10k petrol chahiye, bank transfer', 'PMG', 10000, null, 'bank_transfer'],
    ['NEWORDER PMG 20000 Machike', 'PMG', 20000, null, null],
    ['diesel 15 k litres rate 280', 'HSD', 15000, 280, null],
    ['HSD 8000 ltr Rs. 272.55 per litre cash', 'HSD', 8000, 272.55, 'cash'],
    ['pmg 5000 liters 265/L', 'PMG', 5000, 265, null],
  ])('%s', (text, product, litres, rate, paymentMode) => {
    expect(parseOrderMessage(text)).toEqual({ product, litres, rate, paymentMode });
  });

  it('leaves ambiguous or unrelated text blank', () => {
    expect(parseOrderMessage('PMG 10000 L and HSD 20000 L')).toMatchObject({
      product: null,
      litres: null,
    });
    expect(parseOrderMessage('call me on 03001234567')).toEqual({
      product: null,
      litres: null,
      rate: null,
      paymentMode: null,
    });
    expect(parseOrderMessage('deliver 20-12-2026 HSD').litres).toBeNull();
  });
});

it('maps database rule errors', () => {
  expect(ruleCode({ message: 'credit_approval_required' })).toBe('credit_approval_required');
  expect(ruleCode({ message: 'network down' })).toBeNull();
  expect(ruleCode(null)).toBeNull();
});
