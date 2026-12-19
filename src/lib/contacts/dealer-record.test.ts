import { describe, expect, it } from 'vitest';
import { dealerColumns, dealerDraft } from './dealer-record';
import { parseContactCsv } from './parse-contact-csv';

describe('dealerColumns', () => {
  const draft = {
    ...dealerDraft(),
    city: ' Lahore ',
    creditLimit: '5,000,000',
    balance: '-250.50',
  };

  it('parses amounts for admins, including a paid-ahead balance', () => {
    expect(dealerColumns(draft, true)).toEqual({
      city: 'Lahore',
      assigned_depot: null,
      payment_terms: null,
      credit_limit: 5000000,
      outstanding_balance: -250.5,
      dealer_status: 'active',
    });
  });

  it('omits credit columns for everyone else', () => {
    expect(dealerColumns(draft, false)).toEqual({
      city: 'Lahore',
      assigned_depot: null,
      payment_terms: null,
    });
  });

  it('refuses a mistyped amount instead of storing none', () => {
    expect(dealerColumns({ ...draft, creditLimit: '5 lakh' }, true)).toBeNull();
    expect(dealerColumns({ ...draft, balance: 'n/a' }, true)).toBeNull();
  });
});

describe('dealer columns in a contact CSV', () => {
  it('reads them when present', () => {
    const { rows } = parseContactCsv(
      'phone,name,city,depot,credit_limit,outstanding_balance,payment_terms,dealer_status\n' +
        '+923001234567,Al-Noor,Lahore,Machike,"5,000,000",1200,15 days,On hold\n' +
        '+923001234568,Madina,Multan,,,,,',
    );
    expect(rows[0].dealer).toEqual({
      city: 'Lahore',
      depot: 'Machike',
      creditLimit: '5,000,000',
      balance: '1200',
      terms: '15 days',
      status: 'on_hold',
    });
    expect(dealerColumns(rows[1].dealer!, true)).toMatchObject({
      city: 'Multan',
      credit_limit: null,
      outstanding_balance: 0,
      dealer_status: 'active',
    });
  });

  it('leaves ordinary contact files alone', () => {
    const { rows } = parseContactCsv('phone,name\n+14155550123,Jane');
    expect(rows[0].dealer).toBeUndefined();
  });
});
