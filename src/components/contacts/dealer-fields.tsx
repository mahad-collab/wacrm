'use client';

import { useAuth } from '@/hooks/use-auth';
import type { DealerDraft } from '@/lib/contacts/dealer-record';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from 'next-intl';

interface DealerFieldsProps {
  draft: DealerDraft;
  onChange: (draft: DealerDraft) => void;
}

/** Dealer record inputs. Credit fields are admin-only (migration 061). */
export function DealerFields({ draft, onChange }: DealerFieldsProps) {
  const t = useTranslations('Contacts.dealer');
  const { canEditSettings } = useAuth();

  const text = (key: Exclude<keyof DealerDraft, 'status'>, credit = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={`dealer-${key}`} className="text-muted-foreground text-xs">
        {t(key)}
      </Label>
      <Input
        id={`dealer-${key}`}
        value={draft[key]}
        inputMode={credit ? 'decimal' : undefined}
        disabled={credit && !canEditSettings}
        onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
        className="bg-muted border-border text-foreground h-8 text-sm"
      />
    </div>
  );

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-xs font-medium text-muted-foreground">
        {t('title')}
      </legend>
      <div className="grid grid-cols-2 gap-3">
        {text('city')}
        {text('depot')}
        {text('creditLimit', true)}
        {text('balance', true)}
        {text('terms')}
        <div className="space-y-1.5">
          <Label htmlFor="dealer-status" className="text-muted-foreground text-xs">
            {t('status')}
          </Label>
          <select
            id="dealer-status"
            value={draft.status}
            disabled={!canEditSettings}
            onChange={(e) =>
              onChange({ ...draft, status: e.target.value as DealerDraft['status'] })
            }
            className="h-8 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary disabled:opacity-50"
          >
            <option value="active">{t('active')}</option>
            <option value="on_hold">{t('onHold')}</option>
          </select>
        </div>
      </div>
      {!canEditSettings && (
        <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>
      )}
    </fieldset>
  );
}
