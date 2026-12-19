"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import {
  orderTitle,
  parseAmount,
  parseOrderMessage,
  ruleCode,
} from "@/lib/pipelines/dealer-orders";
import type { Contact, PipelineStage } from "@/types";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { DealerPicker } from "./dealer-picker";
import {
  EMPTY_ORDER,
  Field,
  OrderFields,
  SELECT_CLASS,
  draftValue,
  isOrderDraftValid,
  orderColumns,
  type OrderDraft,
} from "./order-fields";

interface WhatsAppOrderFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  stages: PipelineStage[];
  onSaved: () => void;
}

const INTAKE_STAGES = ["inquiry", "quoted", "order_confirmed"];

export function WhatsAppOrderForm(props: WhatsAppOrderFormProps) {
  const t = useTranslations("Pipelines.whatsappOrder");
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side="right"
        className="w-full border-border bg-popover p-0 text-popover-foreground sm:max-w-lg"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-b border-border/50 p-4">
            <SheetTitle className="text-popover-foreground">{t("title")}</SheetTitle>
          </SheetHeader>
          {/* Mounted per opening, so every order starts blank. */}
          {props.open && <OrderIntake {...props} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function OrderIntake({
  onOpenChange,
  pipelineId,
  stages,
  onSaved,
}: WhatsAppOrderFormProps) {
  const t = useTranslations("Pipelines.whatsappOrder");
  const tForm = useTranslations("Pipelines.form");
  const tRules = useTranslations("Pipelines.rules");
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [message, setMessage] = useState("");
  const [dealer, setDealer] = useState<Contact | null>(null);
  // What staff typed wins over what was read from the message.
  const [edits, setEdits] = useState<Partial<OrderDraft>>({});
  const [stageChoice, setStageChoice] = useState("");
  const [saving, setSaving] = useState(false);

  const draft = useMemo<OrderDraft>(() => {
    const parsed = parseOrderMessage(message);
    return {
      ...EMPTY_ORDER,
      product: parsed.product ?? "",
      litres: parsed.litres ? String(parsed.litres) : "",
      rate: parsed.rate ? String(parsed.rate) : "",
      paymentMode: parsed.paymentMode ?? "",
      depot: dealer?.assigned_depot ?? "",
      source: "whatsapp",
      ...edits,
    };
  }, [message, dealer, edits]);

  const intakeStages = INTAKE_STAGES.flatMap(
    (key) => stages.find((s) => s.stage_key === key) ?? [],
  );
  const suggested = parseAmount(draft.rate) ? "quoted" : "inquiry";
  const stageId =
    stageChoice ||
    (intakeStages.find((s) => s.stage_key === suggested) ?? intakeStages[0])?.id ||
    "";
  const value = draftValue(draft);
  const valid = isOrderDraftValid(draft);

  async function handleCreate() {
    if (!dealer || !message.trim() || !stageId || !valid) return;
    setSaving(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user || !accountId) {
      toast.error(session?.user ? tForm("toastNotLinked") : tForm("toastNotSignedIn"));
      setSaving(false);
      return;
    }
    const { error } = await supabase.from("deals").insert({
      ...orderColumns(draft),
      user_id: session.user.id,
      account_id: accountId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      contact_id: dealer.id,
      title: orderTitle(
        dealer.name || dealer.phone,
        draft.product,
        parseAmount(draft.litres),
      ),
      value: value ?? 0,
      currency: defaultCurrency,
      source_message: message.trim(),
      status: "open",
    });
    setSaving(false);
    if (error) {
      const code = ruleCode(error);
      toast.error(code ? tRules(code) : tForm("toastFailedCreate"));
      return;
    }
    toast.success(t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  return (
    <>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <Field label={t("message")}>
          <Textarea
            autoFocus
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t("messagePlaceholder")}
            className="min-h-[110px] border-border bg-muted text-foreground"
          />
        </Field>
        <p className="text-xs text-muted-foreground">{t("hint")}</p>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-muted-foreground">
            {tForm("contact")}
          </span>
          <DealerPicker value={dealer} onChange={setDealer} />
          {dealer?.dealer_status === "on_hold" && (
            <p className="text-xs text-red-500">{tRules("dealer_on_hold")}</p>
          )}
        </div>

        <OrderFields
          draft={draft}
          onChange={(patch) => setEdits((prev) => ({ ...prev, ...patch }))}
          hideSource
        />
        {!valid && <p className="text-xs text-red-500">{tForm("invalidAmounts")}</p>}

        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
          <span className="text-muted-foreground">{tForm("value")}</span>
          <span className="font-semibold text-foreground">
            {value !== null ? formatCurrency(value, defaultCurrency) : "—"}
          </span>
        </div>

        <Field label={tForm("stage")}>
          <select
            value={stageId}
            onChange={(e) => setStageChoice(e.target.value)}
            className={SELECT_CLASS}
          >
            {intakeStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="flex gap-2 border-t border-border/50 bg-popover/80 p-4">
        <Button
          variant="outline"
          onClick={() => onOpenChange(false)}
          className="flex-1 border-border bg-transparent text-muted-foreground hover:bg-muted"
        >
          {tForm("cancel")}
        </Button>
        <Button
          onClick={handleCreate}
          disabled={saving || !dealer || !message.trim() || !stageId || !valid}
          className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          {saving ? tForm("saving") : t("create")}
        </Button>
      </div>
    </>
  );
}
