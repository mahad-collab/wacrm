"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { availableCredit, ruleCode } from "@/lib/pipelines/dealer-orders";
import type { Deal } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";

interface CreditCheckProps {
  deal: Deal;
  /** The form has edits the approval wouldn't cover yet. */
  hasUnsavedOrder: boolean;
  onApproved: () => void;
}

/** Order value against the dealer's credit, and the approval itself. */
export function CreditCheck({ deal, hasUnsavedOrder, onApproved }: CreditCheckProps) {
  const t = useTranslations("Pipelines.credit");
  const tRules = useTranslations("Pipelines.rules");
  const locale = useLocale();
  const supabase = createClient();
  const { canEditSettings } = useAuth();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const dealer = deal.contact;
  const available = dealer ? availableCredit(dealer) : null;
  const money = (n: number) => formatCurrency(n, deal.currency);
  const onCredit = (deal.payment_mode ?? "credit") === "credit";
  const overLimit =
    onCredit && (available === null || Number(deal.value) > available);
  const noValue = !(Number(deal.value) > 0);

  async function approve() {
    setBusy(true);
    const { error } = await supabase
      .from("deals")
      // The database stamps the real time and approver.
      .update({
        credit_approved_at: new Date().toISOString(),
        credit_note: note.trim() || null,
      })
      .eq("id", deal.id);
    setBusy(false);
    if (error) {
      const code = ruleCode(error);
      toast.error(code ? tRules(code) : t("toastFailed"));
      return;
    }
    toast.success(t("toastApproved"));
    onApproved();
  }

  if (deal.credit_approved_at) {
    return (
      <div className="rounded-lg border border-primary/40 bg-primary/10 p-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-primary">
          <ShieldCheck className="h-4 w-4" />
          {t("approvedOn", {
            date: new Date(deal.credit_approved_at).toLocaleString(locale),
          })}
        </p>
        {deal.credit_note && (
          <p className="mt-1 text-xs text-muted-foreground">{deal.credit_note}</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/50 p-3">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t("title")}
      </p>
      <dl className="grid grid-cols-2 gap-y-1 text-sm text-foreground">
        <dt className="text-muted-foreground">{t("limit")}</dt>
        <dd className="text-right">
          {dealer?.credit_limit != null ? money(Number(dealer.credit_limit)) : t("notSet")}
        </dd>
        <dt className="text-muted-foreground">{t("outstanding")}</dt>
        <dd className="text-right">{money(Number(dealer?.outstanding_balance ?? 0))}</dd>
        <dt className="text-muted-foreground">{t("available")}</dt>
        <dd className="text-right font-medium">
          {available !== null ? money(available) : t("notSet")}
        </dd>
        <dt className="text-muted-foreground">{t("orderValue")}</dt>
        <dd className="text-right font-medium">{money(Number(deal.value))}</dd>
      </dl>
      {overLimit && (
        <p className="flex items-start gap-2 text-xs text-foreground">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0 text-red-500" />
          {available === null ? t("noLimitWarning") : t("overLimitWarning")}
        </p>
      )}
      {canEditSettings ? (
        <>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={overLimit ? t("noteRequired") : t("noteOptional")}
            aria-label={t("note")}
            className="border-border bg-muted text-foreground"
          />
          {(hasUnsavedOrder || noValue) && (
            <p className="text-xs text-muted-foreground">
              {noValue ? tRules("credit_needs_value") : t("saveFirst")}
            </p>
          )}
          <Button
            type="button"
            onClick={approve}
            disabled={
              busy || hasUnsavedOrder || noValue || !dealer || (overLimit && !note.trim())
            }
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("approve")}
          </Button>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{tRules("credit_approver_only")}</p>
      )}
    </div>
  );
}
