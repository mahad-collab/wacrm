"use client";

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import {
  PAYMENT_MODES,
  PRODUCTS,
  SOURCES,
  orderValue,
  parseAmount,
  type PaymentMode,
  type DealSource,
} from "@/lib/pipelines/dealer-orders";
import type { Deal } from "@/types";
import { useTranslations } from "next-intl";

/** Raw input text, so a half-typed number is never coerced. */
export interface OrderDraft {
  product: string;
  litres: string;
  rate: string;
  depot: string;
  deliveryDate: string;
  paymentMode: PaymentMode | "";
  source: DealSource | "";
}

export const EMPTY_ORDER: OrderDraft = {
  product: "",
  litres: "",
  rate: "",
  depot: "",
  deliveryDate: "",
  paymentMode: "",
  source: "",
};

export function orderDraftFromDeal(deal: Deal): OrderDraft {
  return {
    product: deal.product ?? "",
    litres: deal.litres != null ? String(deal.litres) : "",
    rate: deal.rate_per_litre != null ? String(deal.rate_per_litre) : "",
    depot: deal.depot ?? "",
    deliveryDate: deal.expected_close_date ?? "",
    paymentMode: deal.payment_mode ?? "",
    source: deal.source ?? "",
  };
}

export function draftValue(draft: OrderDraft): number | null {
  return orderValue(parseAmount(draft.litres), parseAmount(draft.rate));
}

/** False when litres or rate holds text that isn't a positive number. */
export function isOrderDraftValid(draft: OrderDraft): boolean {
  return [draft.litres, draft.rate].every(
    (raw) => !raw.trim() || (parseAmount(raw) ?? 0) > 0,
  );
}

export function orderColumns(draft: OrderDraft) {
  return {
    product: draft.product || null,
    litres: parseAmount(draft.litres),
    rate_per_litre: parseAmount(draft.rate),
    depot: draft.depot.trim() || null,
    expected_close_date: draft.deliveryDate || null,
    payment_mode: draft.paymentMode || null,
    source: draft.source || null,
  };
}

export const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid content-start gap-2">
      <span className="text-sm leading-none font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

interface OrderFieldsProps {
  draft: OrderDraft;
  onChange: (patch: Partial<OrderDraft>) => void;
  rateLocked?: boolean;
  hideSource?: boolean;
}

export function OrderFields({
  draft,
  onChange,
  rateLocked,
  hideSource,
}: OrderFieldsProps) {
  const t = useTranslations("Pipelines.order");
  const inputClass = "border-border bg-muted text-foreground";
  // A product saved before the list was edited must stay selectable.
  const products: string[] =
    draft.product && !(PRODUCTS as readonly string[]).includes(draft.product)
      ? [...PRODUCTS, draft.product]
      : [...PRODUCTS];

  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t("product")}>
        <select
          value={draft.product}
          onChange={(e) => onChange({ product: e.target.value })}
          className={SELECT_CLASS}
        >
          <option value="">{t("choose")}</option>
          {products.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("litres")}>
        <Input
          inputMode="decimal"
          value={draft.litres}
          onChange={(e) => onChange({ litres: e.target.value })}
          placeholder="20,000"
          className={inputClass}
        />
      </Field>
      <Field label={t("rate")}>
        <Input
          inputMode="decimal"
          value={draft.rate}
          onChange={(e) => onChange({ rate: e.target.value })}
          disabled={rateLocked}
          title={rateLocked ? t("rateLockedHint") : undefined}
          placeholder="0.00"
          className={inputClass}
        />
      </Field>
      <Field label={t("depot")}>
        <Input
          value={draft.depot}
          onChange={(e) => onChange({ depot: e.target.value })}
          className={inputClass}
        />
      </Field>
      <Field label={t("deliveryDate")}>
        <Input
          type="date"
          value={draft.deliveryDate}
          onChange={(e) => onChange({ deliveryDate: e.target.value })}
          className={inputClass}
        />
      </Field>
      <Field label={t("paymentMode")}>
        <select
          value={draft.paymentMode}
          onChange={(e) =>
            onChange({ paymentMode: e.target.value as PaymentMode | "" })
          }
          className={SELECT_CLASS}
        >
          <option value="">{t("choose")}</option>
          {PAYMENT_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`paymentModes.${m}`)}
            </option>
          ))}
        </select>
      </Field>
      {!hideSource && (
        <Field label={t("source")}>
          <select
            value={draft.source}
            onChange={(e) => onChange({ source: e.target.value as DealSource | "" })}
            className={SELECT_CLASS}
          >
            <option value="">{t("choose")}</option>
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`sources.${s}`)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {rateLocked && (
        <p className="col-span-2 text-xs text-muted-foreground">
          {t("rateLockedHint")}
        </p>
      )}
    </div>
  );
}
