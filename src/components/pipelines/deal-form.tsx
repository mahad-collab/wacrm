"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { CURRENCIES } from "@/lib/currency";
import {
  LOST_REASONS,
  isDealerPipeline,
  orderTitle,
  parseAmount,
  ruleCode,
  type LostReason,
} from "@/lib/pipelines/dealer-orders";
import { CreditCheck } from "./credit-check";
import { DealerPicker } from "./dealer-picker";
import {
  EMPTY_ORDER,
  Field,
  OrderFields,
  SELECT_CLASS,
  draftValue,
  isOrderDraftValid,
  orderColumns,
  orderDraftFromDeal,
  type OrderDraft,
} from "./order-fields";
import type {
  Contact,
  Conversation,
  Deal,
  DealStatus,
  PipelineStage,
  Profile,
} from "@/types";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Check,
  X,
  Trash2,
  MessageSquare,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";

interface DealFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal?: Deal | null;
  pipelineId: string;
  stages: PipelineStage[];
  defaultStageId?: string;
  onSaved: () => void;
}

interface DeliveryDraft {
  vehicle: string;
  driver: string;
  challan: string;
  loaded: string;
  delivered: string;
}

interface StageChange {
  id: string;
  to_stage_name: string;
  changed_at: string;
}

function deliveryFromDeal(deal?: Deal | null): DeliveryDraft {
  return {
    vehicle: deal?.vehicle_number ?? "",
    driver: deal?.driver_name ?? "",
    challan: deal?.challan_number ?? "",
    loaded: deal?.litres_loaded != null ? String(deal.litres_loaded) : "",
    delivered: deal?.litres_delivered != null ? String(deal.litres_delivered) : "",
  };
}

export function DealForm({
  open,
  onOpenChange,
  deal,
  pipelineId,
  stages,
  defaultStageId,
  onSaved,
}: DealFormProps) {
  const t = useTranslations("Pipelines.form");
  const tOrder = useTranslations("Pipelines.order");
  const tRules = useTranslations("Pipelines.rules");
  const locale = useLocale();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [contact, setContact] = useState<Contact | null>(null);
  const contactId = contact?.id ?? "";
  const [order, setOrder] = useState<OrderDraft>(EMPTY_ORDER);
  const [delivery, setDelivery] = useState<DeliveryDraft>(deliveryFromDeal);
  const [lostReason, setLostReason] = useState<LostReason | "">("");
  const [history, setHistory] = useState<StageChange[]>([]);
  const [stageId, setStageId] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [notes, setNotes] = useState("");

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [linkedConversation, setLinkedConversation] =
    useState<Conversation | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusAction, setStatusAction] = useState<DealStatus | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the form fields every time the sheet opens or its input
  // props change. This is a legitimate prop-driven sync; the rule is
  // over-cautious here, hence the block-level disable.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setContact(deal?.contact ?? null);
    setOrder(deal ? orderDraftFromDeal(deal) : EMPTY_ORDER);
    setDelivery(deliveryFromDeal(deal));
    setLostReason(deal?.lost_reason ?? "");
    setHistory([]);
    if (deal) {
      setTitle(deal.title);
      setValue(String(deal.value ?? ""));
      setCurrency(deal.currency || defaultCurrency);
      setStageId(deal.stage_id);
      setAssignedTo(deal.assigned_to ?? "");
      setNotes(deal.notes ?? "");
    } else {
      setTitle("");
      setValue("");
      setCurrency(defaultCurrency);
      setStageId(defaultStageId || stages[0]?.id || "");
      setAssignedTo("");
      setNotes("");
    }
  }, [open, deal, defaultStageId, stages, defaultCurrency]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Load supporting data once the sheet is open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const p = await supabase.from("profiles").select("*").order("full_name");
      if (cancelled) return;
      setProfiles((p.data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  const dealId = deal?.id;
  useEffect(() => {
    if (!open || !dealId) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("deal_stage_history")
        .select("id, to_stage_name, changed_at")
        .eq("deal_id", dealId)
        .order("changed_at");
      if (!cancelled) setHistory((data ?? []) as StageChange[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, dealId, supabase]);

  const dealerRules = isDealerPipeline(stages);
  const computedValue = draftValue(order);
  const position = (id: string | undefined) =>
    stages.find((s) => s.id === id)?.position ?? -1;
  const keyPosition = (key: string) =>
    stages.find((s) => s.stage_key === key)?.position ?? Infinity;
  const rateLocked =
    !!deal &&
    dealerRules &&
    deal.rate_per_litre != null &&
    position(deal.stage_id) >= keyPosition("order_confirmed") &&
    position(stageId) >= keyPosition("order_confirmed");
  const showDelivery =
    dealerRules &&
    (position(stageId) >= keyPosition("dispatch_scheduled") ||
      Object.values(deliveryFromDeal(deal)).some(Boolean));
  const showCredit =
    !!deal && dealerRules && deal.status !== "lost" &&
    (!!deal.credit_approved_at ||
      deal.stage_id === stages.find((s) => s.stage_key === "credit_check")?.id);
  const quantitiesValid = [delivery.loaded, delivery.delivered].every(
    (raw) => !raw.trim() || parseAmount(raw) !== null,
  );
  const amountsValid = isOrderDraftValid(order) && quantitiesValid;
  const loaded = parseAmount(delivery.loaded);
  const delivered = parseAmount(delivery.delivered);
  const variance = loaded !== null && delivered !== null ? delivered - loaded : null;

  function showError(error: { message?: string }, fallback: string) {
    const code = ruleCode(error);
    toast.error(code ? tRules(code) : fallback);
  }

  // Fetch linked conversation for the selected contact (newest open one).
  // Clearing on no-selection is sync with prop state; the populated
  // case runs setLinkedConversation inside the async fetch callback.
  useEffect(() => {
    if (!open || !contactId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLinkedConversation(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("conversations")
        .select("*")
        .eq("contact_id", contactId)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setLinkedConversation((data as Conversation | null) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contactId, supabase]);

  async function handleSave() {
    if (!contact || !stageId) {
      toast.error(t("toastRequired"));
      return;
    }
    if (!amountsValid) {
      toast.error(t("invalidAmounts"));
      return;
    }
    setSaving(true);

    const payload = {
      ...orderColumns(order),
      title:
        title.trim() ||
        orderTitle(contact.name || contact.phone, order.product, parseAmount(order.litres)),
      value: computedValue ?? (parseFloat(value) || 0),
      currency,
      contact_id: contactId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      assigned_to: assignedTo || null,
      notes: notes.trim() || null,
      vehicle_number: delivery.vehicle.trim() || null,
      driver_name: delivery.driver.trim() || null,
      challan_number: delivery.challan.trim() || null,
      litres_loaded: loaded,
      litres_delivered: delivered,
    };

    if (deal) {
      const { error } = await supabase
        .from("deals")
        .update(payload)
        .eq("id", deal.id);
      if (error) {
        showError(error, t("toastFailedSave"));
        setSaving(false);
        return;
      }
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        toast.error(t("toastNotSignedIn"));
        setSaving(false);
        return;
      }
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      const { error } = await supabase
        .from("deals")
        .insert({ ...payload, user_id: user.id, account_id: accountId, status: "open" });
      if (error) {
        showError(error, t("toastFailedCreate"));
        setSaving(false);
        return;
      }
    }

    setSaving(false);
    toast.success(deal ? t("toastUpdated") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleStatusChange(status: DealStatus) {
    if (!deal) return;
    setStatusAction(status);
    const { error } = await supabase
      .from("deals")
      .update(
        status === "lost"
          ? { status, lost_reason: lostReason || null }
          : { status },
      )
      .eq("id", deal.id);
    setStatusAction(null);
    if (error) {
      showError(error, t("toastFailedStatus"));
      return;
    }
    toast.success(
      status === "won" ? t("toastMarkedWon") : status === "lost" ? t("toastMarkedLost") : t("toastReopened"),
    );
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!deal) return;
    setDeleting(true);
    const { error } = await supabase.from("deals").delete().eq("id", deal.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDelete"));
      return;
    }
    toast.success(t("toastDeleted"));
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="bg-popover border-border text-popover-foreground sm:max-w-lg w-full p-0"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-b border-border/50 p-4">
            <SheetTitle className="text-popover-foreground">
              {deal ? t("editDeal") : t("newDeal")}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t("title")}</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("titlePlaceholder")}
                className="border-border bg-muted text-foreground"
              />
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t("contact")}</Label>
              {open && <DealerPicker value={contact} onChange={setContact} />}
              {contact?.dealer_status === "on_hold" && (
                <p className="text-xs text-red-500">{tRules("dealer_on_hold")}</p>
              )}

              {linkedConversation && (
                <Link
                  href="/inbox"
                  className="mt-1 inline-flex items-center gap-1.5 self-start rounded-md bg-primary/10 px-2 py-1 text-xs text-primary hover:bg-primary/20"
                >
                  <MessageSquare className="h-3 w-3" />
                  {t("linkToConversation")}
                </Link>
              )}
            </div>

            {deal?.source_message && (
              <blockquote className="rounded-lg border-l-2 border-primary bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
                {deal.source_message}
              </blockquote>
            )}

            <OrderFields
              draft={order}
              onChange={(patch) => setOrder((prev) => ({ ...prev, ...patch }))}
              rateLocked={rateLocked}
            />
            {!amountsValid && (
              <p className="text-xs text-red-500">{t("invalidAmounts")}</p>
            )}

            <div className="grid grid-cols-[1fr_110px] gap-3">
              <div className="grid gap-2">
                <Label className="text-muted-foreground">{t("value")}</Label>
                <div className="relative">
                  <Input
                    type="number"
                    value={computedValue ?? value}
                    readOnly={computedValue !== null}
                    title={computedValue !== null ? t("valueComputed") : undefined}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="0"
                    className="border-border bg-muted text-foreground read-only:opacity-70"
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">{t("currency")}</Label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t("stage")}</Label>
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {showCredit && deal && (
              <CreditCheck
                deal={deal}
                hasUnsavedOrder={
                  (computedValue ?? (parseFloat(value) || 0)) !== Number(deal.value) ||
                  (order.paymentMode || null) !== (deal.payment_mode ?? null) ||
                  contactId !== (deal.contact_id ?? "")
                }
                onApproved={() => {
                  onOpenChange(false);
                  onSaved();
                }}
              />
            )}

            {showDelivery && (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3">
                {(
                  [
                    ["vehicle", "text"],
                    ["driver", "text"],
                    ["challan", "text"],
                    ["loaded", "decimal"],
                    ["delivered", "decimal"],
                  ] as const
                ).map(([key, mode]) => (
                  <Field key={key} label={tOrder(key)}>
                    <Input
                      value={delivery[key]}
                      inputMode={mode}
                      onChange={(e) =>
                        setDelivery((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      className="border-border bg-muted text-foreground"
                    />
                  </Field>
                ))}
                <Field label={tOrder("variance")}>
                  <span className="flex h-8 items-center text-sm font-medium text-foreground">
                    {variance !== null ? variance.toLocaleString(locale) : "—"}
                  </span>
                </Field>
              </div>
            )}

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t("assignedTo")}</Label>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
              >
                <option value="">{t("unassigned")}</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name || p.email}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t("notes")}</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("notesPlaceholder")}
                className="min-h-[100px] border-border bg-muted text-foreground"
              />
            </div>

            {deal && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/50 p-3">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t("status")}
                </p>
                <select
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value as LostReason | "")}
                  disabled={deal.status === "lost"}
                  aria-label={tOrder("lostReason")}
                  className={SELECT_CLASS}
                >
                  <option value="">{tOrder("lostReasonPlaceholder")}</option>
                  {LOST_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {tOrder(`lostReasons.${reason}`)}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    onClick={() => handleStatusChange("won")}
                    disabled={!!statusAction || deal.status === "won"}
                    className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {statusAction === "won" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <Check className="mr-1 h-4 w-4" />
                        {t("markAsWon")}
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleStatusChange("lost")}
                    disabled={
                      !!statusAction ||
                      deal.status === "lost" ||
                      (dealerRules && !lostReason)
                    }
                    className="flex-1 bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {statusAction === "lost" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <X className="mr-1 h-4 w-4" />
                        {t("markAsLost")}
                      </>
                    )}
                  </Button>
                </div>
                {deal.status && deal.status !== "open" && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleStatusChange("open")}
                    disabled={!!statusAction}
                    className="w-full text-muted-foreground hover:text-foreground"
                  >
                    {t("reopenDeal")}
                  </Button>
                )}
              </div>
            )}

            {history.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {tOrder("history")}
                </p>
                <ul className="space-y-1 text-xs">
                  {history.map((h) => (
                    <li key={h.id} className="flex justify-between gap-3">
                      <span className="text-foreground">{h.to_stage_name}</span>
                      <time dateTime={h.changed_at} className="text-muted-foreground">
                        {new Date(h.changed_at).toLocaleString(locale)}
                      </time>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="border-t border-border/50 bg-popover/80 p-4">
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="flex-1 border-border bg-transparent text-muted-foreground hover:bg-muted"
              >
                {t("cancel")}
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving || !contactId || !stageId || !amountsValid}
                className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {saving ? t("saving") : deal ? t("saveChanges") : t("createDeal")}
              </Button>
            </div>

            {deal &&
              (confirmDelete ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                  <span className="text-red-300">{t("deletePrompt")}</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="rounded px-2 py-1 text-muted-foreground hover:bg-muted"
                    >
                      {t("cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deleting ? t("deleting") : t("confirm")}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="mt-3 flex w-full items-center justify-center gap-1 text-xs text-red-400 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                  {t("deleteDeal")}
                </button>
              ))}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
