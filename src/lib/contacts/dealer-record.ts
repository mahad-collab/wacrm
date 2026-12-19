import { parseAmount } from '@/lib/pipelines/dealer-orders';
import type { Contact } from '@/types';

/** Dealer columns on a contact, as raw form text. */
export interface DealerDraft {
  city: string;
  depot: string;
  creditLimit: string;
  balance: string;
  terms: string;
  status: 'active' | 'on_hold';
}

export function dealerDraft(contact?: Contact | null): DealerDraft {
  return {
    city: contact?.city ?? '',
    depot: contact?.assigned_depot ?? '',
    creditLimit: contact?.credit_limit != null ? String(contact.credit_limit) : '',
    balance: String(contact?.outstanding_balance ?? 0),
    terms: contact?.payment_terms ?? '',
    status: contact?.dealer_status ?? 'active',
  };
}

/** Balances can be negative: the dealer has paid ahead. */
function parseBalance(raw: string): number | null {
  const s = raw.trim();
  if (!s) return 0;
  const n = parseAmount(s.replace(/^-/, ''));
  return n === null ? null : s.startsWith('-') ? -n : n;
}

/**
 * Column values to write, or null when an amount isn't a number. Credit
 * columns are left out for non-admins, whom the database would refuse.
 */
export function dealerColumns(draft: DealerDraft, canSetCredit: boolean) {
  const base = {
    city: draft.city.trim() || null,
    assigned_depot: draft.depot.trim() || null,
    payment_terms: draft.terms.trim() || null,
  };
  if (!canSetCredit) return base;
  const limit = parseAmount(draft.creditLimit);
  const balance = parseBalance(draft.balance);
  if ((draft.creditLimit.trim() && limit === null) || balance === null) return null;
  return {
    ...base,
    credit_limit: limit,
    outstanding_balance: balance,
    dealer_status: draft.status,
  };
}
