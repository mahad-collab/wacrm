"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import {
  CONTACT_PICKER_LIMIT,
  withSelectedContact,
} from "@/lib/contacts/contact-picker";
import type { Contact } from "@/types";
import { Input } from "@/components/ui/input";
import { useTranslations } from "next-intl";

interface DealerPickerProps {
  value: Contact | null;
  onChange: (contact: Contact | null) => void;
}

/** Server-side contact search + select. Mount it only while visible. */
export function DealerPicker({ value, onChange }: DealerPickerProps) {
  const t = useTranslations("Pipelines.form");
  const supabase = createClient();
  const { accountId } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [search, setSearch] = useState("");
  const seqRef = useRef(0);

  useEffect(() => {
    if (!accountId) return;
    const seq = ++seqRef.current;
    const timer = setTimeout(async () => {
      let query = supabase
        .from("contacts")
        .select("*")
        .eq("account_id", accountId)
        .order("name")
        .limit(CONTACT_PICKER_LIMIT);
      const filter = contactSearchFilter(search);
      if (filter) query = query.or(filter);
      const { data, error } = await query;
      if (seq !== seqRef.current || error) return;
      setContacts((data ?? []) as Contact[]);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [accountId, search, supabase]);

  const options = withSelectedContact(contacts, value);

  return (
    <>
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("searchContacts")}
        aria-label={t("searchContacts")}
        className="border-border bg-muted text-foreground"
      />
      <select
        value={value?.id ?? ""}
        onChange={(e) =>
          onChange(options.find((c) => c.id === e.target.value) ?? null)
        }
        aria-label={t("contact")}
        className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
      >
        <option value="">{t("selectContact")}</option>
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {[c.name || c.phone, c.city].filter(Boolean).join(" — ")}
          </option>
        ))}
      </select>
    </>
  );
}
